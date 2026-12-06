import {isDeepStrictEqual} from 'node:util'
import {proveExplicitTwoBridgeReview} from './two-bridge-review-grant.mjs'

export const explicitReviewCheckpointSql=`
WITH chain AS (
 SELECT 0 AS depth,j.id,j.status AS job_state,j.policy_snapshot,j.payload,r.*
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow'
 UNION ALL
 SELECT 1,j.id,j.status,j.policy_snapshot,j.payload,r.*
 FROM pd_section_agent_runs cur JOIN pd_section_agent_runs r ON r.job_id=cur.resume_from AND r.project_id=cur.project_id
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id AND j.kind='workflow'
 WHERE cur.project_id=$1 AND cur.job_id=$2
 UNION ALL
 SELECT 2,j.id,j.status,j.policy_snapshot,j.payload,r.*
 FROM pd_section_agent_runs cur JOIN pd_section_agent_runs mid ON mid.job_id=cur.resume_from AND mid.project_id=cur.project_id
 JOIN pd_section_agent_runs r ON r.job_id=mid.resume_from AND r.project_id=mid.project_id
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id AND j.kind='workflow'
 WHERE cur.project_id=$1 AND cur.job_id=$2
)
SELECT ch.depth,ch.payload,ch.job_id AS "jobId",ch.project_id AS "projectId",ch.owner_id AS "ownerId",
 ch.outline_version AS "outlineVersion",ch.plan_hash AS "planHash",ch.policy_revision AS "policyRevision",ch.policy_snapshot AS "policySnapshot",
 ch.resume_from AS "resumeFrom",ch.continuation_id AS "continuationId",ch.job_state AS "jobState",ch.status AS "runState",
 jsonb_build_object('taskId',t.task_id,'revision',t.revision,'candidateId',t.candidate_id,'researchCount',t.research_count,
  'reviewCount',t.review_count,'state',t.state,'blockReason',t.block_reason,'reviewId',t.review_id,'reviewReplayAttemptId',t.review_replay_attempt_id,
  'spec',t.spec,'dependencies',to_jsonb(t.dependencies),'feedback',to_jsonb(t.feedback),'feedbackHashes',to_jsonb(t.feedback_hashes)) AS task,
 (SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',a.id,'jobId',a.job_id,'taskId',a.task_id,'revision',a.revision,'role',a.role,'state',a.state,'result',a.result,'receipt',a.receipt,
  'failure',a.failure,'startedAt',extract(epoch FROM a.started_at)*1000,'finishedAt',extract(epoch FROM a.finished_at)*1000
  ) ORDER BY a.started_at,a.id),'[]'::jsonb)
  FROM pd_section_agent_attempts a WHERE a.job_id=ch.job_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='review') AS "sameRevisionReviewAttempts",
 CASE WHEN ch.depth=2 AND card.id IS NOT NULL THEN jsonb_build_object('id',card.id,'role',card.role,'state',card.state,
  'taskId',card.task_id,'revision',card.revision,'hash',card.result->>'candidateHash','data',card.result) ELSE NULL END AS candidate
FROM chain ch JOIN pd_section_agent_tasks t ON t.job_id=ch.job_id AND t.task_id=$3
LEFT JOIN pd_section_agent_attempts card ON ch.depth=2 AND card.id=t.candidate_id AND card.task_id=t.task_id AND card.revision=t.revision
 AND EXISTS(SELECT 1 FROM pd_section_agent_runs issued WHERE issued.job_id=card.job_id AND issued.project_id=ch.project_id)
ORDER BY ch.depth`

function ownTaskSelector(options){
 return options&&Object.keys(options).length===1&&typeof options.taskId==='string'&&options.taskId.length>0&&options.taskId.length<=200?options.taskId:undefined
}

// Each field of a grant comes from a single DB snapshot, never request JSON.
// Caller must check operator ownership/auth before using a request selector.
export async function readExplicitReviewCheckpoint(db,projectId,jobId,options){
 const requestedTask=ownTaskSelector(options)
 if(!requestedTask)return
 const {rows}=await db.query(explicitReviewCheckpointSql,[projectId,jobId,requestedTask])
 if(rows.length!==3||rows.some((row,i)=>row.depth!==i||row.projectId!==projectId||row.task?.taskId!==requestedTask))return
 const [current,prior,original]=rows
 if(current.jobId!==jobId||current.resumeFrom!==prior.jobId||prior.resumeFrom!==original.jobId)return
 for(const key of ['spec','dependencies','feedback','feedbackHashes']){
  if(![prior,original].every(row=>isDeepStrictEqual(current.task[key],row.task[key])))return
 }
 if(![prior,original].every(row=>isDeepStrictEqual(current.policySnapshot,row.policySnapshot)))return
 const sourceAttemptId=current.task.reviewReplayAttemptId
 if(!Array.isArray(original.sameRevisionReviewAttempts))return
 const sources=original.sameRevisionReviewAttempts.filter(attempt=>attempt.id===sourceAttemptId)
 if(sources.length!==1||original.sameRevisionReviewAttempts.at(-1)?.id!==sourceAttemptId)return
 original.attempt=sources[0]
 const grant={taskId:requestedTask,currentJobId:current.jobId,priorJobId:prior.jobId,originalJobId:original.jobId,
  originalAttemptId:sourceAttemptId,candidateId:current.task.candidateId,candidateHash:original.candidate?.hash,
  promptHash:original.attempt.failure?.promptHash,responseHash:original.attempt.failure?.responseHash}
 return {grant,current,prior,original}
}

// Invoke at the explicit route boundary (or an equivalent internal operator path),
// before queueing or consuming the checkpoint. The adapter never dispatches.
export async function proveRequestedArchivedReview(db,workers,project,jobId,options,{digest,validateReview}){
 const frozen=await readExplicitReviewCheckpoint(db,project.id,jobId,options)
 if(!frozen||typeof workers?.replaySectionAttempt!=='function')return
 const proof=await proveExplicitTwoBridgeReview({...frozen,digest,validateReview,verifyArchive:async native=>{
  const {original}=frozen
  const archive=await workers.replaySectionAttempt(project,{attemptId:native.id,role:'review',sessionId:native.receipt.sessionId,
   policyRevision:original.policyRevision,policySnapshot:original.policySnapshot,expectedExecution:native.receipt})
  if(!isDeepStrictEqual(archive.execution,native.receipt))return
  return archive
 }})
 if(!proof)return
 return {id:frozen.current.jobId,payload:frozen.current.payload,revision:frozen.current.policyRevision,policySnapshot:frozen.current.policySnapshot,
  archivedReviewEnvelope:{...frozen.grant,reviewedEnvelopeHash:proof.reviewedEnvelopeHash,transcriptHash:proof.proof.transcriptHash}}
}
