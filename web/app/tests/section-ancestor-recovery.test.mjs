import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {sectionRecoverySource} from '../src/section-recovery-source.mjs'
import {sectionInputHash} from '../src/section-agents.mjs'

test('继承的技术阻断仅绕过同一候选的确定零调用预检；新付费、未知终态、来源或预算变化均阻止祖先恢复', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);const db=env.db;await createBaseTables(db)
 await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await db.query('CREATE TABLE pd_dossier_tasks(project_id uuid,job_id uuid,payload jsonb)')
 const projectId=randomUUID(),root=randomUUID(),leaf=randomUUID(),next=randomUUID(),ownerId='owner'
 const contractA='a'.repeat(64),contractB='b'.repeat(64),contractC='c'.repeat(64),policy={revision:4},dossier={projectId,snapshotHash:'e'.repeat(64)}
 const task={id:'outline-09-2',title:'确认使用口径',chapterId:'09',depth:'conditional',skillIds:['C09.01'],dependsOn:[]}
 const sibling={...task,id:'outline-09-1',title:'已审节'},downstream={...task,id:'outline-10-1',dependsOn:[task.id]}
 const tasks=[sibling,task,downstream],plan={tasks}
 const payload=contract=>({inputFingerprint:'frozen',sectionContractHash:contract,sectionAgents:true,outlineVersion:2,researchPlan:plan,outlineInputHash:'fixed',text:'原指令'})
 const fingerprint=(contract,p=payload(contract),d=dossier)=>sectionInputHash({payload:p,policy_snapshot:policy,dossierTask:d},contract)
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'祖先回读'])
 async function job(id,p){await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,p,policy]);await db.query('INSERT INTO pd_dossier_tasks VALUES($1,$2,$3)',[projectId,id,dossier])}
 await job(root,payload(contractA));await job(leaf,{...payload(contractB),sectionRecovery:{jobId:root,contractHash:contractA}});await job(next,payload(contractC))
 const store=await createSectionAgentStore(db),base={projectId,ownerId,outlineVersion:2,policyRevision:4,tasks}
 await store.open({...base,jobId:root,inputHash:fingerprint(contractA)})
 const paid=(id,role)=>({scope:'section-agent',attemptId:id,role,sessionId:'section-'+role+'-'+id,outcome:'completed',requestedPolicyRevision:4,
  actualRoute:{provider:'test',model:'configured'},parent:{requests:[{model:'configured'}]},calls:[{model:'configured'}]})
 const first=await store.claim(root)
 await store.saveResearch(root,first.attemptId,{finding:{taskId:sibling.id,skillIds:sibling.skillIds},evidence:[]},paid(first.attemptId,'research'))
 const approved=await store.claim(root);await store.saveReview(root,approved.attemptId,{decision:'pass',issues:[]},paid(approved.attemptId,'review'))
 const orig=await store.claim(root);assert.equal(orig.taskId,task.id)
 await store.failAttempt(root,orig.attemptId,{code:'SECTION_INVALID',message:'字段未通过',uncertain:false,repairable:true,responseHash:'d'.repeat(64),promptHash:'e'.repeat(64)},paid(orig.attemptId,'research'))
 const local=await store.claim(root);assert.equal(local.repairSource.attemptId,orig.attemptId)
 await store.failAttempt(root,local.attemptId,{code:'SECTION_REPLAY_UNAVAILABLE',message:'无法校验原始只读回执',uncertain:false})
 // Historical checkpoint shape: a successor inherited the blocked row and had no reservation for it.
 await db.query(`INSERT INTO pd_section_agent_runs(job_id,project_id,owner_id,outline_version,input_hash,policy_revision,plan_hash,resume_from,status)
   SELECT $2,project_id,owner_id,outline_version,$3,policy_revision,plan_hash,job_id,'partial' FROM pd_section_agent_runs WHERE job_id=$1`,[root,leaf,fingerprint(contractB)])
 await db.query('UPDATE pd_section_agent_runs SET continuation_id=$2 WHERE job_id=$1',[root,leaf])
 await db.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,revision,candidate_id,review_id,feedback,feedback_hashes,block_reason)
   SELECT $2,task_id,position,spec,dependencies,state,research_count,review_count,revision,candidate_id,review_id,feedback,feedback_hashes,block_reason FROM pd_section_agent_tasks WHERE job_id=$1`,[root,leaf])
 await db.query("UPDATE jobs SET status='partial' WHERE id=ANY($1::uuid[])",[[root,leaf]])
 assert.equal((await sectionRecoverySource(db,projectId,leaf))?.id,leaf)
 const {listSectionAncestorRecoveries}=await import('../src/section-research-lineage.mjs')
 const inspect=()=>listSectionAncestorRecoveries(db,projectId,leaf)
 const [found]=await inspect()
 assert.deepEqual([found.taskId,found.sourceJobId,found.sourceAttemptId],[task.id,root,orig.attemptId])
 assert.deepEqual(found.localPreflights.map(i=>i.attemptId),[local.attemptId]);assert.deepEqual(found.inheritedJobIds,[leaf])
 for(const change of [
  {sql:"UPDATE pd_section_agent_attempts SET failure=jsonb_set(failure,'{uncertain}','true') WHERE id=$1",args:[local.attemptId]},
  {sql:"UPDATE pd_section_agent_attempts SET failure=jsonb_set(failure,'{code}','\"SECTION_MODEL_FAILED\"') WHERE id=$1",args:[local.attemptId]},
  {sql:"UPDATE pd_section_agent_attempts SET receipt=$2 WHERE id=$1",args:[local.attemptId,paid(local.attemptId,'research')]},
  {sql:"UPDATE pd_section_agent_attempts SET receipt='{}' WHERE id=$1",args:[local.attemptId]},
  {sql:"UPDATE pd_section_agent_tasks SET repair_attempt_id=$2 WHERE job_id=$1 AND task_id=$3",args:[root,first.attemptId,task.id]},
  {sql:"UPDATE pd_section_agent_tasks SET review_count=1 WHERE job_id=$1 AND task_id=$2",args:[leaf,task.id]},
  {sql:"UPDATE jobs SET payload=jsonb_set(payload,'{inputFingerprint}','\"another\"') WHERE id=$1",args:[root]},
  {sql:"UPDATE pd_dossier_tasks SET payload=jsonb_set(payload,'{snapshotHash}',to_jsonb($2::text)) WHERE job_id=$1",args:[leaf,'c'.repeat(64)]},
  {sql:"UPDATE pd_section_agent_runs SET policy_revision=5 WHERE job_id=$1",args:[root]}
 ]){
  const c=await db.connect()
  try{await c.query('BEGIN');await c.query(change.sql,change.args);assert.deepEqual(await listSectionAncestorRecoveries(c,projectId,leaf),[],change.sql);await c.query('ROLLBACK')}finally{c.release()}
 }
 for(const outcome of ['completed','uncertain']){
  const c=await db.connect(),latest=randomUUID()
  try{
   await c.query('BEGIN')
   await c.query("INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,receipt,failure,finished_at) VALUES($1,$2,$3,'research',0,'failed',$4,$5,now())",
    [latest,leaf,task.id,{...paid(latest,'research'),outcome},{code:'SECTION_MODEL_FAILED',message:'新的执行已发生或待核',uncertain:outcome==='uncertain'}])
   assert.deepEqual(await listSectionAncestorRecoveries(c,projectId,leaf),[])
   assert.equal(await sectionRecoverySource(c,projectId,leaf),null)
   await c.query('ROLLBACK')
  }finally{c.release()}
 }
 const c=await db.connect()
 try{
  await c.query('BEGIN')
  await c.query("UPDATE pd_section_agent_tasks SET block_reason='research_failed',research_count=3 WHERE job_id=$1 AND task_id=$2",[root,task.id])
  await c.query("DELETE FROM pd_section_agent_attempts WHERE id=$1",[local.attemptId])
  await c.query('UPDATE pd_section_agent_runs SET continuation_id=NULL WHERE job_id=$1',[root])
  assert.equal(await sectionRecoverySource(c,projectId,root),null,'研究角色配额满且没有已付双回执时不能预约')
  await c.query('ROLLBACK')
 }finally{c.release()}
 await store.open({...base,jobId:next,inputHash:fingerprint(contractC),resumeFromJobId:leaf,sourceInputHash:fingerprint(contractB)})
 const claimed=await store.claim(next)
 assert.equal(claimed.taskId,task.id);assert.equal(claimed.repairSource.attemptId,orig.attemptId)
 assert.equal(claimed.repairSource.paidReply,undefined)
 const state=await store.status(projectId,next)
 assert.equal(state.sections.find(s=>s.taskId===sibling.id).status,'approved');assert.equal(state.sections.find(s=>s.taskId===task.id).attempts,2)
 assert.equal(await store.claim(next),null)
})
