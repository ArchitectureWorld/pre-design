import {proveScopedConflict} from './scoped-conflict-retry-source.mjs'
import {isDeepStrictEqual} from 'node:util'
import {digest as hashDigest} from './dossier/contract.mjs'
import {readDirectIdentityReview} from './direct-identity-review-replay.mjs'
import {CONFLICTING_ISSUES_REVIEW,hasConflictingReviewIssues} from './conflicting-review-issues.mjs'
import {proveTechnicalReviewRetry,technicalReviewCheckpoint} from './terminal-review-format.mjs'
// This query is read-only. A caller's normal checkpoint transaction must lock
// the head and revalidate against its one continuation before dispatch.
export const technicalReviewCheckpointSql=`
WITH RECURSIVE chain AS (
 SELECT 0 AS depth,j.status AS job_state,j.policy_snapshot,j.payload,r.*
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow'
 UNION ALL
 SELECT ch.depth+1,j.status,j.policy_snapshot,j.payload,r.*
 FROM chain ch JOIN pd_section_agent_runs r ON r.job_id=ch.resume_from AND r.project_id=ch.project_id
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id AND j.kind='workflow'
 WHERE ch.depth<3
)
SELECT ch.depth,ch.payload,
 (ch.payload#>>'{sectionRecovery,technicalReviewRetry,taskId}'=$3 OR ch.payload#>>'{sectionRecovery,newReview,taskId}'=$3) AS "priorTechnicalGrant",
 ch.job_id AS "jobId",ch.project_id AS "projectId",ch.owner_id AS "ownerId",
 ch.outline_version AS "outlineVersion",ch.plan_hash AS "planHash",ch.policy_revision AS "policyRevision",ch.policy_snapshot AS "policySnapshot",
 ch.resume_from AS "resumeFrom",ch.continuation_id AS "continuationId",ch.job_state AS "jobState",ch.status AS "runState",
 jsonb_build_object('taskId',t.task_id,'revision',t.revision,'candidateId',t.candidate_id,'researchCount',t.research_count,
  'reviewCount',t.review_count,'state',t.state,'blockReason',t.block_reason,'reviewId',t.review_id,'reviewReplayAttemptId',t.review_replay_attempt_id,
  'spec',t.spec,'dependencies',to_jsonb(t.dependencies),'feedback',to_jsonb(t.feedback),'feedbackHashes',to_jsonb(t.feedback_hashes)) AS task,
 (SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',a.id,'jobId',a.job_id,'taskId',a.task_id,'revision',a.revision,'role',a.role,'state',a.state,'result',a.result,'receipt',a.receipt,
  'failure',a.failure,'startedAt',extract(epoch FROM a.started_at)*1000,'finishedAt',extract(epoch FROM a.finished_at)*1000
  ) ORDER BY a.started_at,a.id),'[]'::jsonb)
  FROM pd_section_agent_attempts a WHERE a.job_id=ch.job_id AND a.task_id=t.task_id AND (ch.depth<3 OR (a.revision=t.revision AND a.role='review'))) AS attempts,
 CASE WHEN ch.depth=3 AND card.id IS NOT NULL THEN jsonb_build_object('id',card.id,'role',card.role,'state',card.state,
  'taskId',card.task_id,'revision',card.revision,'hash',card.result->>'candidateHash','data',card.result) ELSE NULL END AS candidate
FROM chain ch JOIN pd_section_agent_tasks t ON t.job_id=ch.job_id AND t.task_id=$3
LEFT JOIN pd_section_agent_attempts card ON ch.depth=3 AND card.id=t.candidate_id AND card.task_id=t.task_id AND card.revision=t.revision
 AND EXISTS(SELECT 1 FROM pd_section_agent_runs issued WHERE issued.job_id=card.job_id AND issued.project_id=ch.project_id)
ORDER BY ch.depth`

export async function readTechnicalReviewCheckpoint(db,projectId,jobId,taskId,{maxReviewAttempts,continuationId=null}){
 if(typeof taskId!=='string'||!taskId||taskId.length>100)return
 const {rows}=await db.query(technicalReviewCheckpointSql,[projectId,jobId,taskId])
 if(rows.length!==4||rows.some((r,i)=>r.depth!==i||r.projectId!==projectId||r.task?.taskId!==taskId))return
 const [head,...rest]=rows,origin=rows[3]
 if(head.jobId!==jobId||!Array.isArray(origin.attempts))return
 for(const row of rest){
  if(!isDeepStrictEqual(row.policySnapshot,head.policySnapshot))return
  for(const key of ['spec','dependencies','feedback','feedbackHashes']){
   if(!isDeepStrictEqual(row.task[key],head.task[key]))return
  }
 }
 origin.attempt=origin.attempts.find(a=>a.id===head.task.reviewReplayAttemptId)
 const grant={taskId,currentJobId:head.jobId,originalJobId:origin.jobId,originalAttemptId:origin.attempt?.id,
  candidateId:head.task.candidateId,candidateHash:origin.candidate?.hash,
  promptHash:origin.attempt?.failure?.promptHash,responseHash:origin.attempt?.failure?.responseHash}
 if(!technicalReviewCheckpoint({rows,grant,maxReviewAttempts,continuationId}))return
 return {rows,grant,maxReviewAttempts,continuationId}
}

export async function proveRequestedTechnicalReview(db,workers,project,jobId,taskId,{maxReviewAttempts,digest}){
 const input=await readTechnicalReviewCheckpoint(db,project.id,jobId,taskId,{maxReviewAttempts})
 if(typeof workers?.replaySectionAttempt!=='function')return
 if(!input)return (await proveBoundAmbiguousReview(db,workers,project,jobId,taskId,maxReviewAttempts,digest))??
  proveScopedConflict(db,workers,project,jobId,taskId,{digest})
 const [head]=input.rows,origin=input.rows[3]
 const grant=await proveTechnicalReviewRetry({...input,digest,verifyNativeArchive:a=>workers.replaySectionAttempt(project,{
   attemptId:a.id,role:'review',sessionId:a.receipt.sessionId,policyRevision:origin.policyRevision,
   policySnapshot:origin.policySnapshot,expectedExecution:a.receipt})
 })
 return grant?{id:head.jobId,payload:head.payload,revision:head.policyRevision,policySnapshot:head.policySnapshot,technicalReviewRetry:grant}:undefined
}

export async function readBoundAmbiguousReviewCheckpoint(db,projectId,jobId,taskId,{maxReviewAttempts,continuationId=null}){
 if(typeof taskId!=='string'||!/^outline-\d{2}-[1-9]\d*$/u.test(taskId)||maxReviewAttempts<=1)return
 const {rows}=await db.query(technicalReviewCheckpointSql,[projectId,jobId,taskId])
 if(rows.length!==4||new Set(rows.map(x=>x.jobId)).size!==4)return
 const [head,,first,origin]=rows,t=head.task
 if(head.jobId!==jobId||head.continuationId!==continuationId||origin.resumeFrom!==null||!t||
   t.taskId!==taskId||t.researchCount!==1||t.reviewCount!==1||
   rows.some((r,i)=>r.depth!==i||r.projectId!==projectId||r.ownerId!==head.ownerId||r.outlineVersion!==head.outlineVersion||
     r.policyRevision!==head.policyRevision||r.planHash!==head.planHash||!isDeepStrictEqual(r.policySnapshot,head.policySnapshot)||
     r.jobState!=='partial'||r.runState!=='partial'||r.priorTechnicalGrant===true||!isDeepStrictEqual(r.task,t)||
     i>0&&r.continuationId!==rows[i-1].jobId||i<3&&(r.resumeFrom!==rows[i+1].jobId||r.attempts.length!==0)))return
 if(t.state!=='blocked'||t.blockReason!=='review_failed'||t.reviewId!==null||t.reviewReplayAttemptId!==null||
   !t.candidateId||origin.attempts.length!==1||origin.candidate?.id!==t.candidateId)return
 const native=await readDirectIdentityReview(db,projectId,origin.jobId,taskId,first.jobId)
 if(!native||!isDeepStrictEqual(native.source.policySnapshot,head.policySnapshot)||
   !isDeepStrictEqual(native.original.candidate.data,origin.candidate.data)||
   native.source.attemptId!==origin.attempts[0].id||
   !isDeepStrictEqual(native.source.receipt,origin.attempts[0].receipt))return
 const ids=rows.map(x=>x.jobId)
 const activeDossier=await db.query(`
 SELECT count(*) AS n,count(DISTINCT payload->>'snapshotHash') AS unique_hash
 FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=ANY($2::uuid[]) AND payload->>'snapshotHash' ~ '^[a-f0-9]{64}$'
 `,[projectId,ids])
 if(activeDossier.rows[0]?.n!=='4'||activeDossier.rows[0]?.unique_hash!=='1')return
 const blocked=await db.query(`
 SELECT count(*) AS n FROM pd_section_agent_tasks
 WHERE job_id=ANY($1::uuid[]) AND task_id=$2 AND (authorized_review_revision IS NOT NULL OR repair_attempt_id IS NOT NULL OR
  repair_reply_attempt_id IS NOT NULL OR scope_review_attempt_id IS NOT NULL OR final_grounding_replay_attempt_id IS NOT NULL OR
  authorized_revision_replay_attempt_id IS NOT NULL OR review_replay_attempt_id IS NOT NULL)
 `,[ids,taskId])
 if(blocked.rows[0]?.n!=='0')return
 const deps=await db.query(`
 SELECT job_id,task_id,candidate_id,review_id FROM pd_section_agent_tasks
 WHERE job_id=ANY($1::uuid[]) AND task_id=ANY($2::text[]) AND state='approved' AND candidate_id IS NOT NULL AND review_id IS NOT NULL
 ORDER BY task_id,job_id
 `,[ids,t.dependencies])
 if(deps.rows.length!==4*t.dependencies.length||t.dependencies.some(task=>{
  const selected=deps.rows.filter(x=>x.task_id===task)
  return selected.length!==4||selected.some(x=>x.candidate_id!==selected[0].candidate_id||x.review_id!==selected[0].review_id)
 }))return
 origin.attempt=origin.attempts[0]
 const {candidateHash,...card}=origin.candidate.data
 if(hashDigest(card)!==candidateHash)return
 return {rows,grant:{taskId,currentJobId:head.jobId,originalJobId:origin.jobId,originalAttemptId:native.source.attemptId,
  candidateId:t.candidateId,candidateHash,promptHash:native.source.failure.promptHash,responseHash:native.source.failure.responseHash}}
}

async function proveBoundAmbiguousReview(db,workers,project,jobId,taskId,maxReviewAttempts,digest){
 const f=await readBoundAmbiguousReviewCheckpoint(db,project.id,jobId,taskId,{maxReviewAttempts})
 if(!f)return
 const {grant,rows:[head,,,origin]}=f,a=origin.attempt,t=head.task
 try{
  const raw=await workers.replaySectionAttempt(project,{attemptId:a.id,role:'review',sessionId:a.receipt.sessionId,
   policyRevision:origin.policyRevision,policySnapshot:origin.policySnapshot,expectedExecution:a.receipt})
  const p=raw?.proof
  if(!isDeepStrictEqual(raw.execution,a.receipt)||p?.attemptId!==a.id||p.role!=='review'||p.projectId!==project.id||
   p.policyRevision!==origin.policyRevision||p.sessionId!==a.receipt.sessionId||p.promptHash!==grant.promptHash||
   p.responseHash!==grant.responseHash||!/^[a-f0-9]{64}$/u.test(p.transcriptHash??'')||digest(raw.prompt)!==grant.promptHash||
   digest(raw.response)!==grant.responseHash||raw.materialReads.length||raw.webReads.length||
   !hasConflictingReviewIssues(raw.response,taskId,grant.candidateHash))return
  return {id:head.jobId,payload:head.payload,revision:head.policyRevision,policySnapshot:head.policySnapshot,
   technicalReviewRetry:{...grant,variant:CONFLICTING_ISSUES_REVIEW,transcriptHash:p.transcriptHash,scope:'technical-review-once',
    revision:t.revision,researchCount:t.researchCount,expectedPreviousReviewCount:t.reviewCount}}
 }catch{return}
}
