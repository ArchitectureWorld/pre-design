const hash=/^[0-9a-f]{64}$/u
const error=()=>Object.assign(new Error('技术补审只能承接同一个已归档候选，且只能领取一次。'),{code:'RESUME_MISMATCH'})
// Called inside the ordinary section-store transaction. The ordinary store
// remains responsible for constructing the run and incrementing its attempt count.
async function pinned({c,jobId,projectId,ownerId,grant}){
 if(!grant||grant.authorizedBy!==ownerId||jobId===grant.headJobId||grant.reviewCount!==2||
    !hash.test(grant.candidateHash??'')||!hash.test(grant.inputHash??'')||!hash.test(grant.planHash??'')||
    !Number.isSafeInteger(grant.revision)||!Number.isSafeInteger(grant.researchCount))throw error()
 const {rowCount}=await c.query(`
 SELECT 1 FROM pd_section_agent_runs head
 JOIN pd_section_agent_runs child ON child.job_id=$2 AND child.project_id=head.project_id
   AND child.owner_id=head.owner_id AND child.outline_version=head.outline_version
   AND child.policy_revision=head.policy_revision AND child.plan_hash=head.plan_hash
   AND child.resume_from=head.job_id AND child.status='running' AND child.continuation_id IS NULL
 JOIN pd_section_agent_tasks t ON t.job_id=head.job_id AND t.task_id=$9
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.revision=t.revision
   AND a.state='saved' AND a.role='research' AND a.result->>'candidateHash'=$15
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.revision=t.revision
   AND v.job_id=$10 AND v.state='saved' AND v.role='review' AND v.result->>'decision'='revise'
 WHERE head.job_id=$1 AND head.project_id=$3 AND head.owner_id=$4 AND head.status='partial'
   AND head.continuation_id=child.job_id AND head.input_hash=$5 AND head.plan_hash=$6
   AND head.policy_revision=$7 AND head.outline_version=$8
   AND t.state='blocked' AND t.block_reason='review' AND t.revision=$11 AND t.research_count=$12 AND t.review_count=2
   AND t.candidate_id=$13 AND t.review_id=$14 AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL
 FOR UPDATE OF head, child, t`,
 [grant.headJobId,jobId,projectId,ownerId,grant.inputHash,grant.planHash,grant.policyRevision,grant.outlineVersion,
  grant.taskId,grant.sourceJobId,grant.revision,grant.researchCount,grant.candidateId,grant.oldReviewId,grant.candidateHash])
 if(rowCount!==1)throw error()
}
export async function openFrozenReviewCheckpoint(opts){
 await pinned(opts)
 const {c,jobId,grant}=opts
 const binds=[grant.headJobId,jobId,grant.taskId]
 await c.query(`
 INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,revision,
  candidate_id,review_id,feedback,feedback_hashes,block_reason,repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,
  final_grounding_replay_attempt_id,authorized_review_revision,authorized_revision_replay_attempt_id,review_replay_attempt_id)
 SELECT $2,task_id,position,spec,dependencies,CASE WHEN task_id=$3 THEN 'awaiting_review' ELSE state END,
  research_count,review_count,revision,candidate_id,review_id,feedback,feedback_hashes,
  CASE WHEN task_id=$3 THEN NULL ELSE block_reason END,repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,
  final_grounding_replay_attempt_id,authorized_review_revision,authorized_revision_replay_attempt_id,review_replay_attempt_id
 FROM pd_section_agent_tasks WHERE job_id=$1`,binds)
 const {rowCount}=await c.query(`WITH old AS (SELECT * FROM pd_section_agent_tasks WHERE job_id=$1),
  new AS (SELECT * FROM pd_section_agent_tasks WHERE job_id=$2)
  SELECT 1 FROM old o FULL JOIN new n USING(task_id)
  WHERE o.task_id IS NULL OR n.task_id IS NULL OR
   (to_jsonb(n)-'job_id'-'created_at'-'updated_at') IS DISTINCT FROM
   ((to_jsonb(o)-'job_id'-'created_at'-'updated_at') ||
     CASE WHEN o.task_id=$3 THEN jsonb_build_object('state','awaiting_review','block_reason',NULL) ELSE '{}'::jsonb END)
  LIMIT 1`,binds)
 if(rowCount)throw error()
}
export async function assertFrozenReviewClaim(opts){
 if(opts.role!=='review'||opts.selectedTaskId!==opts.grant?.taskId)throw error()
 await pinned(opts)
 const {c,jobId,grant:g}=opts
 const {rowCount}=await c.query(`
 SELECT 1 FROM pd_section_agent_tasks t
 JOIN pd_section_agent_tasks p ON p.job_id=$3 AND p.task_id=t.task_id
 WHERE t.job_id=$1 AND t.task_id=$2 AND t.state='awaiting_review' AND t.block_reason IS NULL
  AND (to_jsonb(t)-'job_id'-'created_at'-'updated_at'-'state'-'block_reason') IS NOT DISTINCT FROM
      (to_jsonb(p)-'job_id'-'created_at'-'updated_at'-'state'-'block_reason')
  AND NOT EXISTS(
    SELECT 1 FROM unnest(t.dependencies) AS id
    LEFT JOIN pd_section_agent_tasks dep ON dep.job_id=t.job_id AND dep.task_id=id
    WHERE dep.state IS DISTINCT FROM 'approved'
  )
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts x WHERE x.job_id=t.job_id)
 FOR UPDATE OF t`,[jobId,g.taskId,g.headJobId])
 if(rowCount!==1)throw error()
}
