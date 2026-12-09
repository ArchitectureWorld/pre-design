import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {readOutputLimitedReview} from './section-output-limit-retry.mjs'
import {bindInheritedOutputReview} from './inherited-output-review-binding.mjs'

// The head did not spend on or modify this exact candidate. A retry is
// scoped to one recorded max-token result, not a second research attempt.
export async function readInheritedOutputReview(db,projectId,head,taskId,maxAttempts,continuation=null){
 const {rows}=await db.query(`WITH RECURSIVE chain AS (
   SELECT r.job_id,r.resume_from,r.continuation_id,0 AS depth,ARRAY[r.job_id] seen
   FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   WHERE r.job_id=$2 AND r.project_id=$1 AND r.continuation_id IS NOT DISTINCT FROM $5::uuid
    AND r.status='partial' AND j.status='partial' AND j.kind='workflow'
    AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true'
    AND j.payload->>'researchEditorialScope'='true' AND j.payload->>'policyResearch'='false'
    AND NOT (j.payload ?| array['generatePresentation','publicResearch','automaticPublicResearch','publicEvidence','publishedReview'])
    AND r.job_id=(SELECT h.job_id FROM pd_section_agent_runs h JOIN jobs u ON u.id=h.job_id AND u.project_id=h.project_id
     WHERE h.project_id=r.project_id AND h.job_id IS DISTINCT FROM $5::uuid ORDER BY u.created_at DESC,u.id DESC LIMIT 1)
   UNION ALL
   SELECT r.job_id,r.resume_from,r.continuation_id,h.depth+1,h.seen||r.job_id FROM chain h JOIN pd_section_agent_runs r
     ON r.job_id=h.resume_from AND r.continuation_id=h.job_id
   WHERE r.project_id=$1 AND h.depth<31 AND NOT r.job_id=ANY(h.seen)
  ) SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS revision,
   src.job_id AS "originJobId",src.continuation_id AS "originChild",to_jsonb(t)-'job_id' AS "headTask",to_jsonb(o)-'job_id' AS "originTask"
  FROM chain cur JOIN jobs j ON j.id=cur.job_id AND j.project_id=$1 JOIN pd_section_agent_runs r ON r.job_id=cur.job_id
  JOIN pd_section_agent_tasks t ON t.job_id=cur.job_id AND t.task_id=$3
  JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.role='research' AND a.state='saved' AND a.revision=t.revision
  JOIN chain src ON src.job_id=a.job_id AND src.depth>0
  JOIN pd_section_agent_tasks o ON o.job_id=src.job_id AND o.task_id=t.task_id AND o.candidate_id=t.candidate_id
  WHERE cur.depth=0 AND t.state='blocked' AND t.block_reason='review_failed' AND t.review_id IS NULL
   AND t.review_count>0 AND t.review_count<$4
   AND NOT EXISTS(SELECT 1 FROM chain descendants JOIN pd_section_agent_attempts spent ON spent.job_id=descendants.job_id
    WHERE descendants.depth<src.depth AND spent.task_id=t.task_id)
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks active WHERE active.job_id=cur.job_id AND active.state NOT IN ('approved','blocked'))
   AND EXISTS(SELECT 1 FROM pd_section_agent_attempts failed WHERE failed.job_id=src.job_id AND failed.task_id=t.task_id
    AND failed.revision=t.revision AND failed.role='review' AND failed.state='failed'
    AND failed.failure->>'uncertain'='false' AND failed.failure->>'code'='SECTION_MODEL_OUTPUT_LIMIT' AND failed.receipt->>'turnOutcome'='max-tokens')
 `,[projectId,head,taskId,maxAttempts,continuation])
 if(rows.length!==1)return null
 const row=rows[0]
 if(!await checkArchivedResearchLineage(db,projectId,head,row.originJobId,continuation))return null
 const original=await readOutputLimitedReview(db,projectId,row.originJobId,taskId,maxAttempts,row.originChild)
 return bindInheritedOutputReview(row,original)
}
