import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {inheritedDeadlineReviewSource} from '../src/inherited-deadline-review-source.mjs'
import {digest} from '../src/dossier/contract.mjs'

test('inherited timeout reopens exactly one reviewer for the unchanged candidate and stops on revise',{
 skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:30000,
},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db, projectId=randomUUID(), root=randomUUID(),head=randomUUID(),next=randomUUID(),taskId='outline-02-1'
 const researchId=randomUUID(),attemptId=randomUUID()
 await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await db.query('CREATE TABLE pd_dossier_tasks(project_id uuid NOT NULL,job_id uuid PRIMARY KEY,payload jsonb NOT NULL)')
 const store=await createSectionAgentStore(db),contract='c'.repeat(64),inputHash='d'.repeat(64),snapshotHash='e'.repeat(64)
 const policy={revision:2},task={id:taskId,title:'片区发展情况',chapterId:'02',depth:'inventory',skillIds:['C02.01'],dependsOn:[]}
 const dependent={...task,id:'outline-03-2',chapterId:'03',dependsOn:[taskId]}
 const original={sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false,researchContinuationVersion:1,
  outlineInputHash:'a'.repeat(64),inputFingerprint:'b'.repeat(64),sectionContractHash:contract}
 const params={projectId,ownerId:'admin',outlineVersion:2,policyRevision:2,inputHash,tasks:[task,dependent]}
 async function job(id,payload,status){
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow',$3,$4,$5)",[id,projectId,status,payload,policy])
  await db.query('INSERT INTO pd_dossier_tasks VALUES($1,$2,$3)',[projectId,id,{snapshotHash}])
 }
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'合成首审超时专用'])
 await job(root,original,'running');await store.open({...params,jobId:root})
 const card={finding:{taskId,status:'supported',answer:'该地区为丘陵地貌。',gaps:[],skillIds:task.skillIds,
  conclusions:[{kind:'fact',text:'该地区为丘陵地貌。',evidenceIndexes:[0],assumptions:[]}]},evidence:[{kind:'content',materialId:randomUUID(),quote:'丘陵'}]}
 const candidate={...card,candidateHash:digest(card)}
 const trace=(id,role,outcome)=>({scope:'section-agent',role,attemptId:id,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:2,outcome})
 for(const [id,role,state,result,failure] of [[researchId,'research','saved',candidate,null],[attemptId,'review','uncertain',null,{code:'SECTION_REVIEW_DEADLINE',uncertain:true}]]){
  await db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,failure,started_at,finished_at)
  VALUES($1,$2,$3,$4,0,$5,$6,$7,$8,'2026-11-01','2026-11-01')`,[id,root,taskId,role,state,result,trace(id,role,role==='review'?'uncertain':'completed'),failure])
 }
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='uncertain',research_count=1,review_count=1,candidate_id=$3 WHERE job_id=$1 AND task_id=$2",[root,taskId,researchId])
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency' WHERE job_id=$1 AND task_id=$2",[root,dependent.id])
 await job(head,{...original,sectionRecovery:{jobId:root,contractHash:contract}},'partial')
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[root])
 await db.query("UPDATE pd_section_agent_runs SET status='partial',continuation_id=$2 WHERE job_id=$1",[root,head])
 await db.query(`INSERT INTO pd_section_agent_runs(job_id,project_id,owner_id,outline_version,input_hash,policy_revision,plan_hash,resume_from,status)
  SELECT $2,project_id,owner_id,outline_version,input_hash,policy_revision,plan_hash,job_id,'partial' FROM pd_section_agent_runs WHERE job_id=$1`,[root,head])
 await db.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,revision,candidate_id,review_id,feedback,feedback_hashes,block_reason)
  SELECT $2,task_id,position,spec,dependencies,state,research_count,review_count,revision,candidate_id,review_id,feedback,feedback_hashes,block_reason FROM pd_section_agent_tasks WHERE job_id=$1`,[root,head])
 const proof=await inheritedDeadlineReviewSource(db,projectId,head,attemptId)
 assert.equal(proof?.candidateHash,candidate.candidateHash)
 assert.equal(await inheritedDeadlineReviewSource(db,randomUUID(),head,attemptId),null)
 const stoppedReview={projectId,attemptId,taskId,candidateId:researchId,candidateHash:candidate.candidateHash,reviewCount:1,authorizedBy:'admin',outcome:'aborted_without_verdict',
  accounting:'uncertain',archiveHash:'a'.repeat(64),promptHash:'b'.repeat(64),mode:'deadline-once',inheritanceHash:proof.inheritanceHash,originId:proof.originId}
 await job(next,{...original,deadlineReviewRetry:true,retryAbortedReviewAttempt:attemptId,recoverSectionRunJobId:head,acknowledgePriorUsageUncertain:true,
  sectionRecovery:{jobId:head,contractHash:contract,stoppedReview}},'running')
 assert.equal(await inheritedDeadlineReviewSource(db,projectId,head,attemptId),null)
 await store.open({...params,jobId:next,resumeFromJobId:head,sourceInputHash:inputHash})
 const audit=await store.claim(next)
 assert.equal(audit.role,'review');assert.equal(audit.candidate.candidateHash,candidate.candidateHash)
 await store.saveReview(next,audit.attemptId,{decision:'revise',issues:['合成评价需另行修订']},{
  ...trace(audit.attemptId,'review','completed'),turnOutcome:'completed',actualRoute:{provider:'fixture',model:'mock'},
  parent:{status:'recorded',requests:[{model:'mock',provider:'fixture',sessionId:'section-review-'+audit.attemptId}]},calls:[{model:'mock',provider:'fixture',sessionId:'section-review-'+audit.attemptId}]})
 assert.equal(await store.claim(next),null)
 const {rows}=await db.query('SELECT task_id,state,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[next])
 assert.deepEqual(rows,[{task_id:taskId,state:'blocked',research_count:1,review_count:2},{task_id:dependent.id,state:'blocked',research_count:0,review_count:0}])
})
