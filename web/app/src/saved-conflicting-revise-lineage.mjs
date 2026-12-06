
import {isDeepStrictEqual} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {readSavedTechnicalFrame} from './saved-technical-review-source.mjs'
import {SAVED_CONFLICTING_REVISE,savedReviewEnvelope,savedReviewDecision} from './exact-review-envelope.mjs'
import {ARCHIVED_IDENTITY_REVISION,bindArchivedReviewIssues} from './archived-revise-positions.mjs'
import {sectionReview,sectionReviewEvidence,sectionReviewEcho,sectionInputHash} from './section-agents.mjs'

export async function readSavedConflictingRevision(db,projectId,jobId,taskId){
 const {rows}=await db.query(`
 SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS "revision",
   r.resume_from AS "originalJobId",r.input_hash AS "inputHash",src.input_hash AS "sourceInputHash",
   d.payload AS "dossierTask",t.spec,t.dependencies,t.feedback,t.revision AS "sourceRevision",
   t.research_count AS "sourceResearchCount",t.review_count AS "sourceReviewCount",t.candidate_id AS "sourceCandidateId",
   t.review_replay_attempt_id AS "replayAttemptId",v.id AS "reviewAttemptId",v.result AS review,v.receipt
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_runs src ON src.job_id=r.resume_from AND src.project_id=r.project_id AND src.owner_id=r.owner_id
   AND src.plan_hash=r.plan_hash AND src.outline_version=r.outline_version AND src.policy_revision=r.policy_revision AND src.continuation_id=r.job_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=j.id AND v.task_id=t.task_id AND v.revision=t.revision
 JOIN pd_dossier_tasks d ON d.job_id=j.id AND d.project_id=j.project_id
 JOIN pd_dossier_tasks d0 ON d0.job_id=src.job_id AND d0.project_id=j.project_id
   AND d.payload->>'snapshotHash'=d0.payload->>'snapshotHash' AND d.payload->>'snapshotHash' ~ '^[a-f0-9]{64}$'
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status='partial' AND r.status='partial' AND r.continuation_id IS NULL
  AND j.payload->>'recoverSectionRunJobId'=src.job_id::text AND j.payload->>'recoverSavedTechnicalReviewTask'=t.task_id
  AND j.payload->>'generatePresentation'='true' AND j.payload->>'sectionAgents'='true'
  AND j.payload#>>'{sectionRecovery,savedTechnicalReview,variant}'=$4
  AND t.state='blocked' AND t.block_reason='review' AND t.research_count=1 AND t.review_count=2
  AND t.authorized_review_revision IS NULL AND t.authorized_revision_replay_attempt_id IS NULL
  AND t.scope_review_attempt_id IS NULL
  AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL AND v.receipt->>'scope'='section-review-replay'
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks peer WHERE peer.job_id=j.id AND peer.task_id<>t.task_id AND peer.state IN ('pending','awaiting_review','researching','reviewing'))
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts a WHERE a.job_id=j.id AND a.id<>v.id)`,
 [projectId,jobId,taskId,SAVED_CONFLICTING_REVISE])
 if(rows.length!==1)return null
 const row=rows[0],grant=row.payload.sectionRecovery.savedTechnicalReview,receipt=row.receipt,proof=receipt.proof
 const frame=await readSavedTechnicalFrame(db,projectId,row.originalJobId,taskId,jobId)
 if(!frame||!grant.authorizedBy||!isDeepStrictEqual(frame.source.policySnapshot,row.policySnapshot))return null
 const {authorizedBy,transcriptHash,envelopeHash,...binding}=grant
 const {source,attempt}=frame
 if(!isDeepStrictEqual(binding,frame.grant)||row.sourceRevision!==grant.revision||row.sourceCandidateId!==grant.candidateId||
   row.sourceResearchCount!==grant.researchCount||row.sourceReviewCount!==grant.reviewCount||
   row.replayAttemptId&&row.replayAttemptId!==grant.sourceAttemptId||
   !isDeepStrictEqual(source.task.spec,row.spec)||!isDeepStrictEqual(source.task.dependencies,row.dependencies))return null
 const calc={payload:row.payload,policy_snapshot:row.policySnapshot,dossierTask:row.dossierTask}
 if(sectionInputHash(calc,source.payload.sectionContractHash)!==row.sourceInputHash||
    sectionInputHash(calc,row.payload.sectionContractHash)!==row.inputHash)return null
 const candidate=source.candidate,{candidateHash,...card}=candidate
 if(digest(card)!==candidateHash||card.calculations?.length||receipt.role!=='review'||receipt.savedTechnicalReview!==true||
   receipt.sourceJobId!==grant.sourceJobId||receipt.sourceAttemptId!==grant.sourceAttemptId||receipt.candidateHash!==candidateHash||
   receipt.actualRoute||receipt.calls||receipt.parent||receipt.attemptId||
   proof?.projectId!==projectId||proof.policyRevision!==row.revision||proof.role!=='review'||proof.attemptId!==attempt.id||
   proof.sessionId!==attempt.receipt.sessionId||proof.transcriptHash!==transcriptHash||
   proof.responseHash!==grant.responseHash||proof.promptHash!==grant.promptHash||
   typeof receipt.sourceResponse!=='string'||digest(receipt.sourceResponse)!==grant.responseHash)return null
 const raw=savedReviewEnvelope(receipt.sourceResponse,taskId,grant)
 if(!raw||digest(raw)!==envelopeHash)return null
 const deps=row.dependencies.length?(await db.query(`
 SELECT t.task_id AS "taskId",coalesce(v.result->'adoptedCandidate',a.result) AS candidate
 FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
 JOIN pd_section_agent_attempts v ON v.id=t.review_id WHERE t.job_id=$1 AND t.task_id=ANY($2::text[]) AND t.state='approved'
 ORDER BY array_position($2::text[],t.task_id)`,[jobId,row.dependencies])).rows:[]
 if(deps.length!==row.dependencies.length)return null
 let review
 try{review=sectionReview(raw,row.spec,candidate,sectionReviewEvidence(candidate,deps),sectionReviewEcho(candidate,deps,source.task.feedback))}
 catch{return null}
 if(!savedReviewDecision(review,grant)||!isDeepStrictEqual(row.review,review)||!isDeepStrictEqual(row.feedback,review.issues))return null
 const scope=bindArchivedReviewIssues(candidate,review)
 if(!scope)return null
 return {id:jobId,payload:row.payload,revision:row.revision,policySnapshot:row.policySnapshot,authorizedReviewRevision:{
  mode:ARCHIVED_IDENTITY_REVISION,taskId,reviewAttemptId:row.reviewAttemptId,sourceCandidateId:row.sourceCandidateId,
  sourceCandidateHash:candidateHash,sourceRevision:row.sourceRevision,sourceResearchCount:1,sourceReviewCount:2,...scope}}
}

