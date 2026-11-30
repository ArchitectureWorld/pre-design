import {isDeepStrictEqual} from 'node:util'
import {scopedAnswerSource} from './section-scope-recheck.mjs'
import {unusedGroundingPairs} from './section-final-grounding-source.mjs'
import {listSectionRecoveryTargets} from './section-research-lineage.mjs'
import {digest} from './dossier/contract.mjs'
import {sectionReviewRevisionScope} from './section-agents.mjs'

export async function stoppedResearchSource(db,projectId,jobId,attemptId){
 const {rows:[v]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision,t.task_id AS "taskId",a.id AS "attemptId"
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
 JOIN pd_section_agent_attempts a ON a.job_id=t.job_id AND a.task_id=t.task_id AND a.revision=t.revision
 WHERE j.id=$1 AND j.project_id=$2 AND a.id=$3 AND j.kind='workflow' AND j.status='cancelled' AND r.status='cancelled' AND r.continuation_id IS NULL
 AND a.state='interrupted' AND a.role='research' AND a.finished_at IS NOT NULL AND a.result IS NULL AND t.candidate_id IS NULL
 AND t.state='blocked' AND t.block_reason='uncertain' AND t.authorized_review_revision IS NULL
 AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts later WHERE later.job_id=t.job_id AND later.task_id=t.task_id AND later.started_at>a.started_at)`,[jobId,projectId,attemptId])
 return v??null
}

export function truncatedReviewText(raw){
 if(typeof raw!=='string'||!raw.trimStart().startsWith('{'))return false
 try{JSON.parse(raw);return false}catch(e){return /Unterminated string|Unexpected end of JSON|at end of JSON/iu.test(e.message)}
}

export async function incompleteReviewSource(db,projectId,jobId){
 const {rows:[row]}=await db.query(`SELECT t.task_id AS "taskId",t.candidate_id AS "candidateId",t.revision,a.id AS "attemptId",a.job_id AS "paidJob",
 a.receipt,a.failure,j.policy_snapshot FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=j.id JOIN pd_section_agent_attempts a ON a.id=t.review_replay_attempt_id AND a.job_id=r.resume_from
 JOIN pd_section_agent_tasks origin ON origin.job_id=a.job_id AND origin.task_id=t.task_id AND origin.candidate_id=t.candidate_id AND origin.revision=t.revision
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status IN ('partial','failed')
 AND t.state='blocked' AND t.block_reason='review_replay_failed' AND t.review_count<3 AND t.review_id IS NULL
 AND a.role='review' AND a.state='failed' AND a.result IS NULL AND a.revision=t.revision AND a.task_id=t.task_id
 AND a.receipt->>'outcome'='completed' AND a.receipt->>'scope'='section-agent' AND a.receipt->>'attemptId'=a.id::text
 AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'uncertain'='false' AND a.failure->>'responseHash' ~ '^[a-f0-9]{64}$'
 AND EXISTS(SELECT 1 FROM pd_section_agent_attempts tech WHERE tech.job_id=j.id AND tech.task_id=t.task_id AND tech.role='review' AND tech.revision=t.revision
  AND tech.state='failed' AND tech.receipt IS NULL AND tech.failure->>'uncertain'='false' AND tech.failure->>'message'='逐节模型须返回完整 JSON。')`,[projectId,jobId])
 return row
}

export async function verifiedIncompleteReview(workers,project,source){
 const saved=await workers.replaySectionAttempt(project,{attemptId:source.attemptId,role:'review',sessionId:source.receipt.sessionId,
  policyRevision:source.policy_snapshot.revision,policySnapshot:source.policy_snapshot,expectedExecution:source.receipt})
 if(saved.proof.responseHash!==source.failure.responseHash||saved.proof.promptHash!==source.failure.promptHash||
   saved.proof.projectId!==project.id||!truncatedReviewText(saved.response))return null
 return {taskId:source.taskId,candidateId:source.candidateId,attemptId:source.attemptId,paidJob:source.paidJob,proof:saved.proof}
}

// The same checkpoint-state rules choose the work the transaction can actually claim.
// Each source transcript and frozen job are checked again before any paid dispatch.
export async function sectionRecoverySource(db,projectId,jobId){
 const {rows}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('failed','partial')
     AND r.status IN ('partial','blocked') AND r.continuation_id IS NULL`,[projectId,jobId])
 if(!rows.length){
  const {rows:[report]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('failed','partial') AND r.status='completed'
   AND j.payload->>'sectionAgents'='true' AND j.payload->>'generatePresentation'='true'
   AND EXISTS(SELECT 1 FROM pd_section_agent_tasks t WHERE t.job_id=r.job_id)
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks t LEFT JOIN pd_section_agent_attempts v ON v.id=t.review_id
       WHERE t.job_id=r.job_id AND (t.state<>'approved' OR v.result->>'decision' IS DISTINCT FROM 'pass'))`,[projectId,jobId])
  if(!report)return null
  const archive=report.payload.sectionRecovery?.reportArchiveJobId??report.id
  return {...report,reportArchiveJobId:archive,reportEditingSources:[...new Set([...(report.payload.sectionRecovery?.reportEditingSources??[]),report.id])]}
 }
 if(rows[0].payload.sectionRecovery?.recheckTask){
  const {rowCount}=await db.query(`SELECT 1 FROM pd_section_agent_tasks t
    WHERE t.job_id=$1 AND t.task_id=$2 AND t.state='pending' AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts WHERE job_id=$1)`,
    [jobId,rows[0].payload.sectionRecovery.recheckTask])
  if(rowCount===1)return rows[0]
 }
 const scoped=await scopedAnswerSource(db,projectId,jobId)
 if(scoped)return {...rows[0],scopedAnswer:{taskId:scoped.taskId,jobId:scoped.jobId,attemptId:scoped.attemptId,revision:scoped.revision}}
 const incompleteReview=await incompleteReviewSource(db,projectId,jobId)
 if(incompleteReview)return {...rows[0],incompleteReview}
 const targets=await listSectionRecoveryTargets(db,projectId,jobId)
 return targets.length||(await unusedGroundingPairs(db,projectId,jobId)).length||(await authorizedReviewReplaySources(db,projectId,jobId)).length||(await unstartedReviewRevisions(db,projectId,jobId)).length?rows[0]:null
}

// A parser failure before dispatch leaves the signed reviewer instruction unused.
export async function unstartedReviewRevisions(db,projectId,jobId){
 const {rows}=await db.query(`SELECT t.task_id AS "taskId",t.authorized_review_revision AS grant,
   a.result AS candidate,v.result AS review,r.resume_from AS "reviewJob"
 FROM pd_section_agent_runs r JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
 JOIN pd_section_agent_tasks orig ON orig.job_id=r.resume_from AND orig.task_id=t.task_id AND orig.candidate_id=t.candidate_id AND orig.review_id=t.review_id
  AND orig.revision+1=t.revision AND orig.block_reason='retry_limit'
 JOIN pd_section_agent_attempts a ON a.id=orig.candidate_id AND a.state='saved' AND a.role='research'
 JOIN pd_section_agent_attempts v ON v.id=orig.review_id AND v.job_id=orig.job_id AND v.state='saved' AND v.role='review' AND v.result->>'modelDecision'='revise'
 WHERE r.project_id=$1 AND r.job_id=$2 AND t.state='blocked' AND t.block_reason='research_failed'
  AND t.authorized_review_revision->>'consistency'='true' AND t.authorized_review_revision->>'reviewAttemptId'=v.id::text
  AND t.authorized_review_revision->>'sourceCandidateHash'=a.result->>'candidateHash'
  AND t.research_count=(t.authorized_review_revision->>'sourceResearchCount')::int+1
  AND EXISTS(SELECT 1 FROM pd_section_agent_attempts f WHERE f.job_id=t.job_id AND f.task_id=t.task_id
   AND f.revision=t.revision AND f.role='research' AND f.state='failed' AND f.receipt IS NULL AND f.result IS NULL
   AND f.failure->>'code'='SECTION_REVIEW_REVISION_SOURCE' AND f.failure->>'uncertain'='false')
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts f WHERE f.job_id=t.job_id AND f.task_id=t.task_id AND f.receipt IS NOT NULL)`,[projectId,jobId])
 return rows.map(v=>({taskId:v.taskId,reviewJob:v.reviewJob,grant:{...v.grant,...sectionReviewRevisionScope(v.candidate,v.review,true)}}))
}

// A completed paid amendment that failed only on parsing can be verified without buying another turn.
export async function authorizedReviewReplaySources(db,projectId,jobId){
 const {rows}=await db.query(`
   WITH target AS (
    SELECT r.job_id,r.resume_from,t.task_id,t.revision,t.research_count,t.authorized_revision_replay_attempt_id,
     CASE WHEN t.authorized_revision_replay_attempt_id IS NULL THEN r.job_id ELSE r.resume_from END AS paid_job
    FROM pd_section_agent_runs r JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
    WHERE r.project_id=$1 AND r.job_id=$2 AND t.state='blocked' AND t.block_reason='research_failed'
   ) SELECT t.task_id AS "taskId",a.id AS "attemptId",a.job_id AS "sourceJobId",source.authorized_review_revision AS grant
   FROM target t JOIN pd_section_agent_tasks source ON source.job_id=t.paid_job AND source.task_id=t.task_id
    AND source.revision=t.revision AND source.research_count=t.research_count
   JOIN pd_section_agent_runs r ON r.job_id=source.job_id AND r.project_id=$1
   JOIN LATERAL(SELECT a.* FROM pd_section_agent_attempts a
     WHERE a.job_id=source.job_id AND a.task_id=source.task_id AND a.revision=source.revision AND a.role='research'
     ORDER BY a.started_at DESC,a.id DESC LIMIT 1) a ON true
   WHERE (source.authorized_review_revision->>'allowOriginalRead'='true' OR source.authorized_review_revision->>'consistency'='true')
    AND t.research_count=(source.authorized_review_revision->>'sourceResearchCount')::integer+1
    AND (t.authorized_revision_replay_attempt_id IS NULL OR
     (t.authorized_revision_replay_attempt_id=a.id AND EXISTS(
      SELECT 1 FROM pd_section_agent_attempts technical WHERE technical.job_id=t.job_id AND technical.task_id=t.task_id
       AND technical.revision=t.revision AND technical.role='research' AND technical.state='failed' AND technical.failure->>'uncertain'='false'
       AND (technical.receipt IS NULL AND technical.failure->>'code'='SECTION_REPAIR_SOURCE' OR
         technical.receipt->>'scope'='authorized-review-replay' AND technical.failure->>'code'='SECTION_INVALID'
         AND technical.receipt->>'sourceAttemptId'=a.id::text AND technical.receipt->>'sourceJobId'=a.job_id::text
         AND technical.receipt#>>'{proof,projectId}'=r.project_id::text
         AND technical.receipt#>>'{proof,promptHash}'=a.receipt#>>'{authorizedReviewRevision,promptHash}'
         AND technical.receipt#>>'{proof,responseHash}'=a.receipt#>>'{authorizedReviewRevision,responseHash}'))
      AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts technical WHERE technical.job_id=t.job_id AND technical.task_id=t.task_id
        AND technical.receipt IS NOT NULL AND technical.receipt->>'scope' IS DISTINCT FROM 'authorized-review-replay')))
    AND a.state='failed' AND (a.failure->>'code'='SECTION_INVALID' OR a.failure->>'code'='WORKFLOW_RESEARCH_INVALID'
      AND a.failure->>'message'='事实结论缺少内容依据' AND source.authorized_review_revision->>'allowAppendGaps'='true') AND a.failure->>'uncertain'='false'
    AND a.receipt->>'scope'='section-agent' AND a.receipt->>'outcome'='completed' AND a.receipt->>'attemptId'=a.id::text
    AND a.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=source.authorized_review_revision->>'reviewAttemptId'
    AND a.receipt#>>'{authorizedReviewRevision,sourceCandidateHash}'=source.authorized_review_revision->>'sourceCandidateHash'
    AND a.receipt#>>'{authorizedReviewRevision,promptHash}' ~ '^[a-f0-9]{64}$'
    AND a.receipt#>>'{authorizedReviewRevision,responseHash}' ~ '^[a-f0-9]{64}$'`,[projectId,jobId])
 return rows
}

// A completed but invalid scoped amendment may receive one new dispatch tied to the same signed review.
async function rejectedAmendment(db,projectId,jobId,taskId){
 const {rows:[r]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision,t.task_id,t.revision AS source_revision,t.research_count,
    t.authorized_review_revision AS grant,a.result AS candidate,v.result AS review,f.id AS failed_id,f.failure
 FROM jobs j JOIN pd_section_agent_runs run ON run.job_id=j.id AND run.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.state='saved'
 JOIN pd_section_agent_attempts f ON f.job_id=t.job_id AND f.task_id=t.task_id AND f.revision=t.revision AND f.role='research' AND f.state='failed'
 WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial' AND run.continuation_id IS NULL
  AND t.block_reason='research_failed' AND t.state='blocked' AND t.authorized_review_revision->>'consistency'='true'
  AND NOT (t.authorized_review_revision?'priorFailure') AND v.result->>'modelDecision'='revise' AND v.result->>'decision'='revise'
  AND f.receipt->>'outcome'='completed' AND f.receipt->>'scope'='section-agent' AND f.receipt->>'attemptId'=f.id::text
  AND f.receipt#>>'{authorizedReviewRevision,sourceCandidateHash}'=a.result->>'candidateHash' AND f.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=v.id::text
  AND t.authorized_review_revision->>'sourceCandidateId'=a.id::text AND t.authorized_review_revision->>'reviewAttemptId'=v.id::text
  AND f.failure->>'uncertain'='false' AND f.failure->>'code' IN ('WORKFLOW_RESEARCH_INVALID','DOSSIER_QUOTE','DOSSIER_SOURCE','SECTION_INVALID')
  ORDER BY f.started_at DESC LIMIT 1`,[projectId,jobId,taskId])
 if(!r)return null
 const {candidateHash,...body}=r.candidate
 if(digest(body)!==candidateHash)return null
 const {authorizedBy,...prior}=r.grant
 return {id:r.id,payload:r.payload,revision:r.revision,authorizedReviewRevision:{...prior,...sectionReviewRevisionScope(r.candidate,r.review,true),
  sourceRevision:r.source_revision,sourceResearchCount:r.research_count,priorFailure:{attemptId:r.failed_id,reason:r.failure.message}}}
}
// This source is deliberately absent from ordinary recovery targets and from automatic suggestions.
export async function authorizedSectionReviewRevisionSource(db,projectId,jobId,taskId,consistency=false){
 const {rows:[row]}=await db.query(`WITH RECURSIVE lineage AS (
   SELECT job_id,resume_from,owner_id,outline_version,policy_revision,plan_hash FROM pd_section_agent_runs WHERE job_id=$2 AND project_id=$1
   UNION SELECT r.job_id,r.resume_from,r.owner_id,r.outline_version,r.policy_revision,r.plan_hash FROM pd_section_agent_runs r JOIN lineage n
    ON r.job_id=n.resume_from WHERE r.project_id=$1 AND r.owner_id=n.owner_id AND r.outline_version=n.outline_version AND r.policy_revision=n.policy_revision AND r.plan_hash=n.plan_hash
  ) SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision,t.task_id AS "taskId",t.revision AS "sourceRevision",t.candidate_id AS "sourceCandidateId",
   t.review_id AS "reviewAttemptId",a.result AS candidate,v.result AS review,t.research_count AS "sourceResearchCount"
  FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
  JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id IN (SELECT job_id FROM lineage) AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='saved'
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=r.job_id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
  JOIN pd_section_agent_attempts n ON n.id::text=CASE WHEN v.receipt->>'scope'='section-review-replay'
    THEN v.receipt->>'sourceAttemptId' ELSE v.id::text END
   AND n.job_id IN (SELECT job_id FROM lineage) AND n.task_id=t.task_id AND n.revision=t.revision AND n.role='review'
  WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('failed','partial') AND r.status IN ('blocked','partial') AND r.continuation_id IS NULL
   AND t.task_id=$3 AND t.state='blocked' AND t.block_reason='retry_limit' AND ((t.research_count=3 AND t.review_count BETWEEN 1 AND 2 AND v.receipt->>'scope'='section-agent')
     OR ($4::boolean AND t.research_count>=3 AND v.receipt->>'scope'='section-agent')
     OR (t.research_count=5 AND t.review_count=3 AND v.receipt->>'scope'='section-agent'
       AND a.receipt->>'scope'='authorized-review-replay'
       AND a.receipt#>>'{authorizedReviewRevision,allowOriginalRead}'='true')
     OR ((t.research_count=4 AND t.review_count=2 OR $4::boolean AND t.research_count>=3) AND v.receipt->>'scope'='section-review-replay'
       AND v.receipt->>'sourceJobId'=n.job_id::text AND v.receipt->>'candidateHash'=a.result->>'candidateHash'
       AND v.receipt#>>'{proof,responseHash}'=n.failure->>'responseHash'
       AND v.receipt#>>'{proof,promptHash}'=n.failure->>'promptHash'
       AND v.receipt#>>'{proof,attemptId}'=n.id::text AND v.receipt#>>'{proof,projectId}'=j.project_id::text))
   AND a.result#>>'{finding,taskId}'=t.task_id AND v.result->>'decision'='revise' AND v.result->>'modelDecision'='revise'
   AND v.result->'modelIssues'=v.result->'issues' AND to_jsonb(t.feedback)=v.result->'issues'
   AND n.receipt->>'scope'='section-agent' AND n.receipt->>'role'='review' AND n.receipt->>'outcome'='completed' AND n.receipt->>'attemptId'=n.id::text
   AND n.receipt->>'sessionId'='section-review-'||n.id::text AND n.receipt->>'requestedPolicyRevision'=r.policy_revision::text
   AND n.receipt#>'{parent,requests,0}' IS NOT NULL AND n.receipt#>'{calls,0}' IS NOT NULL
   AND nullif(n.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND nullif(n.receipt#>>'{actualRoute,model}','') IS NOT NULL`,[projectId,jobId,taskId,consistency])
 if(!row)return consistency?rejectedAmendment(db,projectId,jobId,taskId):null
 const {candidateHash,...card}=row.candidate
 if(digest(card)!==candidateHash)return null
 let scope
 try{scope=sectionReviewRevisionScope(row.candidate,row.review,consistency)}catch{return null}
 if(!consistency&&row.sourceResearchCount===4&&!scope.sourceMaterialIds?.length)return null
 return {id:row.id,payload:row.payload,revision:row.revision,authorizedReviewRevision:{taskId:row.taskId,reviewAttemptId:row.reviewAttemptId,
  sourceCandidateId:row.sourceCandidateId,sourceCandidateHash:candidateHash,sourceRevision:row.sourceRevision,...scope,
  ...(consistency?{consistency:true,sourceResearchCount:row.sourceResearchCount}:row.sourceResearchCount>=4?{sourceResearchCount:row.sourceResearchCount,...(row.sourceResearchCount===4?{allowOriginalRead:true}:{})}:{})}}
}

// A plain resubmission carrying a new request ID may only claim the latest workflow's
// frozen job. The transaction still checks that this job's original instruction is the pending input.
export async function matchingSectionInstructionRetry(db,projectId,body,policy){
 if(!body.sectionAgents||!body.researchMatrix||!body.deepReport||!body.text?.trim()||!body.inputFingerprint||
   !body.generatePresentation&&!body.sectionResearchOnly||body.blockId||body.itemId||body.sitePlan||body.resumeLayoutJobId||
   body.resumeSectionRunJobId||body.recoverSectionRunJobId||body.resumeReportJobId)return null
 const {rows:[latest]}=await db.query(`SELECT id,status,payload,policy_snapshot FROM jobs WHERE project_id=$1 AND kind='workflow'
   ORDER BY created_at DESC,id DESC LIMIT 1`,[projectId])
 if(!latest||!['failed','partial'].includes(latest.status)||!isDeepStrictEqual(latest.policy_snapshot,JSON.parse(JSON.stringify(policy))))return null
 const prior=latest.payload
 const flags=['sectionAgents','researchMatrix','deepReport','generatePresentation','sectionResearchOnly','publicResearch','policyResearch',
  'automaticPublicResearch','automaticPublicResearchRequested','policyRequested','allowAssumptions','sectionPages']
 const frozen=['text','baseRevision','outlineVersion','outlineInputHash','inputFingerprint','researchPlan','publicEvidence','planningSource',
  'baseDraftId','formatVersion','reportSkillHash','skillIds']
 const clean=body=>JSON.parse(JSON.stringify(frozen.map(key=>body[key]??null)))
 if(flags.some(key=>!!body[key]!==!!prior?.[key])||!isDeepStrictEqual(clean(body),clean(prior)))return null
 return sectionRecoverySource(db,projectId,latest.id)
}
