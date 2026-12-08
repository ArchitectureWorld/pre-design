
import {readOutputLimitedReview} from './section-output-limit-retry.mjs'
import {readScopeFormatRetry,sameScopeFormatGrant} from './section-scope-format-retry.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'

// Only called from a same-instruction retry, after the caller's dossier input guard.
export async function readyUntouchedDependencies(db,projectId,jobId,authorizedSuccessor=null){
 const {rows}=await db.query(`WITH RECURSIVE lineage AS (
   SELECT r.*,j.payload,j.status job_status,ARRAY[r.job_id] seen,0 depth
   FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   WHERE r.project_id=$1 AND r.job_id=$2 AND r.status='partial' AND r.continuation_id IS NULL
    AND j.kind='workflow' AND j.status='partial'
    AND (j.payload#>>'{sectionRecovery,scopeFormatRetry,taskId}' IS NOT NULL OR
    j.payload#>>'{sectionRecovery,outputLimitReview,taskId}' IS NOT NULL OR
    j.payload#>>'{sectionRecovery,restoredIndependentReview,taskId}' IS NOT NULL OR
    j.payload#>>'{sectionRecovery,stoppedReview,mode}'='deadline-once' OR
    j.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,variant}'='documented-list' OR
    j.payload#>>'{sectionRecovery,authorizedReviewRevision,mode}'='archived-identity-revision-v1'
    AND j.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceResearchCount}'='3'
    AND j.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceReviewCount}'='2')
    AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM jobs nxt WHERE nxt.id=$3 AND nxt.project_id=$1 AND nxt.kind='workflow'
     AND nxt.status='running' AND nxt.payload->>'continueUntouchedDependencies'='true' AND nxt.payload->>'recoverSectionRunJobId'=$2::uuid::text))
    AND j.id=(SELECT id FROM jobs WHERE project_id=$1 AND kind='workflow' AND id IS DISTINCT FROM $3::uuid ORDER BY created_at DESC,id DESC LIMIT 1)
   UNION ALL
   SELECT p.*,j.payload,j.status,z.seen||p.job_id,z.depth+1
   FROM lineage z JOIN pd_section_agent_runs p ON p.job_id=z.resume_from AND p.continuation_id=z.job_id
    AND p.project_id=z.project_id AND p.owner_id=z.owner_id AND p.outline_version=z.outline_version
    AND p.policy_revision=z.policy_revision AND p.plan_hash=z.plan_hash
   JOIN jobs j ON j.id=p.job_id AND j.project_id=p.project_id AND j.kind='workflow'
   WHERE z.depth<31 AND NOT p.job_id=ANY(z.seen)
    AND z.payload#>>'{sectionRecovery,jobId}'=p.job_id::text
    AND (z.input_hash=p.input_hash OR z.payload#>>'{sectionRecovery,contractHash}'=j.payload->>'sectionContractHash')
 ), anchor AS (
   SELECT t.task_id
   FROM lineage h JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.state='approved'
    AND t.task_id=h.payload#>>'{sectionRecovery,restoredIndependentReview,taskId}'
    AND t.candidate_id::text=h.payload#>>'{sectionRecovery,restoredIndependentReview,candidateId}'
    AND t.revision::text=h.payload#>>'{sectionRecovery,restoredIndependentReview,revision}'
    AND t.research_count=3 AND t.review_count=3
   JOIN pd_section_agent_attempts v ON v.job_id=h.job_id AND v.id=t.review_id AND v.role='review'
    AND v.task_id=t.task_id AND v.revision=t.revision AND v.state='saved'
   WHERE h.depth=0 AND v.result->>'decision'='pass'
    AND v.receipt->>'scope'='section-agent' AND v.receipt->>'outcome'='completed'
    AND v.receipt->>'attemptId'=v.id::text AND v.receipt->>'role'='review'
    AND v.receipt->>'requestedPolicyRevision'=h.policy_revision::text
    AND v.receipt#>'{parent,requests,0}' IS NOT NULL AND v.receipt#>'{calls,0}' IS NOT NULL
    AND v.receipt#>>'{restoredIndependentReview,candidateId}'=t.candidate_id::text

  UNION ALL
  SELECT t.task_id
  FROM lineage h JOIN lineage p ON p.job_id=h.resume_from AND p.depth=1 AND p.resume_from IS NULL
  JOIN pd_section_agent_tasks original ON original.job_id=p.job_id
    AND original.task_id=h.payload#>>'{sectionRecovery,stoppedReview,taskId}'
    AND original.state='blocked' AND original.block_reason='uncertain' AND original.review_count=1
    AND original.review_id IS NULL AND original.authorized_review_revision IS NULL
  JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.task_id=original.task_id AND t.state='approved'
    AND t.candidate_id=original.candidate_id AND t.revision=original.revision
    AND t.research_count=original.research_count AND t.review_count=2 AND t.authorized_review_revision IS NULL
    AND t.candidate_id::text=h.payload#>>'{sectionRecovery,stoppedReview,candidateId}'
  JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.job_id=p.job_id AND c.task_id=t.task_id
    AND c.revision=t.revision AND c.role='research' AND c.state='saved'
  JOIN pd_section_agent_attempts a ON a.id::text=h.payload#>>'{sectionRecovery,stoppedReview,attemptId}'
    AND a.job_id=p.job_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='review'
    AND a.state='uncertain' AND a.result IS NULL AND a.finished_at IS NOT NULL
    AND a.failure->>'code'='SECTION_REVIEW_DEADLINE' AND a.failure->>'uncertain'='true'
    AND c.finished_at<=a.started_at
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=h.job_id AND v.task_id=t.task_id
    AND v.revision=t.revision AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL
    AND a.finished_at<=v.started_at
  WHERE h.depth=0 AND h.payload->>'deadlineReviewRetry'='true'
    AND h.payload->>'acknowledgePriorUsageUncertain'='true'
    AND h.payload->>'recoverSectionRunJobId'=p.job_id::text
    AND h.payload->>'retryAbortedReviewAttempt'=a.id::text
    AND h.payload#>>'{sectionRecovery,stoppedReview,mode}'='deadline-once'
    AND h.payload#>>'{sectionRecovery,stoppedReview,projectId}'=h.project_id::text
    AND h.payload#>>'{sectionRecovery,stoppedReview,reviewCount}'='1'
    AND h.payload#>>'{sectionRecovery,stoppedReview,sessionId}'=a.receipt->>'sessionId'
    AND h.payload#>>'{sectionRecovery,stoppedReview,outcome}'='aborted_without_verdict'
    AND h.payload#>>'{sectionRecovery,stoppedReview,accounting}'='uncertain'
    AND h.payload#>>'{sectionRecovery,stoppedReview,archiveHash}' ~ '^[a-f0-9]{64}$'
    AND h.payload#>>'{sectionRecovery,stoppedReview,promptHash}' ~ '^[a-f0-9]{64}$'
    AND nullif(h.payload#>>'{sectionRecovery,stoppedReview,authorizedBy}','') IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM (VALUES(h.payload),(p.payload)) frozen(payload)
      WHERE frozen.payload->>'projectSourceOnly' IS DISTINCT FROM 'true'
        OR frozen.payload->>'sectionResearchOnly' IS DISTINCT FROM 'true'
        OR frozen.payload->>'policyResearch' IS DISTINCT FROM 'false'
        OR COALESCE(frozen.payload->>'publicResearch','false')<>'false'
        OR COALESCE(frozen.payload->>'automaticPublicResearch','false')<>'false'
        OR COALESCE(frozen.payload->>'generatePresentation','false')<>'false'
        OR COALESCE(frozen.payload->'publicEvidence','[]'::jsonb)<>'[]'::jsonb)
    AND c.result->>'candidateHash' ~ '^[a-f0-9]{64}$' AND c.result#>>'{finding,taskId}'=t.task_id
    AND c.result->>'candidateHash'=h.payload#>>'{sectionRecovery,stoppedReview,candidateHash}'
    AND c.receipt->>'outcome'='completed' AND c.receipt->>'scope'='section-agent' AND c.receipt->>'role'='research'
    AND c.receipt->>'attemptId'=c.id::text AND c.receipt->>'requestedPolicyRevision'=h.policy_revision::text
    AND a.receipt->>'outcome'='uncertain' AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='review'
    AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'sessionId'='section-review-'||a.id::text
    AND a.receipt->>'requestedPolicyRevision'=h.policy_revision::text
    AND v.result->>'decision'='pass' AND v.result->>'modelDecision'='pass'
    AND v.receipt->>'scope'='section-agent' AND v.receipt->>'outcome'='completed' AND v.receipt->>'turnOutcome'='completed'
    AND v.receipt->>'attemptId'=v.id::text AND v.receipt->>'role'='review'
    AND v.receipt->>'sessionId'='section-review-'||v.id::text AND v.receipt->>'requestedPolicyRevision'=h.policy_revision::text
    AND v.receipt#>>'{parent,status}'='recorded'
    AND v.receipt#>'{parent,requests,0}' IS NOT NULL AND v.receipt#>'{calls,0}' IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=p.job_id AND other.task_id=t.task_id
      AND (other.started_at>a.started_at OR other.role='review' AND other.id<>a.id))
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=h.job_id AND other.id<>v.id)

  UNION ALL
  SELECT t.task_id
  FROM lineage h JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.state='approved'
    AND t.task_id=h.payload#>>'{sectionRecovery,authorizedReviewRevision,taskId}'
    AND t.authorized_review_revision=h.payload#>'{sectionRecovery,authorizedReviewRevision}'
    AND t.revision=(h.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceRevision}')::int+1
    AND t.research_count=4 AND t.review_count=3
  JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=h.job_id AND a.task_id=t.task_id
    AND a.revision=t.revision AND a.role='research' AND a.state='saved'
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=h.job_id AND v.task_id=t.task_id
    AND v.revision=t.revision AND v.role='review' AND v.state='saved' AND a.finished_at<=v.started_at
  WHERE h.depth=0 AND h.payload#>>'{sectionRecovery,authorizedReviewRevision,mode}'='archived-identity-revision-v1'
    AND h.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceResearchCount}'='3'
    AND h.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceReviewCount}'='2'
    AND nullif(h.payload#>>'{sectionRecovery,authorizedReviewRevision,authorizedBy}','') IS NOT NULL
    AND v.result->>'decision'='pass' AND v.result->>'modelDecision'='pass'
    AND a.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
    AND a.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=h.payload#>>'{sectionRecovery,authorizedReviewRevision,reviewAttemptId}'
    AND a.receipt#>>'{authorizedReviewRevision,sourceCandidateHash}'=h.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceCandidateHash}'
    AND NOT EXISTS (SELECT 1 FROM pd_section_agent_attempts n WHERE n.job_id=h.job_id AND n.id NOT IN (a.id,v.id))
    AND NOT EXISTS (SELECT 1 FROM (VALUES(a.id,a.role,a.receipt),(v.id,v.role,v.receipt)) native(id,role,receipt)
      WHERE native.receipt->>'scope' IS DISTINCT FROM 'section-agent' OR native.receipt->>'outcome' IS DISTINCT FROM 'completed'
      OR native.receipt->>'requestedPolicyRevision' IS DISTINCT FROM h.policy_revision::text
      OR native.receipt->>'attemptId' IS DISTINCT FROM native.id::text
      OR native.receipt->>'sessionId' IS DISTINCT FROM ('section-'||native.role||'-'||native.id::text)
      OR native.receipt#>'{parent,requests,0}' IS NULL OR native.receipt#>'{calls,0}' IS NULL)
  UNION ALL
  SELECT t.task_id
  FROM lineage h JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.state='approved'
    AND t.task_id=h.payload#>>'{sectionRecovery,outputLimitReview,taskId}'
    AND t.candidate_id::text=h.payload#>>'{sectionRecovery,outputLimitReview,candidateId}'
    AND t.revision::text=h.payload#>>'{sectionRecovery,outputLimitReview,revision}'
    AND (
      (t.review_count=2 AND h.payload#>>'{sectionRecovery,outputLimitReview,reviewCount}'='1')
      OR (t.research_count=2 AND t.review_count=3 AND t.revision=1
        AND h.payload#>>'{sectionRecovery,outputLimitReview,reviewCount}'='2'
        AND h.payload#>>'{sectionRecovery,outputLimitReview,sourceOnly}'='true'
        AND h.payload->>'sectionResearchOnly'='true' AND h.payload->>'projectSourceOnly'='true'
        AND COALESCE(h.payload->>'generatePresentation','false')='false')
    )
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=h.job_id AND v.task_id=t.task_id
    AND v.revision=t.revision AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL
  WHERE h.depth=0 AND (
    h.payload->>'generatePresentation'='true'
    OR (h.payload#>>'{sectionRecovery,outputLimitReview,sourceOnly}'='true'
      AND h.payload->>'sectionResearchOnly'='true' AND h.payload->>'projectSourceOnly'='true'
      AND COALESCE(h.payload->>'generatePresentation','false')='false'
      AND COALESCE(h.payload->>'publicResearch','false')='false'
      AND COALESCE(h.payload->>'automaticPublicResearch','false')='false'
      AND h.payload->>'policyResearch'='false'
      AND COALESCE(h.payload->'publicEvidence','[]'::jsonb)='[]'::jsonb
      AND EXISTS(SELECT 1 FROM lineage p WHERE p.depth=1 AND p.job_id=h.resume_from
      AND p.payload->>'sectionResearchOnly'='true' AND p.payload->>'projectSourceOnly'='true'
      AND COALESCE(p.payload->>'generatePresentation','false')='false'
      AND COALESCE(p.payload->>'publicResearch','false')='false'
      AND COALESCE(p.payload->>'automaticPublicResearch','false')='false'
      AND p.payload->>'policyResearch'='false'
      AND COALESCE(p.payload->'publicEvidence','[]'::jsonb)='[]'::jsonb))
    )
    AND h.payload#>>'{sectionRecovery,outputLimitReview,variant}' IS NULL
    AND nullif(h.payload#>>'{sectionRecovery,outputLimitReview,authorizedBy}','') IS NOT NULL
    AND h.payload->>'retryOutputLimitedReviewTask'=t.task_id
    AND v.result->>'decision'='pass' AND v.result->>'modelDecision'='pass'
    AND v.receipt->>'scope'='section-agent' AND v.receipt->>'outcome'='completed' AND v.receipt->>'turnOutcome'='completed'
    AND v.receipt->>'attemptId'=v.id::text AND v.receipt->>'role'='review'
    AND v.receipt->>'sessionId'='section-review-'||v.id::text
    AND v.receipt->>'requestedPolicyRevision'=h.policy_revision::text
    AND v.receipt#>>'{parent,status}'='recorded'
    AND v.receipt#>'{parent,requests,0}' IS NOT NULL AND v.receipt#>'{calls,0}' IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts a WHERE a.job_id=h.job_id AND a.id<>v.id)
  UNION ALL
  SELECT t.task_id
  FROM lineage h JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.state='approved'
    AND t.task_id=h.payload#>>'{sectionRecovery,scopeFormatRetry,taskId}'
    AND t.candidate_id::text=h.payload#>>'{sectionRecovery,scopeFormatRetry,candidateId}'
    AND t.scope_review_attempt_id::text=h.payload#>>'{sectionRecovery,scopeFormatRetry,originalReviewId}'
    AND t.revision::text=h.payload#>>'{sectionRecovery,scopeFormatRetry,revision}'
    AND t.research_count=1 AND t.review_count=3
  JOIN pd_section_agent_attempts v ON v.job_id=h.job_id AND v.id=t.review_id AND v.role='review'
    AND v.task_id=t.task_id AND v.revision=t.revision AND v.state='saved' AND v.finished_at IS NOT NULL
  WHERE h.depth=0 AND h.payload->>'generatePresentation'='true'
    AND h.payload->>'retryScopeFormatTask'=t.task_id
    AND h.payload#>>'{sectionRecovery,scopeFormatRetry,researchCount}'='1'
    AND h.payload#>>'{sectionRecovery,scopeFormatRetry,reviewCount}'='2'
    AND nullif(h.payload#>>'{sectionRecovery,scopeFormatRetry,authorizedBy}','') IS NOT NULL
    AND v.result->>'decision'='pass' AND v.result->>'modelDecision' IN ('pass','limited_pass')
    AND v.receipt->>'scope'='section-agent' AND v.receipt->>'outcome'='completed' AND v.receipt->>'turnOutcome'='completed'
    AND v.receipt->>'attemptId'=v.id::text AND v.receipt->>'role'='review'
    AND v.receipt->>'sessionId'='section-review-'||v.id::text
    AND v.receipt->>'requestedPolicyRevision'=h.policy_revision::text
    AND v.receipt#>>'{parent,status}'='recorded'
    AND v.receipt#>'{parent,requests,0}' IS NOT NULL AND v.receipt#>'{calls,0}' IS NOT NULL
    AND v.receipt#>>'{scopeReview,sourceJobId}'=h.resume_from::text
    AND v.receipt#>>'{scopeReview,sourceAttemptId}'=t.scope_review_attempt_id::text
    AND v.receipt#>>'{scopeReview,sourceCandidateId}'=t.candidate_id::text
    AND v.receipt#>>'{scopeReview,sourceCandidateHash}'=h.payload#>>'{sectionRecovery,scopeFormatRetry,candidateHash}'
    AND v.receipt#>>'{scopeReview,scopeHash}'=h.payload#>>'{sectionRecovery,scopeFormatRetry,scopeHash}'
    AND v.receipt#>>'{scopeReview,reply,taskId}'=t.task_id
    AND v.receipt#>>'{scopeReview,reply,candidateHash}'=h.payload#>>'{sectionRecovery,scopeFormatRetry,candidateHash}'
    AND v.receipt#>>'{scopeReview,reply,scopeHash}'=h.payload#>>'{sectionRecovery,scopeFormatRetry,scopeHash}'
    AND v.receipt#>>'{scopeReview,reply,decision}'=v.result->>'modelDecision'
    AND v.receipt#>'{scopeReview,reply,blockingGapIndexes}'='[]'::jsonb
    AND v.receipt#>'{scopeReview,reply,acceptedConclusionIndexes,0}' IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts a WHERE a.job_id=h.job_id AND a.id<>v.id)
  UNION ALL
  SELECT t.task_id
  FROM lineage h JOIN lineage p ON p.job_id=h.resume_from AND p.depth=1
  JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.state='approved'
   AND t.task_id=h.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,taskId}'
  JOIN pd_section_agent_tasks old ON old.job_id=p.job_id AND old.task_id=t.task_id
   AND old.state='blocked' AND old.block_reason='review_failed' AND old.review_id IS NULL
   AND old.spec=t.spec AND old.dependencies=t.dependencies AND old.revision=t.revision
   AND old.research_count=t.research_count AND old.review_count=t.review_count AND old.candidate_id=t.candidate_id
  JOIN pd_section_agent_attempts c ON c.job_id=p.job_id AND c.id=t.candidate_id
   AND c.role='research' AND c.state='saved' AND c.revision=t.revision AND c.task_id=t.task_id
  JOIN pd_section_agent_attempts a ON a.job_id=p.job_id AND a.task_id=t.task_id AND a.revision=t.revision
   AND a.id::text=h.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,sourceAttemptId}'
   AND a.role='review' AND a.state='failed' AND a.result IS NULL AND a.finished_at IS NOT NULL
  JOIN pd_section_agent_attempts v ON v.job_id=h.job_id AND v.id=t.review_id AND v.task_id=t.task_id
   AND v.revision=t.revision AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL
  WHERE h.depth=0 AND h.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,variant}'='documented-list'
   AND p.payload#>>'{sectionRecovery,scopedSourceRevision,variant}'='documented-list'
   AND h.payload->>'projectSourceOnly'='true' AND h.payload->>'sectionResearchOnly'='true'
   AND h.payload->>'policyResearch'='false' AND COALESCE(h.payload->>'publicResearch','false')='false'
   AND COALESCE(h.payload->>'automaticPublicResearch','false')='false'
   AND COALESCE(h.payload->>'generatePresentation','false')='false'
   AND COALESCE(h.payload->'publicEvidence','[]'::jsonb)='[]'::jsonb
   AND cardinality(t.dependencies)=0 AND t.block_reason IS NULL
   AND a.failure->>'code'='SECTION_REPLAY_UNAVAILABLE' AND a.failure->>'uncertain'='false'
   AND a.receipt->>'outcome'='completed' AND a.receipt->>'turnOutcome'='completed'
   AND a.receipt->>'sessionId'='section-review-'||a.id::text
   AND a.receipt->>'requestedPolicyRevision'=h.policy_revision::text
   AND v.result->>'decision'='pass' AND v.result->>'modelDecision'='pass'
   AND v.result->'issues'='[]'::jsonb AND v.result->'modelIssues'='[]'::jsonb
   AND c.receipt->>'scope'='signed-original-source-projection'
   AND c.result->>'candidateHash'=v.receipt->>'candidateHash'
   AND v.receipt->>'scope'='documented-list-native-archive-v1'
   AND v.receipt->>'sourceAttemptId'=a.id::text AND v.receipt->>'sourceJobId'=p.job_id::text
   AND v.receipt->>'modelRequestsInThisJob'='0'
   AND v.receipt->>'transcriptHash'=h.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,transcriptHash}'
   AND v.receipt->>'transcriptHash' ~ '^[a-f0-9]{64}$'
   AND v.receipt->>'projectionHash'=h.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,projectionHash}'
   AND v.receipt->>'projectionHash'=c.receipt->>'projectionHash'
   AND v.receipt->>'promptHash'=a.failure->>'promptHash' AND v.receipt->>'responseHash'=a.failure->>'responseHash'
   AND NOT EXISTS(SELECT 1 FROM job_reservations r WHERE r.job_id=h.job_id)
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=h.job_id AND other.id<>v.id)
 ), pristine AS (
   SELECT t.task_id,t.dependencies,t.position FROM pd_section_agent_tasks t
   WHERE t.job_id=$2 AND t.state='blocked' AND t.block_reason='dependency'
    AND t.research_count=0 AND t.review_count=0 AND t.revision=0
    AND t.candidate_id IS NULL AND t.review_id IS NULL AND cardinality(t.feedback)=0 AND cardinality(t.feedback_hashes)=0
    AND t.repair_attempt_id IS NULL AND t.repair_reply_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
    AND t.final_grounding_replay_attempt_id IS NULL AND t.authorized_review_revision IS NULL
    AND t.authorized_revision_replay_attempt_id IS NULL AND t.review_replay_attempt_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts a JOIN lineage l ON l.job_id=a.job_id WHERE a.task_id=t.task_id)
 ), approved AS (
   SELECT t.task_id FROM pd_section_agent_tasks t
   JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.task_id=t.task_id AND c.revision=t.revision AND c.role='research' AND c.state='saved'
   JOIN lineage lc ON lc.job_id=c.job_id
   JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
   JOIN lineage lv ON lv.job_id=v.job_id
   WHERE t.job_id=$2 AND t.state='approved' AND v.result->>'decision'='pass'
     AND c.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
 )
 SELECT q.task_id AS "taskId", root.job_id AS "originJobId", 
   h.resume_from AS "parentJobId",h.payload#>'{sectionRecovery,outputLimitReview}' AS "outputGrant",h.payload#>'{sectionRecovery,scopeFormatRetry}' AS "scopeGrant"
 FROM pristine q CROSS JOIN (SELECT job_id FROM lineage WHERE resume_from IS NULL) root
 CROSS JOIN (SELECT resume_from,payload FROM lineage WHERE depth=0) h
 WHERE EXISTS(SELECT 1 FROM anchor WHERE task_id=ANY(q.dependencies))
   AND NOT EXISTS(SELECT 1 FROM unnest(q.dependencies) AS d(task_id)
      WHERE NOT EXISTS(SELECT 1 FROM approved a WHERE a.task_id=d.task_id))
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks t WHERE t.job_id=$2 AND
     NOT EXISTS(SELECT 1 FROM approved a WHERE a.task_id=t.task_id)
     AND NOT EXISTS(SELECT 1 FROM pristine p WHERE p.task_id=t.task_id))
 ORDER BY q.position`,[projectId,jobId,authorizedSuccessor])
 if(!rows.length)return []
 const origin=rows[0].originJobId
 if(!origin||rows.some(row=>row.originJobId!==origin)||
   !await checkArchivedResearchLineage(db,projectId,jobId,origin))return []
 const scopeGrant=rows[0].scopeGrant
 if(scopeGrant){
  const parent=rows[0].parentJobId
  if(rows[0].outputGrant||!parent||rows.some(r=>r.parentJobId!==parent||r.scopeGrant?.failedScopeId!==scopeGrant.failedScopeId))return []
  const prior=await readScopeFormatRetry(db,projectId,parent,scopeGrant.taskId,3,jobId)
  if(!sameScopeFormatGrant(scopeGrant,prior))return []
 }
 const grant=rows[0].outputGrant
 if(grant){
  const parent=rows[0].parentJobId
  if(!parent||rows.some(r=>r.parentJobId!==parent||r.outputGrant?.attemptId!==grant.attemptId))return []
  const {authorizedBy,...expected}=grant
  const prior=await readOutputLimitedReview(db,projectId,parent,grant.taskId,3,jobId)
  if(!authorizedBy||!prior?.binding||Object.keys(prior.binding).length!==Object.keys(expected).length||
     Object.keys(prior.binding).some(key=>prior.binding[key]!==expected[key]))return []
 }
 return rows.map(row=>row.taskId)
}
