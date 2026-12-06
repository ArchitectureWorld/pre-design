import {isDeepStrictEqual} from 'node:util'
import {IDENTITY_REVISE_ONLY,readDirectIdentityReview,recheckDirectIdentityBody} from './direct-identity-review-replay.mjs'
import {digest} from './dossier/contract.mjs'
import {sectionReview,sectionReviewEvidence,sectionReviewEcho,sectionInputHash} from './section-agents.mjs'
import {ARCHIVED_IDENTITY_REVISION,bindArchivedReviewIssues} from './archived-revise-positions.mjs'


/** Same lock-time check as enqueue, preserving the original certified replay and all attempt counters. */
export async function readArchivedIdentityRevision(db,projectId,jobId,taskId){
 const {rows}=await db.query(`
 SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS "revision",
  r.resume_from AS "originalJobId",r.plan_hash AS "planHash",r.input_hash AS "inputHash",original.input_hash AS "sourceInputHash",d.payload AS "dossierTask",t.spec,t.dependencies,t.feedback,t.revision AS "sourceRevision",
  t.research_count AS "sourceResearchCount",t.candidate_id AS "sourceCandidateId",v.id AS "reviewAttemptId",v.result AS review,v.receipt
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_runs original ON original.job_id=r.resume_from AND original.project_id=r.project_id
   AND original.owner_id=r.owner_id AND original.plan_hash=r.plan_hash
   AND original.outline_version=r.outline_version AND original.policy_revision=r.policy_revision AND original.continuation_id=r.job_id
 JOIN pd_dossier_tasks d ON d.job_id=j.id AND d.project_id=j.project_id
 JOIN pd_dossier_tasks previous_dossier ON previous_dossier.job_id=original.job_id AND previous_dossier.project_id=j.project_id
   AND d.payload->>\'snapshotHash\'=previous_dossier.payload->>\'snapshotHash\' AND d.payload->>\'snapshotHash\' ~ \'^[a-f0-9]{64}$\'
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=j.id AND v.task_id=t.task_id AND v.revision=t.revision
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status='partial' AND r.status='partial' AND r.continuation_id IS NULL
   AND j.payload->>'recoverSectionRunJobId'=original.job_id::text AND j.payload->>'recoverArchivedReviewTask'=t.task_id
   AND j.payload#>>'{sectionRecovery,archivedReviewEnvelope,mode}'=$4
   AND j.payload->>'generatePresentation'='true' AND j.payload->>'sectionAgents'='true'
   AND t.state='blocked' AND t.block_reason='review' AND t.research_count BETWEEN 1 AND 2 AND t.review_count=1
   AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
   AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL AND v.receipt->>'scope'='section-review-replay'
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts a WHERE a.job_id=j.id AND a.id<>v.id)
 `,[projectId,jobId,taskId,IDENTITY_REVISE_ONLY])
 if(rows.length!==1)return null
 const row=rows[0],grant=row.payload?.sectionRecovery?.archivedReviewEnvelope,receipt=row.receipt
 const direct=await readDirectIdentityReview(db,projectId,row.originalJobId,taskId,jobId)
 if(!direct||!grant||!grant.authorizedBy||!isDeepStrictEqual(direct.source.policySnapshot,row.policySnapshot))return null
 const calc={payload:row.payload,policy_snapshot:row.policySnapshot,dossierTask:row.dossierTask}
 if(sectionInputHash(calc,direct.source.payload.sectionContractHash)!==row.sourceInputHash||
    sectionInputHash(calc,row.payload.sectionContractHash)!==row.inputHash)return null
 const {authorizedBy,transcriptHash,reviewedEnvelopeHash,...binding}=grant
 const r=direct.task, source=direct.source, candidate=direct.original.candidate.data
 if(!isDeepStrictEqual(binding,direct.grant)||row.sourceCandidateId!==grant.candidateId||row.sourceRevision!==r.revision||
   row.sourceResearchCount!==r.researchCount||r.reviewCount!==1||r.researchCount>2||
   !isDeepStrictEqual(row.dependencies,r.dependencies)||!isDeepStrictEqual(row.spec,r.spec)||
   receipt.sourceAttemptId!==grant.originalAttemptId||receipt.sourceJobId!==grant.originalJobId||receipt.role!=='review'||
   receipt.scope!=='section-review-replay'||receipt.candidateHash!==grant.candidateHash||receipt.actualRoute||receipt.calls||receipt.parent||receipt.attemptId)return null
 const {candidateHash,...card}=candidate
 if(digest(card)!==candidateHash||card.calculations?.length)return null
 const body=recheckDirectIdentityBody({grant,raw:receipt.sourceResponse,proof:receipt.proof,failure:source.failure,
   sessionId:source.sessionId,policyRevision:row.revision,digest})
 if(!body)return null
 const dependencies=r.dependencies.length?(await db.query(`
 SELECT t.task_id AS "taskId",coalesce(v.result->'adoptedCandidate',a.result) AS candidate
 FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id JOIN pd_section_agent_attempts v ON v.id=t.review_id
 WHERE t.job_id=$1 AND t.task_id=ANY($2::text[]) AND t.state='approved' ORDER BY array_position($2::text[],t.task_id)
 `,[row.originalJobId,r.dependencies])).rows:[]
 if(dependencies.length!==r.dependencies.length)return null
 let verified
 try{verified=sectionReview(body,r.spec,candidate,sectionReviewEvidence(candidate,dependencies),sectionReviewEcho(candidate,dependencies,r.feedback))}catch{return null}
 if(!isDeepStrictEqual(row.review,verified)||!isDeepStrictEqual(row.feedback,verified.issues))return null
 const scope=bindArchivedReviewIssues(candidate,verified)
 if(!scope)return null
 return {id:row.id,payload:row.payload,policySnapshot:row.policySnapshot,revision:row.revision,authorizedReviewRevision:{
  mode:ARCHIVED_IDENTITY_REVISION,taskId,reviewAttemptId:row.reviewAttemptId,sourceCandidateId:row.sourceCandidateId,
  sourceCandidateHash:candidateHash,sourceRevision:row.sourceRevision,sourceResearchCount:row.sourceResearchCount,...scope}}
}
