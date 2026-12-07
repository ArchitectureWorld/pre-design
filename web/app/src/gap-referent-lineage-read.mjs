import {bindGapReferentLineage} from './gap-referent-lineage.mjs'

// Read only project-scoped metadata and the selected card and review. No
// network/model call; the dispatcher must separately prove both raw receipts
// and the current dossier/revision at admission and transaction time.
export async function readGapReferentLineage(db,{projectId,headId,taskId,successorId=null,deadline=false,verifyPrior=false}){
 if(verifyPrior&&(!successorId||deadline))return null
 const {rows}=await db.query(`
 WITH RECURSIVE chain AS (
   SELECT r.*,ARRAY[r.job_id] visited,0 depth
   FROM pd_section_agent_runs r
   WHERE r.project_id=$1 AND r.job_id=$2
     AND (NOT $5::boolean OR EXISTS (
       SELECT 1 FROM pd_section_agent_runs child WHERE child.job_id=$4 AND child.project_id=r.project_id
        AND child.resume_from=r.job_id AND r.continuation_id=child.job_id AND child.sequence_id>r.sequence_id))
     AND r.job_id=(SELECT x.job_id FROM pd_section_agent_runs x WHERE x.project_id=$1
       AND x.job_id IS DISTINCT FROM $4::uuid AND (NOT $5::boolean OR x.sequence_id<(
        SELECT child.sequence_id FROM pd_section_agent_runs child WHERE child.project_id=$1 AND child.job_id=$4))
       ORDER BY x.sequence_id DESC LIMIT 1)
   UNION ALL
   SELECT p.*,c.visited||p.job_id,c.depth+1
   FROM chain c JOIN pd_section_agent_runs p ON p.job_id=c.resume_from
      AND p.project_id=c.project_id AND p.continuation_id=c.job_id
   WHERE c.depth<31 AND NOT p.job_id=ANY(c.visited)
 )
 SELECT r.job_id AS id,r.project_id AS "projectId",r.owner_id AS "ownerId",
   r.outline_version AS "outlineVersion",r.plan_hash AS "planHash",
   r.input_hash AS "inputHash",r.resume_from AS "parentId",r.continuation_id AS "continuationId",
   r.sequence_id::text AS sequence,r.status AS "runStatus",j.kind,j.status AS "jobStatus",
   j.payload->>'outlineInputHash' AS "outlineInputHash",j.payload->>'inputFingerprint' AS "inputFingerprint",
   j.payload->>'sectionContractHash' AS "contractHash",j.payload#>>'{sectionRecovery,jobId}' AS "payloadParentId",
   j.payload#>>'{sectionRecovery,contractHash}' AS "parentContractHash",
   j.payload->>'projectSourceOnly'='true' AS "sourceOnly",
   j.payload->>'sectionResearchOnly'='true' AS "researchOnly",
   COALESCE(j.payload->>'policyResearch','true')<>'false' AS "policyResearch",
   (COALESCE(j.payload->>'publicResearch','false')<>'false' OR
    COALESCE(j.payload->>'automaticPublicResearch','false')<>'false' OR
    COALESCE(j.payload->>'scopedResearch','false')<>'false' OR
    COALESCE(j.payload->'publicEvidence','[]'::jsonb)<>'[]'::jsonb) AS "publicResearch",
   COALESCE(j.payload->>'generatePresentation','false')<>'false' AS "generatePresentation",
   j.policy_snapshot AS "policySnapshot",
   d.payload->>'snapshotHash' AS "dossierHash",
   t.task_id AS "taskId",t.spec AS "taskSpec",t.dependencies,t.state,
   t.block_reason AS "blockReason",t.authorized_review_revision AS "authorizedRevision",
   t.candidate_id AS "candidateId",t.review_id AS "reviewId",t.revision,t.feedback,
   t.research_count AS "researchCount",t.review_count AS "reviewCount",
   (SELECT count(*)::int FROM pd_section_agent_attempts a WHERE a.job_id=r.job_id AND a.task_id=t.task_id) AS "localTaskAttemptCount"
 FROM chain r
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_dossier_tasks d ON d.job_id=r.job_id AND d.project_id=r.project_id
 ORDER BY r.depth`,[projectId,headId,taskId,successorId,verifyPrior])
 const coerced=rows.map(r=>({...r,sequence:BigInt(r.sequence)}))
 return bindGapReferentLineage(coerced,{projectId,headId,taskId,successorId,deadline})
}
