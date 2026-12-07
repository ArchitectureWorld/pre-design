import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {authorizedSectionReviewRevisionSource} from '../src/section-recovery-source.mjs'
import {allowsFrozenSourceAnswerAmendment} from '../src/section-source-amendment.mjs'
import {digest} from '../src/dossier/contract.mjs'

test('sealed source-only independent review admits exactly one focused revision and one new reviewer', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db;await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 const projectId=randomUUID(),source=randomUUID(),job=randomUUID(),ownerId='admin',policyRevision=2
 const task={id:'outline-01-1',title:'核对历史记载',chapterId:'01',depth:'inventory',skillIds:['C01.01'],dependsOn:[]}
 const other={...task,id:'outline-03-1',chapterId:'03',title:'下一阶段',dependsOn:[task.id]}
 const hash='c'.repeat(64),params={projectId,ownerId,outlineVersion:7,policyRevision,inputHash:'a'.repeat(64),tasks:[task,other]}
 const sourceBody={sectionAgents:true,projectSourceOnly:true,sectionResearchOnly:true,policyResearch:false,baseRevision:0,sectionContractHash:hash}
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'限定答句回归'])
 const addJob=(id,payload)=>db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,payload,{revision:2}])
 await addJob(source,sourceBody)
 const store=await createSectionAgentStore(db);await store.open({...params,jobId:source})
 const orig=await store.claim(source),execution=(id,role)=>({scope:'section-agent',attemptId:id,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:2,role,
  outcome:'completed',actualRoute:{provider:'test',model:'m'},parent:{requests:[{}]},calls:[{model:'m'}]})
 const original='需要补充历史观察的时间口径。保留已经引用的处置状态。暂缓边界以及管理目标适用口径。其余结论不变。'
 const materialId=randomUUID()
 const raw={finding:{taskId:task.id,status:'supported',answer:original,skillIds:task.skillIds,gaps:['边界待查'],
  conclusions:[{kind:'fact',text:'原有事实判断',evidenceIndexes:[0],assumptions:[]}]},evidence:[{kind:'content',quote:'2020年监测结果记载为Ⅲ类',materialId}]}
 const candidate={...raw,candidateHash:digest(raw)}
 await store.saveResearch(source,orig.attemptId,candidate,execution(orig.attemptId,'research'))
 await db.query('UPDATE pd_section_agent_tasks SET research_count=3,review_count=2 WHERE job_id=$1 AND task_id=$2',[source,task.id])
 const review=await store.claim(source),issues=['补写历史记录和时间','将目标列为待核']
 const decision={decision:'revise',issues,modelDecision:'revise',modelIssues:issues,issueDetails:[
  {target:'finding.answer',problem:issues[0],original:'需要补充历史观察的时间口径。',evidenceIndexes:[0]},
  {target:'finding.answer',problem:issues[1],original:'管理目标适用口径'}]}
 await store.saveReview(source,review.attemptId,{decision:'revise',issues},execution(review.attemptId,'review'))
 await db.query('UPDATE pd_section_agent_attempts SET result=$2 WHERE id=$1',[review.attemptId,decision])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[source])
 const bound=await authorizedSectionReviewRevisionSource(db,projectId,source,task.id,true)
 assert.equal(allowsFrozenSourceAnswerAmendment(bound.payload,bound.authorizedReviewRevision,hash),true)
 const grant={...bound.authorizedReviewRevision,authorizedBy:ownerId}
 await addJob(job,{...sourceBody,recoverSectionRunJobId:source,authorizeReviewRevision:task.id,consistencyRevision:true,
  sectionRecovery:{jobId:source,contractHash:hash,authorizedReviewRevision:grant}})
 await store.open({...params,jobId:job,resumeFromJobId:source,sourceInputHash:params.inputHash,authorizedReviewRevision:grant})
 const claim=await store.claim(job);assert.equal(claim.taskId,task.id);assert.equal(claim.role,'research')
 const answerPatch={taskId:task.id,candidateHash:candidate.candidateHash,edits:[
  {index:0,text:'2020年监测记录为Ⅲ类'},{index:1,text:'本次不核定边界；水质管理目标适用口径仍待核'}]}
 const receipt={...execution(claim.attemptId,'research'),authorizedReviewRevision:{reviewAttemptId:review.attemptId,
  sourceCandidateHash:candidate.candidateHash,targets:[],allowAnswer:true,sourceMaterialIds:[materialId],consistency:true,requiredTargets:[],
  promptHash:'b'.repeat(64),responseHash:'d'.repeat(64),answerPatch}}
 const answer='2020年监测记录为Ⅲ类。保留已经引用的处置状态。本次不核定边界；水质管理目标适用口径仍待核。其余结论不变。'
 for(const changes of [{answer:answer+'另行改写。'},{answer,gaps:[]},{answer,conclusions:[]}]) {
  const forged={...raw,finding:{...raw.finding,...changes}}
  await assert.rejects(store.saveResearch(job,claim.attemptId,{...forged,candidateHash:digest(forged)},receipt),{code:'SECTION_RECEIPT_MISMATCH'})
 }
 const next={...raw,finding:{...raw.finding,answer}}
 await store.saveResearch(job,claim.attemptId,{...next,candidateHash:digest(next)},receipt)
 const recheck=await store.claim(job);assert.equal(recheck.taskId,task.id);assert.equal(recheck.role,'review')
 assert.notEqual(recheck.attemptId,review.attemptId);assert.equal(recheck.candidate.finding.answer,answer)
 await store.saveReview(job,recheck.attemptId,{decision:'pass',issues:[]},execution(recheck.attemptId,'review'))
 assert.equal(await store.claim(job),null)
 assert.equal(await authorizedSectionReviewRevisionSource(db,projectId,source,task.id,true),null)
 const {rows}=await db.query("SELECT task_id,state,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position",[job])
 assert.deepEqual(rows,[{task_id:task.id,state:'approved',research_count:4,review_count:4},
  {task_id:other.id,state:'blocked',research_count:0,review_count:0}])
})
