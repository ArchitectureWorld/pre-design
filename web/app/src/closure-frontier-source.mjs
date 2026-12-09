import {readInheritedReviewFrontier} from './inherited-review-frontier-source.mjs'
import {proveEmptyAnswerFrontierAnchor} from './empty-answer-frontier-anchor.mjs'
import {readCompactResearchGrant} from './compact-research-grant.mjs'
import {proveCompactFrontierAnchor} from './compact-frontier-anchor.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'
import {digest} from './dossier/contract.mjs'
import {planPristineAfterApproval} from './frontier.mjs'
import {proveClosureAnchor} from './closure-anchor.mjs'
import {readClosureSuccessor} from './closure-successor-source.mjs'

export async function readPristineClosurePlan(db,projectId,headId,successorId=null){
 const {rows}=await db.query(`WITH RECURSIVE lineage AS (
  SELECT r.*,0 depth,ARRAY[r.job_id] seen FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   WHERE r.job_id=$2 AND r.project_id=$1 AND r.continuation_id IS NULL AND r.status='partial' AND j.status='partial' AND j.kind='workflow'
   AND (j.payload#>>'{sectionRecovery,authorizedReviewRevision,projectionKind}'='deferred-aside' OR j.payload#>'{sectionRecovery,compactOutputResearch}' IS NOT NULL
     OR (j.payload#>>'{sectionRecovery,authorizedReviewRevision,emptyReviewAnswer}'='true' AND j.payload->>'consistencyRevision'='true'
      AND j.payload->>'researchEditorialScope'='true'))
   AND j.id=(SELECT x.id FROM jobs x WHERE x.project_id=$1 AND x.kind='workflow' AND x.id IS DISTINCT FROM $3::uuid
     AND (j.payload#>'{sectionRecovery,compactOutputResearch}' IS NULL OR EXISTS(SELECT 1 FROM pd_section_agent_runs rx WHERE rx.job_id=x.id AND rx.project_id=x.project_id))
     ORDER BY x.created_at DESC,x.id DESC LIMIT 1)
   AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM jobs WHERE id=$3 AND project_id=$1 AND kind='workflow' AND status='running'
    AND payload->>'continueUntouchedDependencies'='true' AND payload->>'recoverSectionRunJobId'=$2::uuid::text))
  UNION ALL
  SELECT p.*,c.depth+1,c.seen||p.job_id FROM lineage c JOIN pd_section_agent_runs p ON p.job_id=c.resume_from AND p.continuation_id=c.job_id
   WHERE p.project_id=$1 AND c.depth<31 AND NOT p.job_id=ANY(c.seen)
 ), attempts AS (
  SELECT a.* FROM pd_section_agent_attempts a JOIN lineage l ON l.job_id=a.job_id
 ), anchor AS (
  SELECT h.job_id,h.resume_from,h.policy_revision,h.owner_id,j.payload,
    coalesce(j.payload#>'{sectionRecovery,compactOutputResearch}',j.payload#>'{sectionRecovery,authorizedReviewRevision}') AS "grant"
   FROM lineage h JOIN jobs j ON j.id=h.job_id WHERE h.depth=0
 ), manifest AS (
  SELECT t.task_id "taskId",t.position,t.dependencies,t.state,t.block_reason AS reason,t.spec,t.revision,t.research_count AS "researchCount",
  t.review_count AS "reviewCount",t.candidate_id AS "candidateId",t.review_id AS "reviewId",t.feedback,
  t.authorized_review_revision AS "grant",
  (cardinality(t.feedback_hashes)<>0 OR t.repair_attempt_id IS NOT NULL OR t.repair_reply_attempt_id IS NOT NULL OR t.scope_review_attempt_id IS NOT NULL
   OR t.final_grounding_replay_attempt_id IS NOT NULL OR t.authorized_review_revision IS NOT NULL OR t.authorized_revision_replay_attempt_id IS NOT NULL
   OR t.review_replay_attempt_id IS NOT NULL) AS "hasRepairMarker",
  ca.result->>'candidateHash' AS "candidateHash",
  coalesce(ca.role='research' AND ca.state='saved' AND ca.task_id=t.task_id AND ca.revision=t.revision AND ca.result->>'candidateHash' ~ '^[a-f0-9]{64}$' AND
   va.role='review' AND va.state='saved' AND va.task_id=t.task_id AND va.revision=t.revision AND va.result->>'decision'='pass',false) AS "signedApproval"
  FROM anchor h JOIN pd_section_agent_tasks t ON t.job_id=h.job_id
  LEFT JOIN attempts ca ON ca.id=t.candidate_id LEFT JOIN attempts va ON va.id=t.review_id
 )
 SELECT h.job_id AS "headId",h.resume_from AS "parentId",h.policy_revision AS policy,h.owner_id AS "ownerId",h.payload,h."grant",l.continuation_id AS "parentContinuation",
  (SELECT k.payload FROM jobs k WHERE k.project_id=$1 AND k.id=h.resume_from) AS "parentPayload",
  (SELECT job_id FROM lineage WHERE resume_from IS NULL) AS "originId",
  (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.position) FROM manifest m) AS manifest,
  (SELECT jsonb_agg(DISTINCT a.task_id) FROM attempts a) AS "priorAttemptTaskIds",
  (SELECT jsonb_agg(a.id) FROM attempts a WHERE a.job_id=h.job_id) AS "localAttemptIds",
  (SELECT jsonb_agg(jsonb_build_object('jobId',a.job_id,'id',a.id,'taskId',a.task_id,'role',a.role,'state',a.state,'revision',a.revision,
   'startedAt',a.started_at,'finishedAt',a.finished_at,'receipt',a.receipt,'result',a.result)) FROM attempts a JOIN manifest m ON m."taskId"=h."grant"->>'taskId'
   WHERE a.id IN (m."candidateId",m."reviewId") OR a.id::text IN (h."grant"->>'sourceCandidateId',h."grant"->>'reviewAttemptId')) AS "anchorAttempts"
 FROM anchor h JOIN lineage l ON l.depth=1
 `,[projectId,headId,successorId])
 if(rows.length===0)return (await readClosureSuccessor(db,projectId,headId,successorId))??readInheritedReviewFrontier(db,projectId,headId,successorId)
 const r=rows[0]
 if(rows.length!==1||!r.originId||!r.grant||!isOriginalMaterialsLane(r.payload)||!Array.isArray(r.manifest)||
    !Array.isArray(r.anchorAttempts)||
    !await checkArchivedResearchLineage(db,projectId,headId,r.originId))return null
 const t=r.manifest.find(t=>t.taskId===r.grant.taskId),get=id=>r.anchorAttempts.find(a=>a.id===id)
 if(!t)return null
 if(r.payload.sectionRecovery?.compactOutputResearch){
  if(r.parentContinuation!==headId||r.payload.compactOutputResearchTask!==t.taskId||r.anchorAttempts.length!==2||r.grant.ownerId!==r.ownerId)return null
  const prior=await readCompactResearchGrant(db,{projectId,ownerId:r.ownerId,headJobId:r.parentId,taskId:t.taskId},headId)
  const anchor=proveCompactFrontierAnchor({grant:r.grant,prior,task:t,policy:r.policy,headId,parentId:r.parentId,
     attempts:r.anchorAttempts,localAttemptIds:r.localAttemptIds})
  return anchor?planPristineAfterApproval({rows:r.manifest,anchor,priorAttemptTaskIds:r.priorAttemptTaskIds}):null
 }
 if(r.anchorAttempts.length!==4)return null
 if(r.grant.emptyReviewAnswer===true){
  const anchor=proveEmptyAnswerFrontierAnchor({verifiedLineage:true,sourceOnly:true,policy:r.policy,ownerId:r.ownerId,grant:r.grant,
   task:t,headId:r.headId,parentId:r.parentId,parentContinuation:r.parentContinuation,parentPayload:r.parentPayload,
   candidate:get(t.candidateId),review:get(t.reviewId),priorCandidate:get(r.grant.sourceCandidateId),priorReview:get(r.grant.reviewAttemptId),
   localAttemptIds:r.localAttemptIds,digest})
  const plan=anchor?planPristineAfterApproval({rows:r.manifest,anchor,priorAttemptTaskIds:r.priorAttemptTaskIds}):null
  return plan?{...plan,taskIds:plan.taskIds.slice(0,5)}:null
 }
 const anchor=proveClosureAnchor({verifiedLineage:true,sourceOnly:true,policy:r.policy,task:{...t,blockReason:t.reason},grant:r.grant,
  current:{jobId:r.headId,resumeFrom:r.parentId},prior:{jobId:r.parentId,continuationId:r.parentContinuation},
  candidate:get(t.candidateId),review:get(t.reviewId),priorCandidate:get(r.grant.sourceCandidateId),priorReview:get(r.grant.reviewAttemptId),
  localAttemptIds:r.localAttemptIds,digest})
 if(!anchor)return null
 return planPristineAfterApproval({rows:r.manifest,anchor,priorAttemptTaskIds:r.priorAttemptTaskIds})
}
