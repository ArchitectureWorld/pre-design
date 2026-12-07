import test from 'node:test'
import a from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {readConditionalOptionsSource,readConditionalOptionsRetry} from '../src/conditional-options-source.mjs'
import {restoredSectionInputHash} from '../src/archived-research-lineage.mjs'
import {digest} from '../src/dossier/contract.mjs'

test('only one untouched option is opened; frozen source and formal comparison remain, no speculative approvals or retries',
 {skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:30000},async t=>{
 const env=await createTestDb();t.after(env.close);const db=env.db
 await createBaseTables(db)
 await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await db.query('CREATE TABLE pd_dossier_tasks(project_id uuid NOT NULL,job_id uuid PRIMARY KEY,payload jsonb NOT NULL)')
 const store=await createSectionAgentStore(db),head=randomUUID(),successor=randomUUID(),projectId=randomUUID(),sourceId=randomUUID()
 const policy={revision:2}
 const initial={sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false,researchContinuationVersion:1,
  outlineInputHash:'a'.repeat(64),inputFingerprint:'b'.repeat(64),sectionContractHash:'c'.repeat(64)}
 const dossier={projectId,snapshotHash:'d'.repeat(64),state:'available'}
 const inputHash=restoredSectionInputHash({payload:initial,policy,dossier}),taskId='outline-03-2'
 const tsk=(id,chapterId)=>({id,chapterId,title:'合成专业章节',depth:'conditional',skillIds:['C03.01'],dependsOn:[]})
 const tasks=[tsk('outline-01-1','01'),tsk('outline-02-1','02'),tsk('outline-02-2','02'),
  {...tsk(taskId,'03'),title:'备选方向',materialIds:[sourceId],requiredResults:[],
   sectionBinding:{sectionId:'S03.03',basis:'section_id',roles:{owner:['C03.01']}},
   dependsOn:['outline-01-1','outline-02-1','outline-02-2']},
  {...tsk('outline-03-3','03'),dependsOn:[taskId,'outline-02-1']}]
 const p={projectId,ownerId:'admin',outlineVersion:2,policyRevision:2,inputHash,tasks}
 const newJob=async(id,body)=>{
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,body,policy])
  await db.query('INSERT INTO pd_dossier_tasks VALUES($1,$2,$3)',[projectId,id,dossier])
 }
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'合成材料项目'])
 await newJob(head,initial);await store.open({...p,jobId:head})
 const evidence=[{kind:'content',title:'场地资料',quote:'档案记载园内临水并有教室。',materialId:sourceId}]
 const auth=(id,role)=>({scope:'section-agent',role,attemptId:id,sessionId:'section-'+role+'-'+id,
  requestedPolicyRevision:2,requestedRole:role==='research'?'text':'vision',outcome:'completed',turnOutcome:'completed',
  actualRoute:{provider:'fixture',model:'mock'},parent:{status:'recorded',requests:[{provider:'fixture',model:'mock',sessionId:'section-'+role+'-'+id}]}})
 for(const task of tasks.slice(0,3)){
  const card={finding:{taskId:task.id,status:'conditional',answer:'已见文字记录。',skillIds:task.skillIds,
   conclusions:[{kind:'fact',text:evidence[0].quote,evidenceIndexes:[0],assumptions:[]}],gaps:[]},evidence}
  const cid=randomUUID(),rid=randomUUID(),ok=task.id!=='outline-02-1'
  for(const [id,role,value] of [[cid,'research',{...card,candidateHash:digest(card)}],[rid,'review',ok?{decision:'pass',issues:[]}:{decision:'revise',issues:['尚需核对口径。']}]]){
   await db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,started_at,finished_at)
   VALUES($1,$2,$3,$4,0,'saved',$5,$6,now(),now())`,[id,head,task.id,role,value,auth(id,role)])
  }
  await db.query(`UPDATE pd_section_agent_tasks SET candidate_id=$3,review_id=$4,research_count=1,review_count=1,state=$5,
      block_reason=$6 WHERE job_id=$1 AND task_id=$2`,[head,task.id,cid,rid,ok?'approved':'blocked',ok?null:'review'])
 }
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency' WHERE job_id=$1 AND task_id IN ($2,'outline-03-3')",[head,taskId])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[head])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[head])
 const prior=await readConditionalOptionsSource(db,projectId,head,taskId)
 a.ok(prior);a.deepEqual(prior.conditionalOptions.openEdges,['outline-01-1','outline-02-2'])
 a.equal(await readConditionalOptionsSource(db,projectId,head,'outline-03-3'),null)
 const opts={...prior.conditionalOptions,authorizedBy:'admin'}
 const payload={...initial,conditionalOptionsTask:taskId,recoverSectionRunJobId:head,sectionRecovery:{jobId:head,
  contractHash:initial.sectionContractHash,conditionalOptions:opts}}
 await newJob(successor,payload)
 const opener={...p,jobId:successor,resumeFromJobId:head,sourceInputHash:inputHash}
 await db.query("UPDATE jobs SET payload=jsonb_set(payload,'{sectionRecovery,conditionalOptions,originalSpecHash}','\"forged\"') WHERE id=$1",[successor])
 await a.rejects(store.open(opener),{code:'SECTION_RESUME_MISMATCH'})
 await db.query('UPDATE jobs SET payload=$2 WHERE id=$1',[successor,payload])
 await store.open(opener)
 const research=await store.claim(successor)
 a.equal(research.taskId,taskId);a.equal(research.role,'research')
 a.deepEqual(research.dependencies.map(d=>d.taskId),['outline-01-1','outline-02-2'])
 a.equal(await store.claim(successor),null)
 const option=(name)=>({kind:'proposal',text:name,evidenceIndexes:[0],assumptions:['需按用地、开放与运营前提审核。']})
 const finding={taskId,status:'conditional',answer:'可考虑户外导览和室内课堂，均未选定。',skillIds:['C03.01'],
  conclusions:[option('户外导览面向步行访客。'),option('室内课堂面向校外研学。')],gaps:['核对开放条件和人员安排。']}
 const card={finding,evidence}
 await a.rejects(store.saveResearch(successor,research.attemptId,{...card,finding:{...finding,status:'supported'},candidateHash:digest(card)},auth(research.attemptId,'research')),{code:'SECTION_RESULT_INVALID'})
 await store.saveResearch(successor,research.attemptId,{...card,candidateHash:digest(card)},auth(research.attemptId,'research'))
 const review=await store.claim(successor);a.equal(review.taskId,taskId);a.equal(review.role,'review')
 await store.saveReview(successor,review.attemptId,{decision:'pass',issues:[]},auth(review.attemptId,'review'))
 a.equal(await store.claim(successor),null)
 const st=await store.status(projectId,successor)
 a.equal(st.counts.approved,3);a.equal(st.counts.blocked,2)
 const {rows}=await db.query('SELECT job_id,state,dependencies FROM pd_section_agent_tasks WHERE task_id=$1 AND job_id IN ($2,$3)',[taskId,head,successor])
 a.deepEqual(rows.find(x=>x.job_id===head)?.dependencies,tasks[3].dependsOn)
 a.equal(rows.find(x=>x.job_id===head)?.state,'blocked')
 a.deepEqual(rows.find(x=>x.job_id===successor)?.dependencies,opts.openEdges)
})

test('a terminal v1 contract failure can use one exact v2 research and an independent review',
 {skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:30000},async t=>{
 const env=await createTestDb();t.after(env.close);const db=env.db
 await createBaseTables(db)
 await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await db.query('CREATE TABLE pd_dossier_tasks(project_id uuid NOT NULL,job_id uuid PRIMARY KEY,payload jsonb NOT NULL)')
 const store=await createSectionAgentStore(db),head=randomUUID(),successor=randomUUID(),projectId=randomUUID(),sourceId=randomUUID()
 const policy={revision:2}
 const initial={sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false,researchContinuationVersion:1,
  outlineInputHash:'a'.repeat(64),inputFingerprint:'b'.repeat(64),sectionContractHash:'c'.repeat(64)}
 const dossier={projectId,snapshotHash:'d'.repeat(64),state:'available'}
 const inputHash=restoredSectionInputHash({payload:initial,policy,dossier}),taskId='outline-03-2'
 const tsk=(id,chapterId)=>({id,chapterId,title:'合成专业章节',depth:'conditional',skillIds:['C03.01'],dependsOn:[]})
 const tasks=[tsk('outline-01-1','01'),tsk('outline-02-1','02'),tsk('outline-02-2','02'),
  {...tsk(taskId,'03'),title:'备选方向',materialIds:[sourceId],requiredResults:[],
   sectionBinding:{sectionId:'S03.03',basis:'section_id',roles:{owner:['C03.01']}},
   dependsOn:['outline-01-1','outline-02-1','outline-02-2']},
  {...tsk('outline-03-3','03'),dependsOn:[taskId,'outline-02-1']}]
 const p={projectId,ownerId:'admin',outlineVersion:2,policyRevision:2,inputHash,tasks}
 const newJob=async(id,body)=>{
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,body,policy])
  await db.query('INSERT INTO pd_dossier_tasks VALUES($1,$2,$3)',[projectId,id,dossier])
 }
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'合成材料项目'])
 await newJob(head,initial);await store.open({...p,jobId:head})
 const evidence=[{kind:'content',title:'场地资料',quote:'档案记载园内临水并有教室。',materialId:sourceId}]
 const auth=(id,role)=>({scope:'section-agent',role,attemptId:id,sessionId:'section-'+role+'-'+id,
  requestedPolicyRevision:2,requestedRole:role==='research'?'text':'vision',outcome:'completed',turnOutcome:'completed',
  actualRoute:{provider:'fixture',model:'mock'},parent:{status:'recorded',requests:[{provider:'fixture',model:'mock',sessionId:'section-'+role+'-'+id}]}})
 for(const task of tasks.slice(0,3)){
  const card={finding:{taskId:task.id,status:'conditional',answer:'已见文字记录。',skillIds:task.skillIds,
   conclusions:[{kind:'fact',text:evidence[0].quote,evidenceIndexes:[0],assumptions:[]}],gaps:[]},evidence}
  const cid=randomUUID(),rid=randomUUID(),ok=task.id!=='outline-02-1'
  for(const [id,role,value] of [[cid,'research',{...card,candidateHash:digest(card)}],[rid,'review',ok?{decision:'pass',issues:[]}:{decision:'revise',issues:['尚需核对口径。']}]]){
   await db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,started_at,finished_at)
   VALUES($1,$2,$3,$4,0,'saved',$5,$6,now(),now())`,[id,head,task.id,role,value,auth(id,role)])
  }
  await db.query(`UPDATE pd_section_agent_tasks SET candidate_id=$3,review_id=$4,research_count=1,review_count=1,state=$5,
      block_reason=$6 WHERE job_id=$1 AND task_id=$2`,[head,task.id,cid,rid,ok?'approved':'blocked',ok?null:'review'])
 }
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency' WHERE job_id=$1 AND task_id IN ($2,'outline-03-3')",[head,taskId])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[head])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[head])
 const prior=await readConditionalOptionsSource(db,projectId,head,taskId)
 a.ok(prior);a.deepEqual(prior.conditionalOptions.openEdges,['outline-01-1','outline-02-2'])
 a.equal(await readConditionalOptionsSource(db,projectId,head,'outline-03-3'),null)
 const opts={...prior.conditionalOptions,authorizedBy:'admin'}
 const payload={...initial,conditionalOptionsTask:taskId,recoverSectionRunJobId:head,sectionRecovery:{jobId:head,
  contractHash:initial.sectionContractHash,conditionalOptions:opts}}
 await newJob(successor,payload)
 const opener={...p,jobId:successor,resumeFromJobId:head,sourceInputHash:inputHash}
 await db.query("UPDATE jobs SET payload=jsonb_set(payload,'{sectionRecovery,conditionalOptions,originalSpecHash}','\"forged\"') WHERE id=$1",[successor])
 await a.rejects(store.open(opener),{code:'SECTION_RESUME_MISMATCH'})
 await db.query('UPDATE jobs SET payload=$2 WHERE id=$1',[successor,payload])
 await store.open(opener)
 const research=await store.claim(successor)
 a.equal(research.taskId,taskId);a.equal(research.role,'research')
 a.deepEqual(research.dependencies.map(d=>d.taskId),['outline-01-1','outline-02-2'])
 a.equal(await store.claim(successor),null)

 await store.failAttempt(successor,research.attemptId,{code:'SECTION_CONDITIONAL_OPTIONS_INVALID',message:'候选混入不适用条目。',uncertain:false},auth(research.attemptId,'research'))
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[successor])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[successor])
 const paid=await readConditionalOptionsRetry(db,projectId,successor,taskId)
 a.equal(paid?.conditionalOptions.retry.attemptId,research.attemptId)
 a.equal(paid?.conditionalOptions.retry.expectedResearchCount,1)
 a.equal(await readConditionalOptionsRetry(db,projectId,successor,'outline-03-3'),null)
 await db.query("UPDATE pd_section_agent_attempts SET failure=jsonb_set(failure,'{uncertain}','true') WHERE id=$1",[research.attemptId])
 a.equal(await readConditionalOptionsRetry(db,projectId,successor,taskId),null)
 await db.query("UPDATE pd_section_agent_attempts SET failure=jsonb_set(failure,'{uncertain}','false') WHERE id=$1",[research.attemptId])
 const child=randomUUID(),other=randomUUID(),retryPayload={...initial,conditionalOptionsTask:taskId,recoverSectionRunJobId:successor,retryConditionalOptionsV2:true,
  sectionRecovery:{jobId:successor,contractHash:initial.sectionContractHash,conditionalOptions:{...paid.conditionalOptions,protocol:'v2',authorizedBy:'admin'}}}
 await newJob(child,retryPayload);await newJob(other,retryPayload)
 const retryOpen={...p,jobId:child,resumeFromJobId:successor,sourceInputHash:inputHash}
 await store.open(retryOpen)
 await a.rejects(store.open({...retryOpen,jobId:other}),{code:'SECTION_RESUME_MISMATCH'})
 const retry=await store.claim(child);a.equal(retry.taskId,taskId);a.equal(retry.role,'research')
 a.equal(await store.claim(child),null)
 const option=(name)=>({kind:'proposal',text:name,evidenceIndexes:[0],assumptions:['需按用地、开放与运营前提审核。']})
 const finding={taskId,status:'conditional',answer:'可考虑户外导览和室内课堂，均未选定。',skillIds:['C03.01'],
  conclusions:[option('户外导览面向步行访客。'),option('室内课堂面向校外研学。')],gaps:['核对开放条件和人员安排。']}
 const card={finding,evidence}

 await store.saveResearch(child,retry.attemptId,{...card,candidateHash:digest(card)},auth(retry.attemptId,'research'))
 const review=await store.claim(child);a.equal(review.taskId,taskId);a.equal(review.role,'review')
 await store.saveReview(child,review.attemptId,{decision:'pass',issues:[]},auth(review.attemptId,'review'))
 a.equal(await store.claim(child),null)
 const {rows:checks}=await db.query('SELECT job_id,research_count,review_count,state FROM pd_section_agent_tasks WHERE job_id=ANY($1::uuid[]) AND task_id=$2',[[head,successor,child],taskId])
 a.equal(checks.find(x=>x.job_id===successor).research_count,1)
 const final=checks.find(x=>x.job_id===child)
 a.equal(final.research_count,2);a.equal(final.review_count,1);a.equal(final.state,'approved')
 const counts=await store.status(projectId,child);a.equal(counts.counts.approved,3);a.equal(counts.counts.blocked,2)
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[child])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[child])
 a.equal(await readConditionalOptionsRetry(db,projectId,child,taskId),null)
})
