import {isDeepStrictEqual} from 'node:util'
import {signedConflictProof} from './scoped-conflict-proof.mjs'
import {digest as candidateDigest} from './dossier/contract.mjs'

import {CONFLICTING_ISSUES_REVIEW} from './conflicting-review-issues.mjs'

export const isScopedConflict = grant => grant?.variant===CONFLICTING_ISSUES_REVIEW && !!grant.originalJobId && grant.originalJobId===grant.currentJobId

// The latest known successful research revision must belong to an already
// authorized same-project amendment. The same check is re-run under lock before
// assignment/save. This is not a generic extension of the research/review limit.
export const scopedConflictSql=`
WITH unclaimed AS (
 SELECT dead.id
 FROM jobs dead
 WHERE dead.project_id=$1 AND dead.kind='workflow' AND dead.status='failed'
  AND dead.payload->>'recoverSectionRunJobId'=$2::uuid::text
  AND dead.payload#>>'{sectionRecovery,technicalReviewRetry,variant}'=$5
  AND dead.payload#>>'{sectionRecovery,technicalReviewRetry,currentJobId}'=$2::uuid::text
  AND dead.payload#>>'{sectionRecovery,technicalReviewRetry,originalJobId}'=$2::uuid::text
  AND dead.payload#>>'{sectionRecovery,technicalReviewRetry,taskId}'=$3
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_runs claimed WHERE claimed.job_id=dead.id)
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts called WHERE called.job_id=dead.id)
)
SELECT j.id AS "jobId",r.project_id AS "projectId",j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS "policyRevision",
 jsonb_build_object('taskId',t.task_id,'revision',t.revision,'candidateId',t.candidate_id,'researchCount',t.research_count,
   'reviewCount',t.review_count,'spec',t.spec,'dependencies',to_jsonb(t.dependencies),'feedback',to_jsonb(t.feedback)) AS task,
 jsonb_build_object('id',a.id,'jobId',a.job_id,'taskId',a.task_id,'role',a.role,'state',a.state,
   'result',a.result,'receipt',a.receipt,'failure',a.failure) AS attempt,
 jsonb_build_object('id',q.id,'data',q.result) AS candidate
FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
JOIN projects project ON project.id=r.project_id AND project.owner_id=r.owner_id AND project.archived_at IS NULL
JOIN pd_section_agent_runs previous ON previous.job_id=r.resume_from AND previous.project_id=r.project_id AND previous.owner_id=r.owner_id
 AND previous.outline_version=r.outline_version AND previous.policy_revision=r.policy_revision AND previous.plan_hash=r.plan_hash
 AND previous.continuation_id=r.job_id AND previous.status='partial'
JOIN jobs original ON original.id=previous.job_id AND original.project_id=r.project_id AND original.kind='workflow' AND original.status='partial'
JOIN pd_dossier_tasks dossier ON dossier.job_id=j.id AND dossier.project_id=r.project_id
JOIN pd_dossier_tasks old_dossier ON old_dossier.job_id=original.id AND old_dossier.project_id=r.project_id
 AND old_dossier.payload->>'snapshotHash'=dossier.payload->>'snapshotHash'
JOIN LATERAL (SELECT version,input_hash,confirmed_at FROM outline_versions WHERE project_id=r.project_id ORDER BY version DESC LIMIT 1) o ON true
JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
JOIN pd_section_agent_tasks before ON before.job_id=previous.job_id AND before.task_id=t.task_id
 AND before.state='blocked' AND before.block_reason='retry_limit'
 AND before.spec=t.spec AND before.dependencies=t.dependencies AND before.feedback=t.feedback AND before.feedback_hashes=t.feedback_hashes
 AND before.revision+1=t.revision AND before.research_count+1=t.research_count AND before.review_count+1=t.review_count
JOIN pd_section_agent_attempts q ON q.id=t.candidate_id AND q.job_id=r.job_id AND q.task_id=t.task_id AND q.revision=t.revision
 AND q.role='research' AND q.state='saved' AND q.finished_at IS NOT NULL
JOIN pd_section_agent_attempts a ON a.job_id=r.job_id AND a.task_id=t.task_id AND a.revision=t.revision
 AND a.role='review' AND a.state='failed' AND a.result IS NULL AND a.finished_at IS NOT NULL AND a.started_at>=q.finished_at
WHERE r.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
 AND (CASE WHEN $6::boolean THEN r.continuation_id IS NULL AND $4::uuid IS NOT NULL ELSE r.continuation_id IS NOT DISTINCT FROM $4::uuid END)
 AND (($7::boolean AND NOT $6::boolean AND $4::uuid IS NOT NULL AND r.continuation_id=$4::uuid) OR
  j.id=(SELECT id FROM jobs WHERE project_id=$1 AND kind='workflow' AND id IS DISTINCT FROM $4::uuid AND id NOT IN (SELECT id FROM unclaimed) ORDER BY created_at DESC,id DESC LIMIT 1))
 AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM jobs nxt WHERE nxt.id=$4 AND nxt.project_id=$1 AND nxt.kind='workflow'
   AND nxt.payload#>>'{sectionRecovery,technicalReviewRetry,variant}'=$5
   AND (NOT $6::boolean OR nxt.status='running') AND nxt.payload#>>'{sectionRecovery,technicalReviewRetry,originalJobId}'=j.id::text AND nxt.payload->>'recoverSectionRunJobId'=j.id::text))
 AND j.payload->>'sectionAgents'='true' AND j.payload->>'generatePresentation'='true'
 AND j.payload#>>'{sectionRecovery,jobId}'=original.id::text
 AND j.payload->>'authorizeReviewRevision'=t.task_id AND j.payload->>'consistencyRevision'='true'
 AND t.authorized_review_revision=j.payload#>'{sectionRecovery,authorizedReviewRevision}'
 AND t.authorized_review_revision->>'consistency'='true' AND nullif(t.authorized_review_revision->>'authorizedBy','') IS NOT NULL
 AND t.authorized_review_revision->>'reviewAttemptId'=before.review_id::text AND t.authorized_review_revision->>'sourceCandidateId'=before.candidate_id::text
 AND q.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=before.review_id::text
 AND q.receipt#>>'{authorizedReviewRevision,sourceCandidateHash}'=t.authorized_review_revision->>'sourceCandidateHash'
 AND q.receipt->>'scope'='section-agent' AND q.receipt->>'outcome'='completed'
 AND q.receipt->>'attemptId'=q.id::text AND q.receipt->>'requestedPolicyRevision'=r.policy_revision::text
 AND q.receipt#>'{parent,requests,0}' IS NOT NULL AND q.receipt#>'{calls,0}' IS NOT NULL
 AND j.policy_snapshot=original.policy_snapshot AND (j.policy_snapshot->>'revision')::int=r.policy_revision
 AND o.version=r.outline_version AND o.confirmed_at IS NOT NULL AND o.input_hash=j.payload->>'outlineInputHash'
 AND project.state#>>'{project,currentRevision}'=j.payload->>'baseRevision'
 AND dossier.payload->>'snapshotHash' ~ '^[a-f0-9]{64}$'
 AND dossier.payload->>'snapshotHash'=(SELECT snapshot_hash FROM pd_dossier_versions WHERE project_id=r.project_id ORDER BY revision DESC LIMIT 1)
 AND t.state='blocked' AND t.block_reason='review_failed' AND t.review_id IS NULL
 AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL AND t.authorized_revision_replay_attempt_id IS NULL
 AND t.repair_attempt_id IS NULL AND t.repair_reply_attempt_id IS NULL AND t.final_grounding_replay_attempt_id IS NULL
 AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'message'='逐节模型须返回完整 JSON。'
 AND a.failure->>'uncertain'='false' AND a.failure->>'promptHash' ~ '^[a-f0-9]{64}$'
 AND a.failure->>'responseHash' ~ '^[a-f0-9]{64}$'
 AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts seen WHERE seen.job_id=r.job_id AND seen.id NOT IN (a.id,q.id))
 AND NOT EXISTS(SELECT 1 FROM jobs used WHERE used.project_id=r.project_id AND used.id IS DISTINCT FROM $4::uuid AND used.id NOT IN (SELECT id FROM unclaimed)
  AND used.payload#>>'{sectionRecovery,technicalReviewRetry,candidateId}'=t.candidate_id::text)
 AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks peer WHERE peer.job_id=r.job_id AND peer.task_id<>t.task_id AND peer.state NOT IN ('approved','blocked'))
`

export async function readScopedConflictCheckpoint(db,projectId,jobId,taskId,{continuationId=null,beforeLink=false,verifyConsumed=false}={}){
 if(typeof taskId!=='string'||!taskId||taskId.length>100)return
 const {rows}=await db.query(scopedConflictSql,[projectId,jobId,taskId,continuationId,CONFLICTING_ISSUES_REVIEW,beforeLink===true,verifyConsumed===true])
 if(rows.length!==1)return
 const row=rows[0],{candidateHash,...card}=row.candidate?.data??{}
 if(card.finding?.taskId!==taskId||typeof candidateHash!=='string'||candidateDigest(card)!==candidateHash||
    !Number.isSafeInteger(row.task?.researchCount)||!Number.isSafeInteger(row.task?.reviewCount))return
 const origin={jobId,attempt:row.attempt,candidate:row.candidate}
 return {rows:[row],origin,grant:{taskId,currentJobId:jobId,originalJobId:jobId,originalAttemptId:row.attempt.id,
  candidateId:row.task.candidateId,candidateHash,promptHash:row.attempt.failure.promptHash,responseHash:row.attempt.failure.responseHash}}
}

export async function proveScopedConflict(db,workers,project,jobId,taskId,{digest}){
 const f=await readScopedConflictCheckpoint(db,project.id,jobId,taskId)
 if(!f||typeof workers?.replaySectionAttempt!=='function')return
 const h=f.rows[0],a=f.origin.attempt
 try{
  const archive=await workers.replaySectionAttempt(project,{attemptId:a.id,role:'review',sessionId:a.receipt.sessionId,
    policyRevision:h.policyRevision,policySnapshot:h.policySnapshot,expectedExecution:a.receipt})
  const proof=signedConflictProof({archive,attempt:a,projectId:project.id,taskId,candidateHash:f.grant.candidateHash,policyRevision:h.policyRevision,digest})
  if(!proof||!isDeepStrictEqual(archive.execution,a.receipt))return
  return {id:jobId,payload:h.payload,revision:h.policyRevision,policySnapshot:h.policySnapshot,technicalReviewRetry:{
   ...f.grant,scope:'technical-review-once',variant:CONFLICTING_ISSUES_REVIEW,transcriptHash:proof.transcriptHash,
   revision:h.task.revision,researchCount:h.task.researchCount,expectedPreviousReviewCount:h.task.reviewCount}}
 }catch{return}
}
