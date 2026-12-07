import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {gapProjectionMode} from '../src/gap-projection-source.mjs'
import {proveGapReferentRecovery} from '../src/gap-referent-recovery-source.mjs'
import {digest} from '../src/dossier/contract.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')

test('pinned 3/3 referent correction passes the store with zero extra research and exactly one review',
 {skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:30000},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db, projectId=randomUUID(), source=randomUUID(), next=randomUUID(), taskId='outline-02-2'
 await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await db.query('CREATE TABLE pd_dossier_tasks(project_id uuid NOT NULL,job_id uuid PRIMARY KEY,payload jsonb NOT NULL)')
 const store=await createSectionAgentStore(db),contract='d'.repeat(64),inputHash='e'.repeat(64),snapshotHash='f'.repeat(64)
 const primary={provider:'fixture',model:'mock'},lanes={primary,fallbacks:[]}
 const policy={revision:2,routes:{text:lanes,vision:lanes}}
 const task={id:taskId,title:'片区历史情况',chapterId:'02',depth:'inventory',skillIds:['C02.01'],dependsOn:[]}
 const dependent={...task,id:'outline-03-1',chapterId:'03',dependsOn:[taskId]}
 const payload={sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false,researchContinuationVersion:1,
  outlineInputHash:'a'.repeat(64),inputFingerprint:'b'.repeat(64),sectionContractHash:contract}
 const params={projectId,ownerId:'admin',outlineVersion:2,policyRevision:2,inputHash,tasks:[task,dependent]}
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'参照物修正试验'])
 async function job(id,body,status){
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow',$3,$4,$5)",[id,projectId,status,body,policy])
  await db.query('INSERT INTO pd_dossier_tasks VALUES($1,$2,$3)',[projectId,id,{snapshotHash}])
 }
 await job(source,payload,'running');await store.open({...params,jobId:source})
 const card={finding:{taskId,status:'supported',skillIds:task.skillIds,answer:'历史资料记载，不能推断当前现状。',
  conclusions:[{kind:'fact',text:'历史名录登记四个对象。',evidenceIndexes:[0],assumptions:[]}],
  gaps:['历史记载的村名与村落索引图（物理页19）标注村名的对应关系及现行登记未核实，影响服务范围判断。']},
  evidence:[{title:'历史名录',kind:'content',quote:'历史名录登记四个对象。',materialId:randomUUID()}]}
 const candidate={...card,candidateHash:digest(card)},issues=['just one']
 const review={decision:'revise',modelDecision:'revise',issues,modelIssues:issues,issueDetails:[{
  target:'finding.gaps[0]',problem:'村落索引图未在本次证据中出现，应删除该未证图件。',
  original:'与村落索引图（物理页19）标注村名的对应关系'}]}
 function trace(id,role){
  const sessionId='section-'+role+'-'+id,route={...primary,sessionId}
  return {scope:'section-agent',role,attemptId:id,sessionId,requestedRole:role==='research'?'text':'vision',requestedRoute:primary,
   requestedPolicyRevision:2,outcome:'completed',turnOutcome:'completed',actualRoute:primary,parent:{status:'recorded',requests:[route]},calls:[route]}
 }
 const archives={}
 const ti=new Date(Date.now()-10_000)
 let a,v
 for(let n=0;n<3;n++)for(const role of ['research','review']){
  const id=randomUUID(),r=trace(id,role)
  const value=role==='research'?candidate:review
  await db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,started_at,finished_at)
  VALUES($1,$2,$3,$4,$5,'saved',$6,$7,$8,$8)`,[id,source,taskId,role,n,value,r,ti])
  if(n===2){
   if(role==='research')a=id
   else v=id
   const args=role==='research'?{task}:{task,finding:card.finding,candidateHash:candidate.candidateHash,evidence:card.evidence,approvedDependencies:[]}
   const prompt='任务\n任务数据：'+JSON.stringify(args),response=JSON.stringify(value)
   archives[id]={prompt,response,webReads:[],proof:{projectId,attemptId:id,role,sessionId:r.sessionId,policyRevision:2,
    promptHash:sha(prompt),responseHash:sha(response),transcriptHash:sha('fixture-'+id),eventCount:7}}
  }
 }
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='retry_limit',research_count=3,review_count=3,revision=2,candidate_id=$3,review_id=$4,feedback=$5 WHERE job_id=$1 AND task_id=$2",[source,taskId,a,v,issues])
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency' WHERE job_id=$1 AND task_id=$2",[source,dependent.id])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[source])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[source])
 const proof=await proveGapReferentRecovery({db,workers:{replaySectionAttempt:(_p,o)=>archives[o.attemptId]},project:{id:projectId},
  headId:source,taskId,mode:gapProjectionMode,normalizeReview:JSON.parse})
 assert.ok(proof)
 const grant={...proof.binding,authorizedBy:'admin'}
 await job(next,{...payload,recoverSectionRunJobId:source,authorizeReviewRevision:taskId,repairGapConsistency:true,
  sectionRecovery:{jobId:source,contractHash:contract,authorizedReviewRevision:grant}},'running')
 await store.open({...params,jobId:next,resumeFromJobId:source,sourceInputHash:inputHash,authorizedReviewRevision:grant})
 const fix=await store.claim(next)
 assert.equal(fix.role,'research');assert.equal(fix.taskId,taskId)
 const receipt={scope:'gap-projection-editorial',role:'research',reviewAttemptId:v,sourceCandidateHash:grant.sourceCandidateHash,
  correctedCandidateHash:grant.correctedCandidateHash,normalizedReviewHash:grant.normalizedReviewHash}
 const wrong={...proof.value,finding:{...proof.value.finding,answer:'漂移。'}}
 await assert.rejects(store.saveResearch(next,fix.attemptId,wrong,receipt),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(next,fix.attemptId,proof.value,receipt)
 const audit=await store.claim(next)
 assert.equal(audit.role,'review');assert.equal(audit.candidate.candidateHash,grant.correctedCandidateHash)
 assert.equal(audit.candidate.finding.answer,card.finding.answer)
 await store.saveReview(next,audit.attemptId,{decision:'pass',issues:[]},trace(audit.attemptId,'review'))
 assert.equal(await store.claim(next),null)
 const {rows}=await db.query('SELECT task_id,state,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[next])
 assert.deepEqual(rows,[{task_id:taskId,state:'approved',research_count:3,review_count:4},{task_id:dependent.id,state:'blocked',research_count:0,review_count:0}])
})
