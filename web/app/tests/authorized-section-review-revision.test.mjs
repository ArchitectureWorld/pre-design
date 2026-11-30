import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import * as sources from '../src/section-recovery-source.mjs'
import {digest} from '../src/dossier/contract.mjs'

test('只有明确授权的一个退回节可增加一次真实研究，再次退回不能取得第五次研究', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db;await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 const projectId=randomUUID(),source=randomUUID(),job=randomUUID(),ownerId='admin',policyRevision=2
 const task={id:'outline-01-1',title:'核对委托要求',chapterId:'01',depth:'inventory',skillIds:['C01.01'],dependsOn:[]}
 const other={...task,id:'outline-03-1',chapterId:'03',title:'依赖',dependsOn:[task.id]}
 const params={projectId,ownerId,outlineVersion:7,policyRevision,inputHash:'a'.repeat(64),tasks:[task,other]}
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'授权回归'])
 const addJob=async(id,payload={})=>db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,payload,{revision:2}])
 await addJob(source,{sectionAgents:true,sectionContractHash:'c'.repeat(64)})
 const store=await createSectionAgentStore(db);await store.open({...params,jobId:source})
 const orig=await store.claim(source),execution=(id,role)=>({scope:'section-agent',attemptId:id,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:2,role,
  outcome:'completed',actualRoute:{provider:'test',model:'m'},parent:{requests:[{}]},calls:[{model:'m'}]})
 const raw={finding:{taskId:task.id,status:'supported',answer:'原答',skillIds:task.skillIds,conclusions:[{kind:'fact',text:'原条目',evidenceIndexes:[0],assumptions:[]}]},evidence:[{kind:'content',quote:'原件'}]}
 const candidate={...raw,candidateHash:digest(raw)}
 await store.saveResearch(source,orig.attemptId,candidate,execution(orig.attemptId,'research'))
 await db.query('UPDATE pd_section_agent_tasks SET research_count=3 WHERE job_id=$1 AND task_id=$2',[source,task.id])
 const review=await store.claim(source),issue='结论引用与原文不符。'
 // The legacy review payload and native receipt are both protected by the saved attempt.
 const decision={decision:'revise',issues:[issue],modelDecision:'revise',modelIssues:[issue],issueDetails:[{target:'conclusions[0] 与 finding.answer',problem:issue}]}
 await store.saveReview(source,review.attemptId,{decision:'revise',issues:[issue]},execution(review.attemptId,'review'))
 await db.query('UPDATE pd_section_agent_attempts SET result=$2 WHERE id=$1',[review.attemptId,decision])
 await db.query("UPDATE jobs SET status='failed' WHERE id=$1",[source])
 assert.equal(await sources.sectionRecoverySource(db,projectId,source),null)
 assert.equal(typeof sources.authorizedSectionReviewRevisionSource,'function')
 const fetch=()=>sources.authorizedSectionReviewRevisionSource(db,projectId,source,task.id)
 const authorized=await fetch();assert.equal(authorized.id,source)
 const grant={...authorized.authorizedReviewRevision,authorizedBy:ownerId}
 assert.equal(grant.reviewAttemptId,review.attemptId);assert.equal(grant.sourceCandidateId,orig.attemptId)
 for(const [sql,args] of [
  ["UPDATE pd_section_agent_attempts SET result=jsonb_set(result,'{decision}','\"pass\"') WHERE id=$1",[review.attemptId]],
  ["UPDATE pd_section_agent_tasks SET research_count=2 WHERE job_id=$1",[source]],
  ["UPDATE pd_section_agent_tasks SET review_count=3 WHERE job_id=$1",[source]],
  ["UPDATE pd_section_agent_attempts SET receipt=jsonb_set(receipt,'{outcome}','\"uncertain\"') WHERE id=$1",[review.attemptId]]
 ]){
  const c=await db.connect();try{await c.query('BEGIN');await c.query(sql,args);assert.equal(await sources.authorizedSectionReviewRevisionSource(c,projectId,source,task.id),null);await c.query('ROLLBACK')}finally{c.release()}
 }
 assert.equal(await sources.authorizedSectionReviewRevisionSource(db,projectId,source,other.id),null)
 await addJob(job,{recoverSectionRunJobId:source,authorizeReviewRevision:task.id,sectionRecovery:{jobId:source,contractHash:'c'.repeat(64),authorizedReviewRevision:grant}})
 const continuation={...params,jobId:job,resumeFromJobId:source,sourceInputHash:params.inputHash,authorizedReviewRevision:grant}
 await assert.rejects(store.open({...continuation,authorizedReviewRevision:{...grant,reviewAttemptId:randomUUID()}}))
 await store.open(continuation);const claim=await store.claim(job)
 assert.equal(claim.taskId,task.id);assert.deepEqual(claim.feedback,[issue]);assert.deepEqual(claim.candidate,candidate);assert.deepEqual(claim.authorizedReviewRevision.review,decision)
 assert.equal((await store.status(projectId,job)).sections[0].attempts,5)
 const receipt={...execution(claim.attemptId,'research'),authorizedReviewRevision:{reviewAttemptId:review.attemptId,sourceCandidateHash:candidate.candidateHash,targets:[0],allowAnswer:true,promptHash:'b'.repeat(64),responseHash:'c'.repeat(64)}}
 await assert.rejects(store.saveResearch(job,claim.attemptId,candidate,{...receipt,authorizedReviewRevision:{...receipt.authorizedReviewRevision,targets:[1]}}),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(job,claim.attemptId,candidate,receipt)
 const checked=await store.claim(job);assert.equal(checked.role,'review');assert.notEqual(checked.attemptId,review.attemptId)
 await store.saveReview(job,checked.attemptId,{decision:'revise',issues:['仍须修订。']},execution(checked.attemptId,'review'))
 await db.query("UPDATE jobs SET status='failed' WHERE id=$1",[job])
 assert.equal(await store.claim(job),null);assert.equal(await sources.authorizedSectionReviewRevisionSource(db,projectId,job,task.id),null)
 assert.equal((await db.query('SELECT revision,research_count FROM pd_section_agent_tasks WHERE job_id=$1 AND task_id=$2',[job,task.id])).rows[0].research_count,4)
 assert.deepEqual((await db.query('SELECT result FROM pd_section_agent_attempts WHERE id=$1',[review.attemptId])).rows[0].result,decision)
})
