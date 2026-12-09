import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {readOutputLimitedReview} from './section-output-limit-retry.mjs'
import {maxSectionRoleAttempts} from './section-research-lineage.mjs'
import {approveInheritedReviewAnchor} from './inherited-review-frontier-anchor.mjs'
import {planPristineAfterApproval} from './frontier.mjs'
import {digest} from './dossier/contract.mjs'

export async function readInheritedReviewFrontier(db,projectId,head,successorId=null){
 const {rows:[frame]}=await db.query(`WITH RECURSIVE chain AS (
 SELECT r.*,j.payload,0 AS depth,ARRAY[r.job_id] seen
 FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
 WHERE r.project_id=$1 AND r.job_id=$2 AND r.continuation_id IS NULL AND r.status='partial' AND j.status='partial'
   AND j.kind='workflow' AND j.payload->>'sectionResearchOnly'='true' AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'policyResearch'='false'
   AND j.payload->>'researchEditorialScope'='true' AND j.payload#>>'{sectionRecovery,outputLimitReview,originJobId}' IS NOT NULL
   AND r.job_id=(SELECT t.job_id FROM pd_section_agent_runs t JOIN jobs w ON w.id=t.job_id AND w.project_id=t.project_id
     WHERE t.project_id=r.project_id AND t.job_id IS DISTINCT FROM $3::uuid ORDER BY w.created_at DESC,w.id DESC LIMIT 1)
   AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM jobs n WHERE n.project_id=$1 AND n.id=$3 AND n.kind='workflow' AND n.status='running'
    AND n.payload->>'continueUntouchedDependencies'='true' AND n.payload->>'recoverSectionRunJobId'=$2::uuid::text))
 UNION ALL
 SELECT p.*,j.payload,h.depth+1,h.seen||p.job_id FROM chain h JOIN pd_section_agent_runs p
   ON p.job_id=h.resume_from AND p.continuation_id=h.job_id JOIN jobs j ON j.id=p.job_id AND j.project_id=p.project_id
 WHERE p.project_id=$1 AND p.owner_id=h.owner_id AND p.plan_hash=h.plan_hash AND p.policy_revision=h.policy_revision
   AND h.depth<31 AND NOT p.job_id=ANY(h.seen)
 ), att AS (SELECT a.* FROM pd_section_agent_attempts a JOIN chain r ON r.job_id=a.job_id),
 manifest AS (
 SELECT t.task_id AS "taskId",t.position,t.dependencies,t.state,t.block_reason AS reason,t.revision,t.research_count AS "researchCount",
  t.review_count AS "reviewCount",t.candidate_id AS "candidateId",t.review_id AS "reviewId",t.feedback,
  (cardinality(t.feedback_hashes)<>0 OR t.repair_attempt_id IS NOT NULL OR t.repair_reply_attempt_id IS NOT NULL OR t.scope_review_attempt_id IS NOT NULL
   OR t.final_grounding_replay_attempt_id IS NOT NULL OR t.authorized_review_revision IS NOT NULL OR t.authorized_revision_replay_attempt_id IS NOT NULL
   OR t.review_replay_attempt_id IS NOT NULL) AS "hasRepairMarker",
  a.result->>'candidateHash' AS "candidateHash",
  coalesce(a.role='research' AND a.state='saved' AND a.task_id=t.task_id AND a.revision=t.revision AND a.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
   AND v.role='review' AND v.state='saved' AND v.task_id=t.task_id AND v.revision=t.revision AND v.result->>'decision'='pass',false) AS "signedApproval"
 FROM pd_section_agent_tasks t LEFT JOIN att a ON a.id=t.candidate_id LEFT JOIN att v ON v.id=t.review_id WHERE t.job_id=$2
 ), anchors AS (
 SELECT t.task_id AS "taskId",t.state,t.revision,t.research_count AS "researchCount",t.review_count AS "reviewCount",
  t.candidate_id AS "candidateId",t.review_id AS "reviewId",av.policy_revision AS policy,av.owner_id AS "ownerId",
  av.job_id AS "issuingRun",av.depth,a.job_id AS "candidateJob",a.result AS candidate,a.finished_at AS "candidateFinished",
  old.finished_at AS "failureFinished",v.started_at AS "reviewStarted",v.result AS review,v.receipt,
  av.payload#>'{sectionRecovery,outputLimitReview}' AS grant,to_jsonb(t)-'job_id' AS "currentTask",to_jsonb(issued)-'job_id' AS "issuedTask",
  (SELECT jsonb_agg(o.id) FROM att o WHERE o.job_id=v.job_id) AS "localAttemptIds"
 FROM pd_section_agent_tasks t JOIN att a ON a.id=t.candidate_id AND a.role='research' AND a.state='saved'
 JOIN att v ON v.id=t.review_id AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL
 JOIN chain av ON av.job_id=v.job_id AND av.payload#>>'{sectionRecovery,outputLimitReview,taskId}'=t.task_id
 JOIN chain origin ON origin.job_id=a.job_id AND origin.depth>av.depth
  AND origin.job_id::text=av.payload#>>'{sectionRecovery,outputLimitReview,originJobId}'
  AND origin.continuation_id::text=av.payload#>>'{sectionRecovery,outputLimitReview,originChild}'
 JOIN att old ON old.id::text=av.payload#>>'{sectionRecovery,outputLimitReview,attemptId}'
   AND old.job_id=origin.job_id AND old.task_id=t.task_id AND old.revision=t.revision AND old.role='review'
   AND old.state='failed' AND old.failure->>'code'='SECTION_MODEL_OUTPUT_LIMIT' AND old.failure->>'uncertain'='false'
 JOIN pd_section_agent_tasks issued ON issued.job_id=av.job_id AND issued.task_id=t.task_id
 WHERE t.job_id=$2 AND t.state='approved' AND a.task_id=t.task_id AND v.task_id=t.task_id AND a.revision=t.revision AND v.revision=t.revision
   AND EXISTS(SELECT 1 FROM pd_section_agent_tasks child WHERE child.job_id=t.job_id AND child.state='blocked'
      AND child.block_reason='dependency' AND t.task_id=ANY(child.dependencies))
 ) SELECT (SELECT jsonb_agg(to_jsonb(m) ORDER BY position) FROM manifest m) AS manifest,
  (SELECT jsonb_agg(DISTINCT task_id) FROM att) AS attempted,
  (SELECT jsonb_agg(to_jsonb(a) ORDER BY depth) FROM anchors a) AS anchors
 FROM chain WHERE depth=0`,[projectId,head,successorId])
 if(!frame?.anchors?.length||frame.anchors.length>5)return null
 for(const row of frame.anchors){
  const g=row.grant
  if(!g?.originJobId||!g.originChild||!await checkArchivedResearchLineage(db,projectId,head,g.originJobId))continue
  const origin=await readOutputLimitedReview(db,projectId,g.originJobId,row.taskId,maxSectionRoleAttempts,g.originChild)
  const anchor=approveInheritedReviewAnchor({row,origin,verifiedLineage:true,digest})
  const plan=anchor&&planPristineAfterApproval({rows:frame.manifest,anchor,priorAttemptTaskIds:frame.attempted})
  if(plan)return {...plan,taskIds:plan.taskIds.slice(0,5)}
 }
 return null
}
