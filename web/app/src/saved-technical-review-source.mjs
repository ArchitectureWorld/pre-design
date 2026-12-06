import {isScopedConflict,readScopedConflictCheckpoint} from './scoped-conflict-retry-source.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {isDeepStrictEqual} from 'node:util'
import {savedReviewEnvelope,savedReviewDecision,SAVED_CONFLICTING_REVISE,SAVED_SCOPED_STRICT_REVISE} from './exact-review-envelope.mjs'
import {readBoundAmbiguousReviewCheckpoint} from './terminal-review-source.mjs'

const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value)
const terminal=['partial','failed']
const runTerminal=['partial','blocked']
export const savedTechnicalReviewSql=`
WITH pair AS (
 SELECT 0 depth,r.*,j.status job_state,j.payload,j.policy_snapshot FROM pd_section_agent_runs r
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id AND j.kind='workflow'
 WHERE r.project_id=$1 AND r.job_id=$2
 UNION ALL
 SELECT 1,r.*,j.status,j.payload,j.policy_snapshot FROM pd_section_agent_runs ch
 JOIN pd_section_agent_runs r ON r.job_id=ch.resume_from AND r.project_id=ch.project_id
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id AND j.kind='workflow'
 WHERE ch.project_id=$1 AND ch.job_id=$2
)
SELECT f.depth,f.job_id AS "jobId",f.project_id AS "projectId",f.owner_id AS "ownerId",f.outline_version AS "outlineVersion",
 f.plan_hash AS "planHash",f.policy_revision AS "policyRevision",f.policy_snapshot AS "policySnapshot",f.payload,
 f.job_state AS "jobState",f.status AS "runState",f.resume_from AS "resumeFrom",f.continuation_id AS "continuationId",
 jsonb_build_object('taskId',t.task_id,'revision',t.revision,'candidateId',t.candidate_id,'reviewId',t.review_id,'spec',t.spec,
  'dependencies',to_jsonb(t.dependencies),'feedback',to_jsonb(t.feedback),'feedbackHashes',to_jsonb(t.feedback_hashes),'state',t.state,
  'blockReason',t.block_reason,'researchCount',t.research_count,'reviewCount',t.review_count) AS task,
 card.result AS candidate,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'jobId',a.job_id,'taskId',a.task_id,
  'role',a.role,'revision',a.revision,'state',a.state,'result',a.result,'receipt',a.receipt,'failure',a.failure,
  'finished',a.finished_at IS NOT NULL) ORDER BY a.started_at,a.id),'[]'::jsonb)
  FROM pd_section_agent_attempts a WHERE a.job_id=f.job_id AND a.task_id=t.task_id) AS attempts
FROM pair f JOIN pd_section_agent_tasks t ON t.job_id=f.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts card ON card.id=t.candidate_id AND card.task_id=t.task_id AND card.revision=t.revision
   AND card.role='research' AND card.state='saved'
 JOIN pd_section_agent_runs issued ON issued.job_id=card.job_id AND issued.project_id=f.project_id
ORDER BY f.depth`

export function matchSavedTechnicalFrame(rows,{projectId,jobId,taskId,continuationId=null}){
 if(!Array.isArray(rows)||rows.length!==2)return
 const [head,source]=rows,t=head.task,s=source.task
 if(head.depth!==0||source.depth!==1||head.jobId!==jobId||head.projectId!==projectId||head.jobId===source.jobId||
  head.resumeFrom!==source.jobId||head.continuationId!==continuationId||source.continuationId!==head.jobId||
  ![head,source].every(r=>terminal.includes(r.jobState)&&runTerminal.includes(r.runState))||
  !['projectId','ownerId','outlineVersion','planHash','policyRevision'].every(k=>head[k]!==undefined&&head[k]===source[k])||
  !isDeepStrictEqual(head.policySnapshot,source.policySnapshot)||!t||!s||t.taskId!==taskId||s.taskId!==taskId||
  !isDeepStrictEqual(t,s)||t.state!=='blocked'||t.blockReason!=='review_failed'||t.reviewId!==null||
  !isDeepStrictEqual(head.candidate,source.candidate)||!hash(source.candidate?.candidateHash)||
  !Array.isArray(head.attempts)||head.attempts.length||!Array.isArray(source.attempts)||source.attempts.length!==1)return
 const prior=source.payload?.sectionRecovery?.technicalReviewRetry,a=source.attempts[0],r=a.receipt
 if(prior?.scope!=='technical-review-once'||!prior.authorizedBy||prior.taskId!==taskId||prior.candidateId!==t.candidateId||
  prior.candidateHash!==source.candidate.candidateHash||prior.revision!==t.revision||prior.researchCount!==t.researchCount||
  prior.expectedPreviousReviewCount+1!==t.reviewCount||a.jobId!==source.jobId||a.taskId!==taskId||a.role!=='review'||
  a.revision!==t.revision||a.state!=='failed'||a.result!==null||!a.finished||a.failure?.uncertain!==false||
  a.failure?.code!=='SECTION_REPLAY_UNAVAILABLE'||!hash(a.failure.promptHash)||!hash(a.failure.responseHash)||
  r?.scope!=='section-agent'||r.role!=='review'||r.outcome!=='completed'||r.attemptId!==a.id||
  r.sessionId!=='section-review-'+a.id||r.requestedPolicyRevision!==head.policyRevision||r.technicalReviewRetry||
  !r.actualRoute?.provider||!r.actualRoute?.model||!r.parent?.requests?.length||!r.calls?.length)return
 return {head,source,attempt:a,grant:{scope:'saved-technical-review',taskId,currentJobId:head.jobId,sourceJobId:source.jobId,sourceAttemptId:a.id,
  candidateId:t.candidateId,candidateHash:prior.candidateHash,revision:t.revision,reviewCount:t.reviewCount,researchCount:t.researchCount,
  promptHash:a.failure.promptHash,responseHash:a.failure.responseHash}}
}

async function matchDirectConflictingRevise(db,rows,{projectId,jobId,taskId,continuationId}){
 const [paid,previous]=rows,t=paid?.task,s=previous?.task,a=paid?.attempts?.[0],r=a?.receipt
 const jobGrant=paid?.payload?.sectionRecovery?.technicalReviewRetry,scoped=isScopedConflict(jobGrant)
 if(rows.length!==2||jobGrant?.variant!=='conflicting-issues-v1'||jobGrant.scope!=='technical-review-once'||
   paid.projectId!==projectId||paid.jobId!==jobId||paid.continuationId!==continuationId||previous.continuationId!==jobId||
   paid.resumeFrom!==previous.jobId||paid.depth!==0||previous.depth!==1||
   !['projectId','ownerId','outlineVersion','planHash','policyRevision'].every(k=>paid[k]!==undefined&&paid[k]===previous[k])||
   !terminal.includes(previous.jobState)||!runTerminal.includes(previous.runState)||t?.taskId!==taskId||jobGrant.taskId!==taskId||!s||
   !terminal.includes(paid.jobState)||!runTerminal.includes(paid.runState)||paid.attempts?.length!==1||
   !isDeepStrictEqual(paid.policySnapshot,previous.policySnapshot)||!isDeepStrictEqual(paid.candidate,previous.candidate)||
   !isDeepStrictEqual(t,{...s,reviewCount:s.reviewCount+1})||t.state!=='blocked'||t.blockReason!=='review_failed'||t.reviewId!==null||
   t.candidateId!==jobGrant.candidateId||paid.candidate?.candidateHash!==jobGrant.candidateHash||!hash(jobGrant.candidateHash)||
   t.revision!==jobGrant.revision||
   (scoped?(t.researchCount!==jobGrant.researchCount||t.reviewCount!==jobGrant.expectedPreviousReviewCount+1):(t.researchCount!==1||t.reviewCount!==2))||
   a.jobId!==jobId||a.taskId!==taskId||a.role!=='review'||a.revision!==t.revision||a.state!=='failed'||a.result!==null||!a.finished||
   a.failure?.uncertain!==false||a.failure?.code!=='SECTION_REPLAY_UNAVAILABLE'||
   a.failure?.message!=='原模型请求、实际调用或回合边界与平台留存收执不一致。'||!hash(a.failure.promptHash)||!hash(a.failure.responseHash)||
   r?.scope!=='section-agent'||r.role!=='review'||r.outcome!=='completed'||r.turnOutcome!=='completed'||r.attemptId!==a.id||
   r.sessionId!=='section-review-'+a.id||r.requestedPolicyRevision!==paid.policyRevision||r.technicalReviewRetry||
   r.calculations?.length||r.webFetches?.length||r.parent?.requests?.length!==2||(scoped?!(r.calls?.length>=2):r.calls?.length!==2))return
 const ancestry=scoped?await readScopedConflictCheckpoint(db,projectId,previous.jobId,taskId,{continuationId:jobId,verifyConsumed:true}):
  await readBoundAmbiguousReviewCheckpoint(db,projectId,previous.jobId,taskId,{maxReviewAttempts:3,continuationId:jobId})
 if(!ancestry||!await checkArchivedResearchLineage(db,projectId,jobId,previous.jobId,continuationId))return
 const {scope,variant,authorizedBy,revision,researchCount,expectedPreviousReviewCount,transcriptHash,...prior}=jobGrant
 if(!authorizedBy||!hash(transcriptHash)||!isDeepStrictEqual(prior,ancestry.grant))return
 return {head:paid,source:paid,attempt:a,grant:{scope:'saved-technical-review',variant:scoped?SAVED_SCOPED_STRICT_REVISE:SAVED_CONFLICTING_REVISE,taskId,currentJobId:jobId,sourceJobId:jobId,sourceAttemptId:a.id,
  candidateId:t.candidateId,candidateHash:jobGrant.candidateHash,revision:t.revision,researchCount:t.researchCount,reviewCount:t.reviewCount,
  promptHash:a.failure.promptHash,responseHash:a.failure.responseHash}}
}

export async function readSavedTechnicalFrame(db,projectId,jobId,taskId,continuationId=null){
 if(typeof taskId!=='string'||!taskId||taskId.length>100)return
 const rows=(await db.query(savedTechnicalReviewSql,[projectId,jobId,taskId])).rows,request={projectId,jobId,taskId,continuationId}
 const bound=matchSavedTechnicalFrame(rows,request)
 if(bound&&await checkArchivedResearchLineage(db,projectId,jobId,bound.source.jobId,continuationId))return bound
 return await matchDirectConflictingRevise(db,rows,request)
}

export async function proveSavedTechnicalReview(db,workers,project,jobId,taskId,{digest,validateReview}){
 const frame=await readSavedTechnicalFrame(db,project.id,jobId,taskId)
 if(!frame||typeof workers?.replaySectionAttempt!=='function')return
 const {head,source,attempt:a,grant}=frame
 const archive=await workers.replaySectionAttempt(project,{attemptId:a.id,role:'review',sessionId:a.receipt.sessionId,
  policyRevision:source.policyRevision,policySnapshot:source.policySnapshot,expectedExecution:a.receipt})
 const {proof,prompt,response}=archive??{}
 if(!isDeepStrictEqual(archive?.execution,a.receipt)||proof?.attemptId!==a.id||proof.role!=='review'||proof.sessionId!==a.receipt.sessionId||
   proof.projectId!==head.projectId||proof.policyRevision!==head.policyRevision||!hash(proof.transcriptHash)||
   proof.promptHash!==grant.promptHash||proof.responseHash!==grant.responseHash||typeof prompt!=='string'||typeof response!=='string'||
   digest(prompt)!==grant.promptHash||digest(response)!==grant.responseHash)return
 if(grant.variant===SAVED_SCOPED_STRICT_REVISE&&(!Array.isArray(archive.materialReads)||archive.materialReads.length||
   !Array.isArray(archive.webReads)||archive.webReads.length))return
 const body=savedReviewEnvelope(response,taskId,grant)
 if(!body)return
 const review=await validateReview(body,source)
 if(!['pass','revise','blocked'].includes(review?.decision)||!Array.isArray(review.issues)||!savedReviewDecision(review,grant))return
 return {id:head.jobId,payload:head.payload,revision:head.policyRevision,policySnapshot:head.policySnapshot,
  savedTechnicalReview:{...grant,transcriptHash:proof.transcriptHash,envelopeHash:digest(body)}}
}
