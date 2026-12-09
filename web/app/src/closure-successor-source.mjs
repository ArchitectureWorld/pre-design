import {checkArchivedResearchLineage} from './archived-research-lineage.mjs';
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs';
import {planClosureSuccessor} from './successor-frontier.mjs';
export async function readClosureSuccessor(db,projectId,headId,successorId=null){
 const {rows:[x]}=await db.query(`
 WITH RECURSIVE lineage AS (
  SELECT r.*,0 depth,ARRAY[r.job_id] seen FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
  WHERE r.job_id=$2 AND r.project_id=$1 AND r.continuation_id IS NULL AND r.status='partial' AND j.status='partial' AND j.kind='workflow'
    AND j.payload->>'continueUntouchedDependencies'='true' AND j.payload#>>'{sectionRecovery,closureFrontier,kind}'='independently-approved-pristine-frontier-v1'
    AND j.id=(SELECT k.job_id FROM pd_section_agent_runs k JOIN jobs w ON w.id=k.job_id AND w.project_id=k.project_id
     WHERE k.project_id=$1 AND k.job_id IS DISTINCT FROM $3::uuid ORDER BY w.created_at DESC,w.id DESC LIMIT 1)
    AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM jobs nxt WHERE nxt.id=$3 AND nxt.project_id=$1 AND nxt.kind='workflow'
     AND nxt.status='running' AND nxt.payload->>'continueUntouchedDependencies'='true'
     AND nxt.payload->>'recoverSectionRunJobId'=$2::uuid::text AND nxt.payload#>>'{sectionRecovery,jobId}'=$2::uuid::text))
  UNION ALL
  SELECT p.*,c.depth+1,c.seen||p.job_id FROM lineage c JOIN pd_section_agent_runs p ON p.job_id=c.resume_from AND p.continuation_id=c.job_id
  WHERE p.project_id=$1 AND c.depth<31 AND NOT p.job_id=ANY(c.seen)
 ), attempts AS (SELECT a.* FROM pd_section_agent_attempts a JOIN lineage l ON l.job_id=a.job_id),
 pair AS (
  SELECT h.job_id head_id,h.resume_from parent_id,p.continuation_id AS parent_continuation,
   h.owner_id current_owner,p.owner_id parent_owner,h.policy_revision policy,p.policy_revision parent_policy,
   h.outline_version outline_version,p.outline_version parent_outline,h.input_hash input_hash,p.input_hash parent_input,
   h.plan_hash plan_hash,p.plan_hash parent_plan,j.payload current_payload,k.payload parent_payload
  FROM lineage h JOIN lineage p ON p.depth=1 AND p.job_id=h.resume_from JOIN jobs j ON j.id=h.job_id JOIN jobs k ON k.id=p.job_id
  WHERE h.depth=0 AND j.project_id=$1 AND k.project_id=$1 AND j.payload#>>'{sectionRecovery,jobId}'=p.job_id::text
   AND j.payload#>>'{sectionRecovery,contractHash}'=k.payload->>'sectionContractHash'
 ), manifest AS (
  SELECT t.task_id "taskId",t.position,t.dependencies,t.state,t.block_reason AS reason,t.revision,t.research_count AS "researchCount",
   t.review_count AS "reviewCount",t.candidate_id AS "candidateId",t.review_id AS "reviewId",t.feedback,
   (cardinality(t.feedback_hashes)<>0 OR t.repair_attempt_id IS NOT NULL OR t.repair_reply_attempt_id IS NOT NULL OR t.scope_review_attempt_id IS NOT NULL
    OR t.final_grounding_replay_attempt_id IS NOT NULL OR t.authorized_review_revision IS NOT NULL OR t.authorized_revision_replay_attempt_id IS NOT NULL
    OR t.review_replay_attempt_id IS NOT NULL) AS "hasRepairMarker",
   ca.result->>'candidateHash' AS "candidateHash",
   coalesce(ca.role='research' AND ca.state='saved' AND ca.task_id=t.task_id AND ca.revision=t.revision AND ca.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
    AND va.role='review' AND va.state='saved' AND va.task_id=t.task_id AND va.revision=t.revision AND va.result->>'decision'='pass',false) AS "signedApproval",
   coalesce(ca.job_id=p.head_id AND va.job_id=p.head_id AND ca.finished_at<=va.started_at AND va.result->>'modelDecision'='pass'
    AND ca.receipt->>'outcome'='completed' AND ca.receipt->>'scope'='section-agent' AND ca.receipt->>'role'='research'
    AND ca.receipt->>'attemptId'=ca.id::text AND ca.receipt->>'requestedPolicyRevision'=p.policy::text
    AND va.receipt->>'outcome'='completed' AND va.receipt->>'scope'='section-agent' AND va.receipt->>'role'='review'
    AND va.receipt->>'attemptId'=va.id::text AND va.receipt->>'requestedPolicyRevision'=p.policy::text
    AND va.receipt->>'turnOutcome'='completed' AND va.receipt#>>'{parent,status}'='recorded'
    AND va.receipt#>'{parent,requests,0}' IS NOT NULL AND va.receipt#>'{calls,0}' IS NOT NULL,false) AS "nativeApprovalInHead"
  FROM pair p JOIN pd_section_agent_tasks t ON t.job_id=p.head_id
   LEFT JOIN attempts ca ON ca.id=t.candidate_id LEFT JOIN attempts va ON va.id=t.review_id
 )
 SELECT p.*,(SELECT job_id FROM lineage WHERE resume_from IS NULL) AS root_id,
  (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.position) FROM manifest m) AS manifest,
  (SELECT jsonb_agg(DISTINCT a.task_id) FROM attempts a) AS attempted
 FROM pair p`,[projectId,headId,successorId]);
 if(!x?.root_id||!await checkArchivedResearchLineage(db,projectId,headId,x.root_id))return null;
 return planClosureSuccessor({
  current:{id:x.head_id,latest:true,status:'partial',resumeFrom:x.parent_id,projectId,actorId:x.current_owner,
   sourceOnly:isOriginalMaterialsLane(x.current_payload),closure:x.current_payload?.sectionRecovery?.closureFrontier,
   outlineVersion:x.outline_version,policyRevision:x.policy,inputHash:x.input_hash,planHash:x.plan_hash},
  parent:{id:x.parent_id,continuationId:x.parent_continuation,projectId,actorId:x.parent_owner,sourceOnly:isOriginalMaterialsLane(x.parent_payload),
   outlineVersion:x.parent_outline,policyRevision:x.parent_policy,inputHash:x.parent_input,planHash:x.parent_plan},
  rows:x.manifest,priorAttemptTaskIds:x.attempted});
}

