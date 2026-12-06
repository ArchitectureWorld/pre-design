
import {isDeepStrictEqual} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {ARCHIVED_IDENTITY_REVISION,bindArchivedReviewIssues} from './archived-revise-positions.mjs'

const validNative=(r,role,attemptId,policy)=>r?.scope==='section-agent'&&r.role===role&&r.outcome==='completed'&&
 r.attemptId===attemptId&&r.requestedPolicyRevision===policy&&r.sessionId==='section-'+role+'-'+attemptId&&
 !!r.parent?.requests?.length&&!!r.calls?.length&&!!r.actualRoute?.provider&&!!r.actualRoute?.model


const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
async function inheritedResearchReceipt(db,r,projectId,taskId){
 const rr=r.researchReceipt
 if(validNative(rr,'research',r.sourceCandidateId,r.revision))return true
 const proof=rr?.proof, trace=rr?.authorizedReviewRevision
 if(rr?.scope!=='authorized-review-replay'||rr.role!=='research'||!trace||rr.calls||rr.parent||rr.actualRoute||
  proof?.role!=='research'||proof.attemptId!==rr.sourceAttemptId||proof.projectId!==projectId||proof.policyRevision!==r.revision||
  ![proof.transcriptHash,proof.promptHash,proof.responseHash].every(sha)||trace.promptHash!==proof.promptHash||
  trace.responseHash!==proof.responseHash)return false
 const {rows:[paid]}=await db.query(`SELECT a.receipt,a.failure FROM pd_section_agent_attempts a JOIN jobs j ON j.id=a.job_id
  WHERE j.project_id=$1 AND j.kind='workflow' AND a.job_id=$2 AND a.id=$3 AND a.task_id=$4 AND a.revision=$5
  AND a.role='research' AND a.state='failed' AND a.finished_at IS NOT NULL`,
  [projectId,rr.sourceJobId,rr.sourceAttemptId,taskId,r.sourceRevision])
 if(!validNative(paid?.receipt,'research',rr.sourceAttemptId,r.revision)||paid.failure?.uncertain!==false||
   paid.failure?.code!=='SECTION_INVALID'||paid.receipt.sessionId!==proof.sessionId||
   !isDeepStrictEqual(paid.receipt.authorizedReviewRevision,trace))return false
 return await checkArchivedResearchLineage(db,projectId,r.id,rr.sourceJobId)
}

export async function readInheritedNativeRevise(db,projectId,jobId,taskId){
 const {rows}=await db.query(`
 SELECT lead.id,lead.payload,lead.policy_snapshot AS "policySnapshot",h.policy_revision AS revision,v.job_id AS "issuedJob",
   t.revision AS "sourceRevision",t.candidate_id AS "sourceCandidateId",t.review_id AS "reviewAttemptId",
   t.feedback, a.result AS candidate,v.result AS review,a.receipt AS "researchReceipt",v.receipt AS "reviewReceipt",
   jsonb_build_array(t.spec,t.dependencies,t.position,t.feedback,t.feedback_hashes,t.research_count,t.review_count,t.state,t.block_reason,t.revision) AS "headTask",
   jsonb_build_array(s.spec,s.dependencies,s.position,s.feedback,s.feedback_hashes,s.research_count,s.review_count,s.state,s.block_reason,s.revision) AS "sourceTask"
 FROM jobs lead JOIN pd_section_agent_runs h ON h.job_id=lead.id AND h.project_id=lead.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.revision=t.revision
   AND a.role='research' AND a.state='saved' AND a.finished_at IS NOT NULL
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.revision=t.revision
   AND v.job_id=a.job_id AND v.role='review' AND v.state='saved' AND a.finished_at<=v.started_at AND v.finished_at IS NOT NULL
 JOIN pd_section_agent_tasks s ON s.job_id=v.job_id AND s.task_id=t.task_id AND s.candidate_id=a.id AND s.review_id=v.id
 WHERE lead.project_id=$1 AND lead.id=$2 AND lead.kind='workflow' AND lead.status='partial'
   AND lead.payload->>'generatePresentation'='true' AND lead.payload->>'sectionAgents'='true'
   AND lead.payload#>>'{sectionRecovery,authorizedReviewRevision,mode}'=$4
   AND lead.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceReviewCount}'='2'
   AND h.status='partial' AND h.continuation_id IS NULL AND h.job_id<>v.job_id
   AND t.state='blocked' AND t.block_reason='review' AND t.research_count=3 AND t.review_count=2
   AND t.authorized_review_revision IS NULL AND t.authorized_revision_replay_attempt_id IS NULL
   AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks peer WHERE peer.job_id=h.job_id AND peer.task_id<>t.task_id
     AND peer.state IN ('pending','awaiting_review','researching','reviewing'))
   AND EXISTS(SELECT 1 FROM pd_section_agent_tasks peer WHERE peer.job_id=h.job_id AND peer.state='blocked'
     AND peer.block_reason='dependency' AND peer.research_count=0 AND peer.review_count=0 AND t.task_id=ANY(peer.dependencies))
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts later WHERE later.job_id=h.job_id AND later.task_id=t.task_id)
 `,[projectId,jobId,taskId,ARCHIVED_IDENTITY_REVISION])
 if(rows.length!==1)return null
 const r=rows[0],{candidateHash,...fields}=r.candidate??{}
 if(!isDeepStrictEqual(r.headTask,r.sourceTask)||r.policySnapshot?.revision!==r.revision||r.candidate?.finding?.taskId!==taskId||
    digest(fields)!==candidateHash||fields.calculations?.length||!isDeepStrictEqual(r.feedback,r.review.issues)||
    !await inheritedResearchReceipt(db,r,projectId,taskId)||
    !validNative(r.reviewReceipt,'review',r.reviewAttemptId,r.revision)||
    r.reviewReceipt.calculations?.length||r.reviewReceipt.webFetches?.length||
    !await checkArchivedResearchLineage(db,projectId,jobId,r.issuedJob))return null
 const scope=bindArchivedReviewIssues(r.candidate,r.review)
 if(!scope||!scope.allowAnswer||scope.targets.length>3||scope.gapTargets?.length)return null
 return {id:r.id,payload:r.payload,policySnapshot:r.policySnapshot,revision:r.revision,authorizedReviewRevision:{
  mode:ARCHIVED_IDENTITY_REVISION,taskId,reviewAttemptId:r.reviewAttemptId,sourceCandidateId:r.sourceCandidateId,
  sourceCandidateHash:candidateHash,sourceRevision:r.sourceRevision,sourceResearchCount:3,sourceReviewCount:2,...scope}}
}

