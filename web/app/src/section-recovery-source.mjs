import {bindDatedConclusion} from './dated-conclusion-scope.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {allowsMixedFrozenSectionAmendment,bindEmptyReviewAnswer} from './section-source-amendment.mjs'
import {bindReviewedAnswerSentences} from './answer-spans.mjs'
import {readInheritedNativeRevise} from './inherited-native-revise.mjs'
import {readOutputReviewAmendment,bindOutputReviewAmendment,readOutputReviewConsistency} from './section-output-limit-retry.mjs'
import {maxSectionRoleAttempts} from './section-research-lineage.mjs'
import {readyUntouchedDependencies} from './section-dependency-continuation.mjs'
import {readPristineClosurePlan} from './closure-frontier-source.mjs'
import {isDeepStrictEqual} from 'node:util'
import {scopedAnswerSource} from './section-scope-recheck.mjs'
import {unusedGroundingPairs} from './section-final-grounding-source.mjs'
import {listSectionRecoveryTargets} from './section-research-lineage.mjs'
import {digest} from './dossier/contract.mjs'
import {sectionReviewRevisionScope} from './section-agents.mjs'
import {readArchivedIdentityRevision} from './archived-revise-lineage.mjs'
import {readSavedConflictingRevision} from './saved-conflicting-revise-lineage.mjs'
import {ARCHIVED_IDENTITY_REVISION} from './archived-revise-positions.mjs'

// A timed-out first review is not a user-aborted last review. This read-only
// selector requires the exact timeout receipt and a still-frozen first candidate.
export async function deadlineReviewSource(db,projectId,jobId,attemptId){
 const {rows:[row]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",j.policy_snapshot->>'revision' AS revision,
   t.task_id AS "taskId",t.candidate_id AS "candidateId",c.result->>'candidateHash' AS "candidateHash",t.review_count AS "reviewCount",a.id AS "attemptId"
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
   JOIN pd_section_agent_attempts a ON a.job_id=t.job_id AND a.task_id=t.task_id AND a.revision=t.revision
   JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.job_id=j.id AND c.task_id=t.task_id AND c.revision=t.revision AND c.role='research' AND c.state='saved'
   WHERE j.project_id=$1 AND j.id=$2 AND a.id=$3 AND j.kind='workflow'
     AND j.status IN ('partial','failed') AND r.status IN ('partial','blocked') AND r.continuation_id IS NULL AND r.resume_from IS NULL
     AND a.role='review' AND a.state='uncertain' AND a.finished_at IS NOT NULL AND a.result IS NULL
     AND a.failure->>'code'='SECTION_REVIEW_DEADLINE' AND a.failure->>'uncertain'='true'
     AND a.receipt->>'outcome'='uncertain' AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='review'
     AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'sessionId'='section-review-'||a.id::text
     AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text
     AND c.receipt->>'outcome'='completed' AND c.receipt->>'scope'='section-agent' AND c.receipt->>'role'='research'
     AND c.receipt->>'attemptId'=c.id::text AND c.receipt->>'requestedPolicyRevision'=r.policy_revision::text
     AND t.state='blocked' AND t.block_reason='uncertain' AND t.review_count=1 AND t.review_id IS NULL AND t.authorized_review_revision IS NULL
     AND c.result->>'candidateHash' ~ '^[a-f0-9]{64}$' AND c.result#>>'{finding,taskId}'=t.task_id
     AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true'
     AND j.payload->>'policyResearch'='false' AND coalesce(j.payload->>'publicResearch','false')='false'
     AND NOT EXISTS (SELECT 1 FROM pd_section_agent_attempts later WHERE later.job_id=t.job_id AND later.task_id=t.task_id AND later.started_at>a.started_at)
     AND NOT EXISTS (SELECT 1 FROM jobs later WHERE later.project_id=j.project_id AND later.created_at>j.created_at
       AND (later.payload#>>'{sectionRecovery,jobId}' IS DISTINCT FROM j.id::text OR later.status NOT IN ('queued','running'))
       AND NOT COALESCE((
         later.kind='workflow' AND later.status IN ('partial','failed')
         AND later.payload->>'approvedSourceJobId'=j.id::text
         AND later.payload @> '{"projectSourceOnly":true,"allowStageDraft":true,"researchContinuationVersion":1}'::jsonb
         AND COALESCE(later.payload->>'publicResearch','false')='false'
         AND COALESCE(later.payload->>'policyResearch','false')='false'
         AND COALESCE(later.payload->>'sectionResearchOnly','false')='false'
         AND COALESCE(later.payload->>'generatePresentation','false')='false'
         AND COALESCE(later.payload->>'automaticPublicResearch','false')='false'
         AND later.payload->>'inputFingerprint'=j.payload->>'inputFingerprint'
         AND later.payload->>'outlineInputHash'=j.payload->>'outlineInputHash'
         AND later.payload->>'outlineVersion'=j.payload->>'outlineVersion'
         AND later.payload->>'baseRevision'=j.payload->>'baseRevision'
         AND later.policy_snapshot=j.policy_snapshot
         AND EXISTS(SELECT 1 FROM pd_dossier_tasks old_dossier
                    JOIN pd_dossier_tasks stage_dossier ON stage_dossier.project_id=old_dossier.project_id
                     AND stage_dossier.payload->>'snapshotHash'=old_dossier.payload->>'snapshotHash'
                    WHERE old_dossier.project_id=j.project_id AND old_dossier.job_id=j.id
                     AND stage_dossier.job_id=later.id)
       ),false))
   `,[projectId,jobId,attemptId])
 return row??null
}

export async function stoppedReviewSource(db,projectId,jobId,attemptId){
 const {rows:[row]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",j.policy_snapshot->>'revision' AS revision,
   t.task_id AS "taskId",t.candidate_id AS "candidateId",c.result->>'candidateHash' AS "candidateHash",t.review_count AS "reviewCount",a.id AS "attemptId"
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
   JOIN pd_section_agent_attempts a ON a.job_id=t.job_id AND a.task_id=t.task_id AND a.revision=t.revision
   JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.task_id=t.task_id AND c.revision=t.revision AND c.role='research' AND c.state='saved'
   JOIN jobs cj ON cj.id=c.job_id AND cj.project_id=j.project_id
   WHERE j.project_id=$1 AND j.id=$2 AND a.id=$3 AND j.kind='workflow' AND j.status='cancelled' AND r.status='cancelled' AND r.continuation_id IS NULL
     AND a.role='review' AND a.state='interrupted' AND a.finished_at IS NOT NULL AND a.result IS NULL
     AND t.state='blocked' AND t.block_reason='uncertain' AND t.review_count=2 AND t.review_id IS NULL AND t.authorized_review_revision IS NULL
     AND c.result->>'candidateHash' ~ '^[a-f0-9]{64}$' AND c.result#>>'{finding,taskId}'=t.task_id
     AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true'
     AND j.payload->>'policyResearch'='false' AND coalesce(j.payload->>'publicResearch','false')='false'
     AND NOT (j.payload#>'{sectionRecovery,stoppedReview}' IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM pd_section_agent_tasks other WHERE other.job_id=r.job_id AND other.task_id<>t.task_id AND other.state<>'approved')
     AND NOT EXISTS (SELECT 1 FROM pd_section_agent_attempts later WHERE later.job_id=t.job_id AND later.task_id=t.task_id AND later.started_at>a.started_at)
     AND NOT EXISTS (SELECT 1 FROM jobs later WHERE later.project_id=j.project_id AND later.created_at>j.created_at AND later.payload#>>'{sectionRecovery,jobId}' IS DISTINCT FROM j.id::text)`,[projectId,jobId,attemptId])
 return row??null
}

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
 try{JSON.parse(raw);return false}catch(e){
  if(/Unterminated string|Unexpected end of JSON|at end of JSON/iu.test(e.message))return true
  // Newer V8 can report a missing closing object/array delimiter at the
  // end of input as a position-based syntax error, not 'Unexpected end'.
  // Only enable a fresh independent review. Never repair or accept this reply.
  const match=/^Expected ',' or '[}\]]' after (?:property value|array element) in JSON at position (\d+)/u.exec(e.message)
  return !!match&&Number(match[1])===raw.length
 }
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
export async function sectionRecoverySource(db,projectId,jobId,{untouchedOnly=false}={}){
 const {rows}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('failed','partial')
     AND r.status IN ('partial','blocked') AND r.continuation_id IS NULL`,[projectId,jobId])
 if(untouchedOnly){
  if(rows.length!==1)return null
  const closureSuccessor=rows[0].payload?.sectionRecovery?.closureFrontier?.kind==='independently-approved-pristine-frontier-v1'||
   (rows[0].payload?.sectionRecovery?.authorizedReviewRevision?.emptyReviewAnswer===true&&
    rows[0].payload?.consistencyRevision===true&&rows[0].payload?.researchEditorialScope===true)||
   (typeof rows[0].payload?.sectionRecovery?.outputLimitReview?.originJobId==='string'&&
    rows[0].payload?.sectionRecovery?.outputLimitReview?.sourceOnly===true&&rows[0].payload?.researchEditorialScope===true)
  const isClosure=closureSuccessor||rows[0].payload?.sectionRecovery?.authorizedReviewRevision?.projectionKind==='deferred-aside'||!!rows[0].payload?.sectionRecovery?.compactOutputResearch
  const closureFrontier=isClosure?await readPristineClosurePlan(db,projectId,jobId):null
  if(isClosure?!closureFrontier:!(await readyUntouchedDependencies(db,projectId,jobId)).length)return null
  const {rows:[frozen]}=await db.query('SELECT policy_snapshot FROM jobs WHERE project_id=$1 AND id=$2',[projectId,jobId])
  return frozen?.policy_snapshot?.revision===Number(rows[0].revision)?
    {...rows[0],policySnapshot:frozen.policy_snapshot,...(closureFrontier?{closureFrontier}:{}) ,...(closureSuccessor?{closureSuccessor:true}:{})}:null
 }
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
 const archivedLane=(await directAuthorizedReviewReplaySources(db,projectId,jobId)).filter(x=>x.grant.mode===ARCHIVED_IDENTITY_REVISION)
 if(archivedLane.length){
  if(archivedLane.length!==1)return null
  const {rows:[frozen]}=await db.query('SELECT policy_snapshot FROM jobs WHERE project_id=$1 AND id=$2',[projectId,jobId])
  return frozen?.policy_snapshot?.revision===Number(rows[0].revision)?{...rows[0],archiveIdentityReplay:archivedLane[0],policySnapshot:frozen.policy_snapshot}:null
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
async function directAuthorizedReviewReplaySources(db,projectId,jobId){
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
   WHERE (((source.authorized_review_revision->>'allowOriginalRead'='true' OR source.authorized_review_revision->>'consistency'='true')
    AND t.research_count=(source.authorized_review_revision->>'sourceResearchCount')::integer+1)
    OR (source.authorized_review_revision IS NOT NULL AND NOT (source.authorized_review_revision?'sourceResearchCount')
     AND source.authorized_review_revision->>'allowOriginalRead' IS DISTINCT FROM 'true'
     AND source.authorized_review_revision->>'consistency' IS DISTINCT FROM 'true'
     AND t.research_count=4 AND t.authorized_revision_replay_attempt_id IS NULL
     AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'message'='逐节模型须返回完整 JSON。')
    OR (source.authorized_review_revision->>'mode'=$3 AND source.authorized_review_revision->>'sourceResearchCount' IN ('1','2')
     AND t.research_count=(source.authorized_review_revision->>'sourceResearchCount')::integer+1 AND source.review_count=1
     AND t.authorized_revision_replay_attempt_id IS NULL AND source.authorized_review_revision->>'answerLine'='0'
     AND NOT (source.authorized_review_revision ?| ARRAY['consistency','allowOriginalRead','allowAppendGaps','priorFailure','answerLines'])
     AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'message'='本节答案只能修改审核点名的段落。'
     AND a.finished_at IS NOT NULL AND a.result IS NULL AND a.receipt->>'sessionId'='section-research-'||a.id::text
     AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text AND a.receipt#>'{calls,0}' IS NOT NULL
     AND a.receipt#>'{parent,requests,0}' IS NOT NULL
     AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=source.job_id AND other.id<>a.id)))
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
      AND a.failure->>'message' IN ('事实结论缺少内容依据','内部核查项须绑定原备注，不得充作有据结论')
      AND source.authorized_review_revision->>'allowAppendGaps'='true') AND a.failure->>'uncertain'='false'
    AND a.receipt->>'scope'='section-agent' AND a.receipt->>'outcome'='completed' AND a.receipt->>'attemptId'=a.id::text
    AND a.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=source.authorized_review_revision->>'reviewAttemptId'
    AND a.receipt#>>'{authorizedReviewRevision,sourceCandidateHash}'=source.authorized_review_revision->>'sourceCandidateHash'
    AND a.receipt#>>'{authorizedReviewRevision,promptHash}' ~ '^[a-f0-9]{64}$'
    AND a.receipt#>>'{authorizedReviewRevision,responseHash}' ~ '^[a-f0-9]{64}$'`,[projectId,jobId,ARCHIVED_IDENTITY_REVISION])
 return rows
}

// An unrelated section can advance the same workflow after a paid formatting
// failure. Reuse exactly the admitted native amendment, without another turn.
export async function authorizedReviewReplaySources(db,projectId,jobId){
 const direct=await directAuthorizedReviewReplaySources(db,projectId,jobId)
 const {rows:links}=await db.query(`WITH RECURSIVE ancestry AS (
  SELECT job_id,resume_from,project_id,owner_id,outline_version,policy_revision,plan_hash,0 depth,ARRAY[job_id] visited
  FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
  UNION ALL SELECT r.job_id,r.resume_from,r.project_id,r.owner_id,r.outline_version,r.policy_revision,r.plan_hash,x.depth+1,x.visited||r.job_id
  FROM ancestry x JOIN pd_section_agent_runs r ON r.job_id=x.resume_from AND r.project_id=x.project_id
   AND r.owner_id=x.owner_id AND r.outline_version=x.outline_version AND r.policy_revision=x.policy_revision AND r.plan_hash=x.plan_hash
  WHERE x.depth<64 AND NOT r.job_id=ANY(x.visited)
 ),"inheritedEditorialReplay" AS (
  SELECT t.task_id AS "taskId",f.id AS "attemptId",paid.job_id AS "sourceJobId",t.authorized_review_revision AS grant
  FROM ancestry head JOIN pd_section_agent_tasks t ON t.job_id=head.job_id
  JOIN ancestry paid ON paid.depth>0 JOIN pd_section_agent_tasks s ON s.job_id=paid.job_id AND s.task_id=t.task_id
   AND s.state=t.state AND s.block_reason=t.block_reason AND s.revision=t.revision AND s.spec=t.spec AND s.dependencies=t.dependencies
   AND s.candidate_id=t.candidate_id AND s.review_id=t.review_id AND s.research_count=t.research_count AND s.review_count=t.review_count
   AND s.feedback=t.feedback AND s.authorized_review_revision=t.authorized_review_revision AND s.authorized_revision_replay_attempt_id IS NULL
  JOIN pd_section_agent_attempts f ON f.job_id=paid.job_id AND f.task_id=t.task_id AND f.revision=t.revision AND f.role='research'
   AND f.state='failed' AND f.result IS NULL AND f.finished_at IS NOT NULL AND f.failure->>'uncertain'='false'
   AND f.failure->>'code'='WORKFLOW_RESEARCH_INVALID' AND f.failure->>'message'='内部核查项须绑定原备注，不得充作有据结论'
   AND f.receipt->>'scope'='section-agent' AND f.receipt->>'outcome'='completed' AND f.receipt->>'attemptId'=f.id::text
   AND f.receipt->>'requestedPolicyRevision'=head.policy_revision::text AND f.receipt->>'sessionId'='section-research-'||f.id::text
   AND f.receipt#>'{calls,0}' IS NOT NULL AND f.receipt#>'{parent,requests,0}' IS NOT NULL
  WHERE head.depth=0 AND t.state='blocked' AND t.block_reason='research_failed' AND t.authorized_revision_replay_attempt_id IS NULL
   AND t.authorized_review_revision->>'consistency'='true' AND t.authorized_review_revision->>'allowAppendGaps'='true'
   AND NOT EXISTS(SELECT 1 FROM ancestry newer LEFT JOIN pd_section_agent_tasks c ON c.job_id=newer.job_id AND c.task_id=t.task_id
    WHERE newer.depth<paid.depth AND (c.task_id IS NULL OR c.state IS DISTINCT FROM t.state OR c.block_reason IS DISTINCT FROM t.block_reason
     OR c.revision IS DISTINCT FROM t.revision OR c.spec IS DISTINCT FROM t.spec OR c.dependencies IS DISTINCT FROM t.dependencies
     OR c.candidate_id IS DISTINCT FROM t.candidate_id OR c.review_id IS DISTINCT FROM t.review_id OR c.feedback IS DISTINCT FROM t.feedback
     OR c.research_count IS DISTINCT FROM t.research_count OR c.review_count IS DISTINCT FROM t.review_count
     OR c.authorized_review_revision IS DISTINCT FROM t.authorized_review_revision OR c.authorized_revision_replay_attempt_id IS NOT NULL
     OR EXISTS(SELECT 1 FROM pd_section_agent_attempts n WHERE n.job_id=newer.job_id AND n.task_id=t.task_id)))
 ) SELECT * FROM "inheritedEditorialReplay"`,[projectId,jobId])
 const inherited=[]
 for(const link of links){
  if(direct.some(r=>r.taskId===link.taskId)||links.filter(r=>r.taskId===link.taskId).length!==1)continue
  const verified=(await directAuthorizedReviewReplaySources(db,projectId,link.sourceJobId)).filter(r=>isDeepStrictEqual(r,link))
  if(verified.length===1)inherited.push(verified[0])
 }
 return [...direct,...inherited]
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
// A paid automatic revision and its receipt-bound retry may both fail on shape.
// Reopen only the exact original signed review; neither malformed answer is adopted.
async function exhaustedAutomaticReviewAmendment(db,projectId,jobId,taskId){
 const {rows}=await db.query(`WITH RECURSIVE chain AS (
  SELECT job_id,resume_from,project_id,owner_id,outline_version,plan_hash,policy_revision,0 depth,ARRAY[job_id] visited
  FROM pd_section_agent_runs WHERE job_id=$2 AND project_id=$1
  UNION ALL SELECT x.job_id,x.resume_from,x.project_id,x.owner_id,x.outline_version,x.plan_hash,x.policy_revision,n.depth+1,n.visited||x.job_id
  FROM chain n JOIN pd_section_agent_runs x ON x.job_id=n.resume_from AND x.project_id=n.project_id AND x.owner_id=n.owner_id
   AND x.outline_version=n.outline_version AND x.plan_hash=n.plan_hash AND x.policy_revision=n.policy_revision
  WHERE n.depth<64 AND NOT x.job_id=ANY(n.visited)
 )
 SELECT j.id,j.payload,r.policy_revision AS revision,t.task_id,t.revision AS source_revision,t.research_count,
  c.id AS candidate_id,c.result AS candidate,v.id AS review_id,v.result AS review,
  returned.receipt#>>'{formatRetry,reason}' AS "repairReason"
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3
 JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.job_id IN (SELECT job_id FROM chain)
  AND c.task_id=t.task_id AND c.revision=t.revision-1 AND c.role='research' AND c.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.revision=c.revision AND v.role='review' AND v.state='saved'
 JOIN chain issued ON issued.job_id=v.job_id
 JOIN pd_section_agent_tasks measured ON measured.job_id=issued.job_id AND measured.task_id=t.task_id
  AND measured.revision=t.revision AND measured.candidate_id=t.candidate_id AND measured.review_id=t.review_id
  AND measured.research_count=t.research_count AND measured.review_count=t.review_count AND measured.state=t.state AND measured.block_reason=t.block_reason
 LEFT JOIN pd_section_agent_attempts native ON native.id::text=v.receipt->>'sourceAttemptId' AND native.job_id IN (SELECT job_id FROM chain)
  AND native.task_id=t.task_id AND native.revision=v.revision AND native.role='review' AND native.state='failed'
 JOIN pd_section_agent_attempts first ON first.job_id=issued.job_id AND first.task_id=t.task_id AND first.revision=t.revision
  AND first.role='research' AND first.state='failed' AND NOT (first.receipt?'formatRetry')
 JOIN pd_section_agent_attempts returned ON returned.job_id=issued.job_id AND returned.task_id=t.task_id AND returned.revision=t.revision
  AND returned.role='research' AND returned.state='failed' AND returned.started_at>first.started_at
  AND (returned.receipt#>>'{formatRetry,reason}'='grounding'
    OR (returned.receipt#>>'{formatRetry,reason}'='invalid_json'
     AND first.failure->>'message'='逐节模型须返回完整 JSON。'
     AND ((v.receipt->>'scope'='section-review-replay' AND returned.failure->>'message' ~ '^逐节回复字段不符合约定：materials[.][0-9]+[.]quote、materials[.][0-9]+[.]summary、materials[.][0-9]+$')
       OR (v.receipt->>'scope'='section-agent' AND returned.failure->>'code'='DOSSIER_QUOTE'
        AND returned.failure->>'message'='引用原文不在已读取的PDF页面中'))
     AND returned.receipt#>>'{formatRetry,proof,sessionId}'=first.receipt->>'sessionId'
     AND returned.receipt#>>'{formatRetry,proof,role}'='research'
     AND returned.receipt#>>'{formatRetry,proof,policyRevision}'=r.policy_revision::text
     AND returned.receipt#>>'{formatRetry,requestHash}' ~ '^[a-f0-9]{64}$'
     AND returned.receipt#>>'{formatRetry,responseHash}' ~ '^[a-f0-9]{64}$'))
  AND returned.receipt#>>'{formatRetry,sourceAttemptId}'=first.id::text
  AND returned.receipt#>>'{formatRetry,sourceJobId}'=first.job_id::text
  AND returned.receipt#>>'{formatRetry,proof,promptHash}'=first.failure->>'promptHash'
  AND returned.receipt#>>'{formatRetry,proof,responseHash}'=first.failure->>'responseHash'
  AND returned.receipt#>>'{formatRetry,proof,projectId}'=j.project_id::text
  AND returned.receipt#>>'{formatRetry,proof,attemptId}'=first.id::text
  AND returned.receipt#>>'{formatRetry,proof,transcriptHash}' ~ '^[a-f0-9]{64}$'
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status='partial' AND r.continuation_id IS NULL
  AND t.state='blocked' AND t.block_reason='field_repair_failed' AND t.research_count=3 AND t.review_count=1 AND t.authorized_review_revision IS NULL
  AND c.result#>>'{finding,taskId}'=t.task_id AND v.result->>'modelDecision'='revise' AND v.result->>'decision'='revise'
  AND to_jsonb(t.feedback)=v.result->'issues' AND v.result->'issues'=v.result->'modelIssues'
  AND (
   (v.receipt->>'scope'='section-review-replay' AND v.receipt->>'sourceJobId'=native.job_id::text
    AND v.receipt->>'candidateHash'=c.result->>'candidateHash' AND v.receipt#>>'{proof,projectId}'=j.project_id::text
    AND v.receipt#>>'{proof,policyRevision}'=r.policy_revision::text
    AND v.receipt#>>'{proof,promptHash}'=native.failure->>'promptHash' AND v.receipt#>>'{proof,responseHash}'=native.failure->>'responseHash'
    AND v.receipt#>>'{proof,transcriptHash}' ~ '^[a-f0-9]{64}$'
    AND native.failure->>'uncertain'='false' AND native.failure->>'code'='SECTION_INVALID')
   OR (v.receipt->>'scope'='section-agent' AND native.id IS NULL AND c.job_id=v.job_id AND v.finished_at<first.started_at
    AND measured.repair_attempt_id=first.id AND measured.repair_reply_attempt_id IS NULL
    AND returned.receipt#>>'{formatRetry,reason}'='invalid_json' AND returned.failure->>'code'='DOSSIER_QUOTE'))
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY[coalesce(native.id,v.id),first.id,returned.id]) q(id) JOIN pd_section_agent_attempts proof ON proof.id=q.id
   WHERE proof.receipt->>'scope' IS DISTINCT FROM 'section-agent' OR proof.receipt->>'outcome' IS DISTINCT FROM 'completed'
     OR proof.receipt->>'attemptId' IS DISTINCT FROM proof.id::text OR proof.receipt->>'role' IS DISTINCT FROM proof.role
     OR proof.receipt->>'sessionId' IS DISTINCT FROM ('section-'||proof.role||'-'||proof.id::text)
     OR proof.receipt->>'requestedPolicyRevision' IS DISTINCT FROM r.policy_revision::text OR proof.receipt#>'{parent,requests,0}' IS NULL
     OR proof.receipt#>'{calls,0}' IS NULL
     OR (proof.id IS DISTINCT FROM v.id OR native.id IS NOT NULL) AND
       (proof.failure->>'uncertain' IS DISTINCT FROM 'false'
        OR proof.failure->>'code' IS DISTINCT FROM CASE WHEN native.id IS NULL AND proof.id=returned.id THEN 'DOSSIER_QUOTE' ELSE 'SECTION_INVALID' END))
  AND NOT EXISTS (SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=issued.job_id AND other.task_id=t.task_id
   AND other.revision=t.revision AND other.id NOT IN(first.id,returned.id))
  AND NOT EXISTS (SELECT 1 FROM chain newer LEFT JOIN pd_section_agent_tasks checkpoint ON checkpoint.job_id=newer.job_id AND checkpoint.task_id=t.task_id
   WHERE newer.depth<issued.depth AND (checkpoint.candidate_id IS DISTINCT FROM t.candidate_id OR checkpoint.review_id IS DISTINCT FROM t.review_id
    OR checkpoint.revision IS DISTINCT FROM t.revision OR checkpoint.state IS DISTINCT FROM t.state OR checkpoint.block_reason IS DISTINCT FROM t.block_reason
    OR checkpoint.research_count IS DISTINCT FROM t.research_count OR checkpoint.review_count IS DISTINCT FROM t.review_count
    OR checkpoint.authorized_review_revision IS NOT NULL OR to_jsonb(checkpoint.feedback) IS DISTINCT FROM to_jsonb(t.feedback)
    OR EXISTS (SELECT 1 FROM pd_section_agent_attempts attempt WHERE attempt.job_id=newer.job_id AND attempt.task_id=t.task_id
      AND (attempt.receipt IS NOT NULL OR attempt.state<>'failed' OR attempt.failure->>'uncertain' IS DISTINCT FROM 'false'
        OR attempt.failure->>'code' IS DISTINCT FROM 'SECTION_REPAIR_SOURCE'))))`,[projectId,jobId,taskId])
 if(rows.length!==1)return null
 const [row]=rows,{candidateHash,...card}=row.candidate
 if(digest(card)!==candidateHash)return null
 let scope
 try{scope=sectionReviewRevisionScope(row.candidate,row.review,false)}catch{return null}
 return {id:row.id,payload:row.payload,revision:row.revision,authorizedReviewRevision:{taskId:row.task_id,reviewAttemptId:row.review_id,
  sourceCandidateId:row.candidate_id,sourceCandidateHash:candidateHash,sourceRevision:row.source_revision,sourceResearchCount:row.research_count,
  ...scope,...(row.repairReason!=='invalid_json'&&scope.sourceMaterialIds?.length?{allowOriginalRead:true}:{})}}
}

// This source is deliberately absent from ordinary recovery targets and from automatic suggestions.
export async function authorizedSectionReviewRevisionSource(db,projectId,jobId,taskId,consistency=false){
 if(consistency){
  const one=await readOutputReviewAmendment(db,projectId,jobId,taskId,maxSectionRoleAttempts,{sourceOnlyEmpty:true})
  if(one){
   const {candidateHash,...card}=one.candidate
   const materials=bindEmptyReviewAnswer(one.candidate,one.review)
   if(!materials||card.finding?.taskId!==taskId||digest(card)!==candidateHash)return null
   let scope
   try{scope=sectionReviewRevisionScope(one.candidate,one.review,true)}catch{return null}
   if(!scope.allowAnswer||scope.targets?.length!==0||scope.gapTargets||scope.answerLine!==undefined||scope.answerLines||
      scope.allowOriginalRead||scope.allowAppendGaps||!isDeepStrictEqual(scope.sourceMaterialIds,materials))return null
   return {id:one.id,payload:one.payload,revision:one.revision,authorizedReviewRevision:{
    taskId,reviewAttemptId:one.reviewAttemptId,sourceCandidateId:one.sourceCandidateId,sourceCandidateHash:candidateHash,
    sourceRevision:one.sourceRevision,sourceResearchCount:1,sourceReviewCount:2,consistency:true,answerSentences:true,emptyReviewAnswer:true,...scope}}
  }
 }
 if(!consistency){
  const archive=await readArchivedIdentityRevision(db,projectId,jobId,taskId)??await readSavedConflictingRevision(db,projectId,jobId,taskId)??await readInheritedNativeRevise(db,projectId,jobId,taskId)
  if(archive)return archive
  const one=await readOutputReviewAmendment(db,projectId,jobId,taskId,maxSectionRoleAttempts)
  if(one){
   const {candidateHash,...card}=one.candidate
   if(digest(card)!==candidateHash||card.calculations?.length)return null
   let scope
   try{scope=sectionReviewRevisionScope(one.candidate,one.review,false)}catch{return null}
   if(!bindOutputReviewAmendment(one,scope))return null
   return {id:one.id,payload:one.payload,revision:one.revision,authorizedReviewRevision:{taskId:one.taskId,reviewAttemptId:one.reviewAttemptId,
    sourceCandidateId:one.sourceCandidateId,sourceCandidateHash:candidateHash,sourceRevision:one.sourceRevision,sourceResearchCount:1,...scope}}
  }
  const reviewed=await readOutputReviewConsistency(db,projectId,jobId,taskId,maxSectionRoleAttempts)
  if(reviewed){
   const {candidateHash,...card}=reviewed.candidate
   if(digest(card)!==candidateHash||card.calculations?.length)return null
   let scope
   try{scope=sectionReviewRevisionScope(reviewed.candidate,reviewed.review,false)}catch{return null}
   const edits=reviewed.review.issueDetails
   if(!scope.allowAnswer||scope.targets?.length!==2||scope.sourceMaterialIds?.length!==1||
      scope.gapTargets?.length||scope.allowAppendGaps||edits?.length!==3||
      edits.filter(e=>e.target==='finding.answer').length!==1||edits.some(e=>!e.original))return null
   return {id:reviewed.id,payload:reviewed.payload,revision:reviewed.revision,authorizedReviewRevision:{taskId:reviewed.taskId,
    reviewAttemptId:reviewed.reviewAttemptId,sourceCandidateId:reviewed.sourceCandidateId,sourceCandidateHash:candidateHash,
    sourceRevision:reviewed.sourceRevision,sourceResearchCount:2,allowOriginalRead:true,...scope}}
  }
 }
 const {rows:[row]}=await db.query(`WITH RECURSIVE lineage AS (
   SELECT job_id,resume_from,owner_id,outline_version,policy_revision,plan_hash FROM pd_section_agent_runs WHERE job_id=$2 AND project_id=$1
   UNION SELECT r.job_id,r.resume_from,r.owner_id,r.outline_version,r.policy_revision,r.plan_hash FROM pd_section_agent_runs r JOIN lineage n
    ON r.job_id=n.resume_from WHERE r.project_id=$1 AND r.owner_id=n.owner_id AND r.outline_version=n.outline_version AND r.policy_revision=n.policy_revision AND r.plan_hash=n.plan_hash
  ) SELECT j.id,j.payload,j.policy_snapshot->>'revision' AS revision,t.task_id AS "taskId",t.revision AS "sourceRevision",t.candidate_id AS "sourceCandidateId",
   t.review_id AS "reviewAttemptId",a.result AS candidate,v.result AS review,t.research_count AS "sourceResearchCount",t.review_count AS "nativeReviewCount",cap.eligible AS "citationAmendment",cap.followup AS "boundMixedFollowup"
  FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
  JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id IN (SELECT job_id FROM lineage) AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='saved'
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id IN (SELECT job_id FROM lineage)
   AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
  JOIN pd_section_agent_tasks issued ON issued.job_id=v.job_id AND issued.task_id=t.task_id
   AND issued.revision=t.revision AND issued.candidate_id=t.candidate_id AND issued.review_id=t.review_id
   AND issued.research_count=t.research_count AND issued.review_count=t.review_count
   AND issued.state=t.state AND issued.block_reason=t.block_reason AND issued.feedback=t.feedback
  JOIN pd_section_agent_attempts n ON n.id::text=CASE WHEN v.receipt->>'scope'='section-review-replay'
    THEN v.receipt->>'sourceAttemptId' ELSE v.id::text END
   AND n.job_id IN (SELECT job_id FROM lineage) AND n.task_id=t.task_id AND n.revision=t.revision AND n.role='review'
  CROSS JOIN LATERAL (SELECT NOT $4::boolean AND t.block_reason='review' AND t.research_count=2 AND t.review_count=1
    AND a.job_id=j.id AND v.job_id=j.id AND n.id=v.id AND a.finished_at<=v.started_at
    AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
    AND j.payload#>>'{sectionRecovery,publicEvidenceRetry,mode}'='public-evidence-native-research-once'
    AND j.payload#>>'{sectionRecovery,publicEvidenceRetry,taskId}'=t.task_id
    AND j.payload#>>'{sectionRecovery,publicEvidenceRetry,jobId}'=r.resume_from::text
    AND j.payload#>>'{sectionRecovery,publicEvidenceRetry,policyRevision}'=r.policy_revision::text
    AND j.payload#>>'{sectionRecovery,publicEvidenceRetry,researchCountBefore}'='1'
    AND j.payload#>>'{sectionRecovery,publicEvidenceRetry,reviewCountBefore}'='0'
    AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research' AND a.receipt->>'outcome'='completed'
    AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'sessionId'='section-research-'||a.id::text
    AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text
    AND a.receipt#>>'{publicEvidenceRetry,sourceAttemptId}'=j.payload#>>'{sectionRecovery,publicEvidenceRetry,sourceAttemptId}'
    AND a.receipt#>>'{publicEvidenceRetry,sourceJobId}'=r.resume_from::text
    AND a.receipt#>>'{publicEvidenceRetry,archiveTranscriptHash}'=j.payload#>>'{sectionRecovery,publicEvidenceRetry,transcriptHash}'
    AND a.receipt#>>'{publicEvidenceRetry,archiveTranscriptHash}' ~ '^[a-f0-9]{64}$'
    AND a.receipt#>>'{publicEvidenceRetry,promptHash}' ~ '^[a-f0-9]{64}$'
    AND a.receipt#>>'{publicEvidenceRetry,responseHash}' ~ '^[a-f0-9]{64}$'
    AND jsonb_array_length(coalesce(a.result->'calculations','[]'::jsonb))=0
    AND (SELECT count(*) FROM pd_section_agent_attempts x WHERE x.job_id=j.id AND x.task_id=t.task_id)=2
  AS eligible,
   (NOT $4::boolean AND t.research_count=4 AND t.review_count=3 AND t.block_reason='retry_limit'
    AND t.authorized_review_revision=j.payload#>'{sectionRecovery,authorizedReviewRevision}'
    AND t.authorized_review_revision->>'authorizedBy' IS NOT NULL
    AND j.payload#>>'{sectionRecovery,jobId}'=r.resume_from::text
    AND j.payload#>>'{sectionRecovery,contractHash}'=j.payload->>'sectionContractHash'
    AND a.job_id=j.id AND v.job_id=j.id AND n.id=v.id AND a.finished_at<=v.started_at
    AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research' AND a.receipt->>'outcome'='completed'
    AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'sessionId'='section-research-'||a.id::text
    AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text
    AND a.receipt#>>'{authorizedReviewRevision,sourceCandidateHash}'=t.authorized_review_revision->>'sourceCandidateHash'
    AND a.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=t.authorized_review_revision->>'reviewAttemptId'
    AND a.receipt#>'{authorizedReviewRevision,targets}'=t.authorized_review_revision->'targets'
    AND a.receipt#>'{authorizedReviewRevision,gapTargets}'=t.authorized_review_revision->'gapTargets'
    AND v.receipt->>'scope'='section-agent'
    AND (SELECT count(*) FROM pd_section_agent_attempts x WHERE x.job_id=j.id AND x.task_id=t.task_id)=2)
  AS followup) cap
  WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('failed','partial') AND r.status IN ('blocked','partial') AND r.continuation_id IS NULL
   AND t.task_id=$3 AND t.state='blocked' AND (cap.eligible OR cap.followup OR t.block_reason='retry_limit' AND ((t.research_count=3 AND t.review_count BETWEEN 1 AND 2 AND v.receipt->>'scope'='section-agent')
     OR ($4::boolean AND t.research_count>=3 AND v.receipt->>'scope'='section-agent')
     OR (t.research_count=5 AND t.review_count=3 AND v.receipt->>'scope'='section-agent'
       AND a.receipt->>'scope'='authorized-review-replay'
       AND a.receipt#>>'{authorizedReviewRevision,allowOriginalRead}'='true')
     OR ((t.research_count=4 AND t.review_count=2 OR $4::boolean AND t.research_count>=3) AND v.receipt->>'scope'='section-review-replay'
       AND v.receipt->>'sourceJobId'=n.job_id::text AND v.receipt->>'candidateHash'=a.result->>'candidateHash'
       AND v.receipt#>>'{proof,responseHash}'=n.failure->>'responseHash'
       AND v.receipt#>>'{proof,promptHash}'=n.failure->>'promptHash'
       AND v.receipt#>>'{proof,attemptId}'=n.id::text AND v.receipt#>>'{proof,projectId}'=j.project_id::text)))
   AND a.result#>>'{finding,taskId}'=t.task_id AND v.result->>'decision'='revise' AND v.result->>'modelDecision'='revise'
   AND v.result->'modelIssues'=v.result->'issues' AND to_jsonb(t.feedback)=v.result->'issues'
   AND n.receipt->>'scope'='section-agent' AND n.receipt->>'role'='review' AND n.receipt->>'outcome'='completed' AND n.receipt->>'attemptId'=n.id::text
   AND n.receipt->>'sessionId'='section-review-'||n.id::text AND n.receipt->>'requestedPolicyRevision'=r.policy_revision::text
   AND n.receipt#>'{parent,requests,0}' IS NOT NULL AND n.receipt#>'{calls,0}' IS NOT NULL
   AND nullif(n.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND nullif(n.receipt#>>'{actualRoute,model}','') IS NOT NULL`,[projectId,jobId,taskId,consistency])
 if(!row)return consistency?rejectedAmendment(db,projectId,jobId,taskId):exhaustedAutomaticReviewAmendment(db,projectId,jobId,taskId)
 const {candidateHash,...card}=row.candidate
 if(digest(card)!==candidateHash)return null
 let scope
 try{scope=sectionReviewRevisionScope(row.candidate,row.review,consistency)}catch{return null}
 if(row.citationAmendment){
  const details=row.review.issueDetails
  if(consistency||row.sourceResearchCount!==2||!Array.isArray(details)||!details.length||details.length>2||
   details.some(x=>{
    const i=x?.target?.match(/^finding[.]conclusions\[(\d+)\]$/u)?.[1]
    const original=i!==undefined?row.candidate.finding.conclusions[Number(i)]?.text:
     x?.target==='finding.answer'?row.candidate.finding.answer:null
    return typeof x?.original!=='string'||!x.original||!original?.includes(x.original)
   })||scope.allowAppendGaps||scope.allowOriginalRead||scope.gapTargets?.length||
   scope.targets.length+Number(scope.allowAnswer)!==details.length)return null
 }
 if(row.boundMixedFollowup){
  const binding={taskId:row.taskId,reviewAttemptId:row.reviewAttemptId,sourceCandidateId:row.sourceCandidateId,
   sourceCandidateHash:candidateHash,sourceRevision:row.sourceRevision,sourceResearchCount:row.sourceResearchCount,...scope}
  if(!allowsMixedFrozenSectionAmendment(row.payload,binding,row.payload.sectionContractHash))return null
  return {id:row.id,payload:row.payload,revision:row.revision,authorizedReviewRevision:binding}
 }
 if(!consistency&&row.sourceResearchCount===4&&!scope.sourceMaterialIds?.length)return null
 const answerSentences=consistency&&row.payload?.projectSourceOnly===true&&row.payload.sectionResearchOnly===true&&
   row.sourceResearchCount===3&&row.nativeReviewCount===3&&!card.calculations?.length&&scope.allowAnswer&&scope.targets.length===0&&
   !scope.gapTargets&&!scope.answerLines&&scope.answerLine===undefined&&scope.sourceMaterialIds?.length===1&&
   !!bindReviewedAnswerSentences(row.candidate,row.review)
 return {id:row.id,payload:row.payload,revision:row.revision,authorizedReviewRevision:{taskId:row.taskId,reviewAttemptId:row.reviewAttemptId,
  sourceCandidateId:row.sourceCandidateId,sourceCandidateHash:candidateHash,sourceRevision:row.sourceRevision,...scope,
  ...(consistency?{consistency:true,sourceResearchCount:row.sourceResearchCount,...(answerSentences?{answerSentences:true}:{})}:row.citationAmendment||row.sourceResearchCount>=4?{sourceResearchCount:row.sourceResearchCount,...(row.sourceResearchCount===4?{allowOriginalRead:true}:{})}:{})}}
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

export async function readDatedConclusionAmendment(db,projectId,head,taskId){
 const baseline=await authorizedSectionReviewRevisionSource(db,projectId,head,taskId)
 if(!baseline?.authorizedReviewRevision||baseline.authorizedReviewRevision.mode||baseline.authorizedReviewRevision.targets?.length!==1||
   baseline.authorizedReviewRevision.allowAnswer||baseline.authorizedReviewRevision.gapTargets)return null
 const {rows}=await db.query(`SELECT a.result AS candidate,v.result AS review,a.job_id AS "issuedJobId",
  j.policy_snapshot AS "policySnapshot",r.policy_revision AS "policyRevision",t.candidate_id AS "candidateId",t.review_id AS "reviewId",t.revision
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
  AND v.job_id=a.job_id AND a.finished_at<=v.started_at
 WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial' AND r.status='partial' AND r.continuation_id IS NULL
  AND j.payload->>'sectionResearchOnly'='true' AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'researchEditorialScope'='true'
  AND j.payload->>'policyResearch'='false' AND NOT (j.payload ?| array['generatePresentation','publicResearch','publicEvidence','automaticPublicResearch','publishedReview'])
  AND t.state='blocked' AND t.block_reason='retry_limit' AND t.research_count=3 AND t.review_count=2
  AND t.authorized_review_revision IS NULL AND t.authorized_revision_replay_attempt_id IS NULL
  AND a.job_id<>r.job_id AND v.receipt->>'scope'='section-agent' AND v.receipt->>'role'='review' AND v.receipt->>'outcome'='completed'
  AND v.receipt->>'turnOutcome'='completed' AND v.receipt->>'attemptId'=v.id::text AND v.receipt#>>'{parent,status}'='recorded'
  AND v.receipt#>'{parent,requests,0}' IS NOT NULL AND v.receipt#>'{calls,0}' IS NOT NULL
  AND nullif(v.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND nullif(v.receipt#>>'{actualRoute,model}','') IS NOT NULL
  AND v.receipt->>'requestedPolicyRevision'=r.policy_revision::text AND to_jsonb(t.feedback)=v.result->'issues'
  AND NOT EXISTS (SELECT 1 FROM pd_section_agent_tasks active WHERE active.job_id=r.job_id AND active.state NOT IN ('approved','blocked'))
  AND j.id=(SELECT latest.job_id FROM pd_section_agent_runs latest JOIN jobs w ON w.id=latest.job_id AND w.project_id=latest.project_id
   WHERE latest.project_id=$1 ORDER BY w.created_at DESC,w.id DESC LIMIT 1)`,[projectId,head,taskId])
 if(rows.length!==1)return null
 const x=rows[0],g=baseline.authorizedReviewRevision,{candidateHash,...card}=x.candidate
 if(x.policySnapshot?.revision!==x.policyRevision||candidateHash!==g.sourceCandidateHash||digest(card)!==candidateHash||
   x.candidateId!==g.sourceCandidateId||x.reviewId!==g.reviewAttemptId||x.revision!==g.sourceRevision||
   !await checkArchivedResearchLineage(db,projectId,head,x.issuedJobId))return null
 const scope=bindDatedConclusion(x.candidate,x.review)
 if(!scope||!isDeepStrictEqual(scope.targets,g.targets)||scope.allowAnswer)return null
 return {...baseline,policySnapshot:x.policySnapshot,authorizedReviewRevision:{mode:ARCHIVED_IDENTITY_REVISION,taskId,
  reviewAttemptId:x.reviewId,sourceCandidateId:x.candidateId,sourceCandidateHash:candidateHash,sourceRevision:x.revision,
  sourceResearchCount:3,sourceReviewCount:2,...scope}}
}
