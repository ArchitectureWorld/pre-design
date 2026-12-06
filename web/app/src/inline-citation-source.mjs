import {isDeepStrictEqual} from 'node:util'
import {prepareCitationAmendment} from './inline-citation-authority.mjs'
import {digest} from './dossier/contract.mjs'
import {recoverSourceOnlyReviewArchive} from './exact-review-envelope.mjs'
import {sectionReview,sectionReviewEvidence,sectionReviewEcho} from './section-agents.mjs'

export const inlineCitationSourceSql=`
WITH RECURSIVE lineage AS (
 SELECT job_id,resume_from,owner_id,outline_version,policy_revision,plan_hash
 FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
 UNION
 SELECT r.job_id,r.resume_from,r.owner_id,r.outline_version,r.policy_revision,r.plan_hash
 FROM pd_section_agent_runs r JOIN lineage n ON n.resume_from=r.job_id
 WHERE r.project_id=$1 AND r.owner_id=n.owner_id AND r.outline_version=n.outline_version
  AND r.policy_revision=n.policy_revision AND r.plan_hash=n.plan_hash
)
SELECT j.project_id AS "projectId",j.id,j.payload,r.policy_revision AS "policyRevision",j.policy_snapshot AS "policySnapshot",
 n.job_id AS "oldJobId",n.id AS "oldReviewId",source.payload AS "sourcePayload",source.policy_snapshot AS "sourcePolicy",
 t.task_id AS "taskId",t.spec,t.dependencies,t.feedback,original.feedback AS "oldFeedback",t.revision AS "sourceRevision",
 t.research_count AS "sourceResearchCount",t.review_count AS "sourceReviewCount",
 v.id AS "reviewAttemptId",a.id AS "sourceCandidateId",a.result AS candidate,v.result AS review,v.receipt AS replay,n.receipt AS "reviewSource",n.failure
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=j.id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
 JOIN pd_section_agent_attempts n ON n.id::text=v.receipt->>'sourceAttemptId' AND n.task_id=t.task_id AND n.revision=t.revision
  AND n.role='review' AND n.state='failed' AND n.finished_at IS NOT NULL
 JOIN lineage l ON l.job_id=n.job_id
 JOIN jobs source ON source.id=n.job_id AND source.project_id=j.project_id AND source.kind='workflow' AND source.status IN ('partial','failed')
 JOIN pd_section_agent_tasks original ON original.job_id=n.job_id AND original.task_id=t.task_id AND original.revision=t.revision
  AND original.candidate_id=t.candidate_id AND original.spec=t.spec AND original.dependencies=t.dependencies
  AND original.research_count=t.research_count AND original.review_count=t.review_count
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=n.job_id AND a.task_id=t.task_id AND a.revision=t.revision
  AND a.role='research' AND a.state='saved' AND a.finished_at<=n.started_at
 WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
  AND (r.continuation_id IS NULL OR r.continuation_id=$4::uuid)
  AND t.task_id=$3 AND t.state='blocked' AND t.block_reason='review' AND t.authorized_review_revision IS NULL
  AND a.receipt->>'scope'='section-agent' AND a.receipt->>'outcome'='completed'
  AND a.receipt->>'role'='research' AND a.receipt->>'attemptId'=a.id::text
  AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text
  AND v.receipt#>>'{archiveNormalization,kind}'='identical-revise-decision-v1'
  AND v.receipt->>'sourceJobId'=source.id::text
  AND v.result->>'decision'='revise' AND v.result->>'modelDecision'='revise'
  AND (SELECT count(*) FROM pd_section_agent_attempts only_attempt WHERE only_attempt.job_id=j.id AND only_attempt.task_id=t.task_id)=1`

export async function frozenCitationAmendment(db,projectId,jobId,taskId,continuationId=null){
 const found=await db.query(inlineCitationSourceSql,[projectId,jobId,taskId,continuationId])
 if(found.rows.length!==1)return
 const [row]=found.rows
 if(!isDeepStrictEqual(row.policySnapshot,row.sourcePolicy)||row.policySnapshot?.revision!==row.policyRevision)return
 const {rows:deps}=await db.query(`SELECT t.task_id AS "taskId",coalesce(r.result->'adoptedCandidate',a.result) AS candidate
   FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
    JOIN pd_section_agent_attempts r ON r.id=t.review_id
   WHERE t.job_id=$1 AND t.task_id=ANY($2::text[]) AND t.state='approved'
   ORDER BY array_position($2::text[],t.task_id)`,[row.oldJobId,row.dependencies])
 if(deps.length!==row.dependencies.length)return
 const evidence=sectionReviewEvidence(row.candidate,deps)
 const prepared=prepareCitationAmendment(row,evidence,{digest,recoverArchive:recoverSourceOnlyReviewArchive,
   validateReview:raw=>sectionReview(raw,row.spec,row.candidate,evidence,sectionReviewEcho(row.candidate,deps,row.oldFeedback))})
 if(!prepared)return
 return {...prepared,id:row.id,payload:row.payload,revision:row.policyRevision,policySnapshot:row.policySnapshot}
}

