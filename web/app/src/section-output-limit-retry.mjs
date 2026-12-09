export async function readOutputLimitedReview(db, projectId, jobId, taskId, maxAttempts, continuationId=null) {
  const {rows}=await db.query(`
    WITH RECURSIVE descendants(task_id) AS (
      SELECT $3::text
      UNION
      SELECT d.task_id FROM pd_section_agent_tasks d JOIN descendants prev ON prev.task_id=ANY(d.dependencies)
      WHERE d.job_id=$2
    )
    SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS revision,
      jsonb_build_object('taskId',t.task_id,'attemptId',a.id,'candidateId',b.id,'candidateHash',b.result->>'candidateHash',
        'reviewCount',t.review_count,'revision',t.revision) || CASE WHEN j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true' THEN '{"sourceOnly":true}'::jsonb ELSE '{}'::jsonb END || CASE WHEN a.failure->>'code'='SECTION_MODEL_EMPTY_RESPONSE' THEN '{"variant":"empty-completed"}'::jsonb ELSE '{}'::jsonb END || CASE WHEN r.status='blocked' THEN jsonb_build_object('publishedSingle',jsonb_build_object(
        'taskId',t.task_id,'ownerId',r.owner_id,'draftId',visible.draft_id,'visualId',visible.id))
        ELSE '{}'::jsonb END AS binding
    FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
    JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
    JOIN pd_section_agent_attempts b ON b.id=t.candidate_id AND b.task_id=t.task_id AND b.revision=t.revision
    JOIN pd_section_agent_runs br ON br.job_id=b.job_id AND br.project_id=r.project_id
    JOIN pd_section_agent_attempts a ON a.job_id=r.job_id AND a.task_id=t.task_id AND a.revision=t.revision
    LEFT JOIN LATERAL (
      SELECT v.id,v.draft_id,v.created_at FROM workflow_visuals v
      WHERE r.status='blocked' AND v.project_id=r.project_id ORDER BY v.version DESC LIMIT 1
    ) visible ON true
    WHERE r.project_id=$1 AND r.job_id=$2 AND r.continuation_id IS NOT DISTINCT FROM $5::uuid
      AND j.kind='workflow' AND ((r.status='partial' AND j.status='partial') OR (
        r.status='blocked' AND j.status='failed' AND j.payload->>'sectionAgents'='true'
        AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true'
        AND j.payload->>'policyResearch'='false' AND t.research_count=2 AND t.review_count=2 AND t.revision=1
        AND j.payload#>'{publishedReview,blockIds}'=jsonb_build_array(t.task_id)
        AND j.payload#>>'{publishedReview,draftId}'=visible.draft_id::text
        AND j.payload->>'baseDraftId'=visible.draft_id::text
        AND j.payload#>>'{researchPlan,publicationReview,draftId}'=visible.draft_id::text
        AND j.payload#>>'{researchPlan,publicationReview,round}'=j.request_id
        AND j.payload->>'requestId'=j.request_id
        AND visible.created_at<=j.created_at
        AND EXISTS(SELECT 1 FROM workflow_drafts d WHERE d.id=visible.draft_id AND d.project_id=r.project_id
          AND d.outline_version=r.outline_version AND d.input_hash=j.payload->>'outlineInputHash'
          AND d.document#>>'{research,reviewStatus}'='approved')
        AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks x WHERE x.job_id=r.job_id AND x.task_id<>t.task_id)
      ))
      AND (j.payload->>'generatePresentation'='true' OR (
        j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true'
        AND NOT (j.payload ?| array['generatePresentation','publicResearch','automaticPublicResearch','publicEvidence'])
        AND j.payload->>'policyResearch'='false' AND b.job_id=r.job_id AND (
          (t.research_count=1 AND t.review_count=1) OR (
            t.research_count=2 AND t.review_count=2 AND t.revision=1
            AND a.failure->>'code'='SECTION_MODEL_OUTPUT_LIMIT'
            AND a.receipt->>'turnOutcome'='max-tokens'
            AND b.finished_at<=a.started_at AND b.receipt->>'scope'='section-agent'
            AND b.receipt->>'role'='research' AND b.receipt->>'attemptId'=b.id::text
            AND b.receipt->>'sessionId'='section-research-'||b.id::text
            AND b.receipt->>'requestedPolicyRevision'=r.policy_revision::text
            AND b.receipt->>'outcome'='completed' AND b.receipt->>'turnOutcome'='completed'
            AND b.receipt#>>'{parent,status}'='recorded' AND b.receipt#>'{parent,requests,0}' IS NOT NULL
            AND b.receipt#>'{calls,0}' IS NOT NULL
            AND a.receipt->>'sessionId'='section-review-'||a.id::text AND a.receipt#>'{calls,0}' IS NOT NULL
            AND (SELECT count(*) FROM pd_section_agent_attempts prior_chain_size
                 WHERE prior_chain_size.job_id=r.job_id AND prior_chain_size.task_id=t.task_id)=4
            AND EXISTS (
              SELECT 1 FROM pd_section_agent_attempts previous_candidate
              JOIN pd_section_agent_attempts previous_review ON previous_review.job_id=previous_candidate.job_id
                AND previous_review.task_id=previous_candidate.task_id AND previous_review.revision=previous_candidate.revision
              WHERE previous_candidate.job_id=r.job_id AND previous_candidate.task_id=t.task_id
                AND previous_candidate.revision=0 AND previous_candidate.role='research' AND previous_candidate.state='saved'
                AND previous_candidate.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
                AND previous_candidate.result->>'candidateHash'<>b.result->>'candidateHash'
                AND previous_candidate.finished_at<=previous_review.started_at
                AND previous_candidate.receipt->>'scope'='section-agent' AND previous_candidate.receipt->>'role'='research'
                AND previous_candidate.receipt->>'attemptId'=previous_candidate.id::text
                AND previous_candidate.receipt->>'sessionId'='section-research-'||previous_candidate.id::text
                AND previous_candidate.receipt->>'requestedPolicyRevision'=r.policy_revision::text
                AND previous_candidate.receipt->>'outcome'='completed' AND previous_candidate.receipt->>'turnOutcome'='completed'
                AND previous_candidate.receipt#>>'{parent,status}'='recorded'
                AND previous_candidate.receipt#>'{parent,requests,0}' IS NOT NULL AND previous_candidate.receipt#>'{calls,0}' IS NOT NULL
                AND previous_review.role='review' AND previous_review.state='saved'
                AND previous_review.result->>'decision'='revise' AND previous_review.result->>'modelDecision'='revise'
                AND previous_review.result->'modelIssues'=previous_review.result->'issues'
                AND to_jsonb(t.feedback)=previous_review.result->'issues'
                AND previous_review.finished_at<=b.started_at
                AND previous_review.receipt->>'scope'='section-agent' AND previous_review.receipt->>'role'='review'
                AND previous_review.receipt->>'attemptId'=previous_review.id::text
                AND previous_review.receipt->>'sessionId'='section-review-'||previous_review.id::text
                AND previous_review.receipt->>'requestedPolicyRevision'=r.policy_revision::text
                AND previous_review.receipt->>'outcome'='completed' AND previous_review.receipt->>'turnOutcome'='completed'
                AND previous_review.receipt#>>'{parent,status}'='recorded'
                AND previous_review.receipt#>'{parent,requests,0}' IS NOT NULL AND previous_review.receipt#>'{calls,0}' IS NOT NULL
            )
          )
        )
      )) AND j.payload#>'{sectionRecovery,outputLimitReview}' IS NULL
      AND t.state='blocked' AND t.block_reason='review_failed' AND t.review_count>0 AND t.review_count<$4
      AND t.review_id IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
      AND t.authorized_review_revision IS NULL
      AND b.role='research' AND b.state='saved' AND b.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
      AND a.role='review' AND a.state='failed' AND a.result IS NULL AND a.finished_at IS NOT NULL
      AND a.failure->>'uncertain'='false'
      AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='review' AND a.receipt->>'attemptId'=a.id::text
      AND a.receipt->>'outcome'='failed' AND (
        a.failure->>'code'='SECTION_MODEL_OUTPUT_LIMIT' AND a.receipt->>'turnOutcome'='max-tokens'
        OR (a.failure->>'code'='SECTION_MODEL_EMPTY_RESPONSE' AND a.receipt->>'turnOutcome'='completed'
          AND j.payload->>'projectSourceOnly'='true' AND j.payload->>'sectionResearchOnly'='true'
          AND j.payload->>'researchEditorialScope'='true' AND j.payload->>'continueUntouchedDependencies'='true'
          AND j.payload#>'{sectionRecovery,closureFrontier,taskIds}' @> jsonb_build_array(t.task_id)
          AND j.payload#>>'{sectionRecovery,jobId}'=r.resume_from::text
          AND r.status='partial' AND j.status='partial' AND b.finished_at<=a.started_at AND t.research_count=1 AND t.review_count=1 AND t.revision=0
          AND b.job_id=r.job_id AND b.receipt->>'scope'='section-agent' AND b.receipt->>'role'='research'
          AND b.receipt->>'outcome'='completed' AND b.receipt->>'turnOutcome'='completed'
          AND b.receipt->>'attemptId'=b.id::text AND b.receipt->>'sessionId'='section-research-'||b.id::text
          AND b.receipt->>'requestedPolicyRevision'=r.policy_revision::text
          AND b.receipt#>>'{parent,status}'='recorded' AND b.receipt#>'{parent,requests,0}' IS NOT NULL AND b.receipt#>'{calls,0}' IS NOT NULL
          AND a.receipt->>'sessionId'='section-review-'||a.id::text AND a.receipt#>'{calls,0}' IS NOT NULL
          AND EXISTS (SELECT 1 FROM pd_dossier_tasks f WHERE f.project_id=r.project_id AND f.job_id=r.job_id
             AND f.payload->>'recoveryOfJobId'=r.resume_from::text AND f.payload#>>'{researchEditorialScope,researchJobId}'=r.resume_from::text)
          AND NOT EXISTS (SELECT 1 FROM pd_section_agent_attempts prior WHERE prior.job_id=r.job_id AND prior.task_id=t.task_id AND prior.id NOT IN (a.id,b.id))
          AND r.job_id=(SELECT other.job_id FROM pd_section_agent_runs other JOIN jobs ordered ON ordered.id=other.job_id AND ordered.project_id=other.project_id
            WHERE other.project_id=r.project_id AND other.job_id IS DISTINCT FROM $5::uuid ORDER BY ordered.created_at DESC,ordered.id DESC LIMIT 1)
        )
        OR a.failure->>'code'='SECTION_MODEL_EMPTY_RESPONSE' AND a.receipt->>'turnOutcome'='completed'
         AND j.payload->>'generatePresentation'='true' AND j.payload->>'continueUntouchedDependencies'='true'
         AND b.job_id=r.job_id AND b.finished_at<=a.started_at AND t.research_count BETWEEN 1 AND 3 AND t.review_count=$4-1
         AND b.receipt->>'outcome'='completed' AND b.receipt->>'scope'='section-agent'
         AND b.receipt->>'attemptId'=b.id::text AND b.receipt->>'sessionId'='section-research-'||b.id::text
         AND b.receipt->>'requestedPolicyRevision'=r.policy_revision::text
         AND a.receipt->>'sessionId'='section-review-'||a.id::text AND a.receipt#>'{calls,0}' IS NOT NULL
         AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks peer WHERE peer.job_id=r.job_id AND peer.task_id<>t.task_id AND peer.state<>'approved')
      )
      AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text
      AND a.receipt#>>'{parent,status}'='recorded'
      AND jsonb_array_length(CASE WHEN jsonb_typeof(a.receipt#>'{parent,requests}')='array' THEN a.receipt#>'{parent,requests}' ELSE '[]'::jsonb END)>0
      AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks other WHERE other.job_id=r.job_id AND other.task_id<>t.task_id AND other.state<>'approved'
        -- In a terminal, project-only batch the store copies every other task
        -- as-is and admits one review only. A frozen sibling can stay blocked.
        AND NOT ((r.status='partial' AND j.status='partial'
          AND j.payload->>'projectSourceOnly' IS NOT DISTINCT FROM 'true' AND j.payload->>'sectionResearchOnly' IS NOT DISTINCT FROM 'true'
          AND NOT (j.payload ? 'publishedReview') AND other.state='blocked'
          AND (other.block_reason IN ('research_failed','review_failed','retry_limit','review','scope_conflict','dependency')) IS TRUE)
          OR (((j.payload->>'projectSourceOnly' IS NOT DISTINCT FROM 'true' AND j.payload->>'sectionResearchOnly' IS NOT DISTINCT FROM 'true')
           OR (j.payload->>'generatePresentation' IS NOT DISTINCT FROM 'true' AND a.failure->>'code'='SECTION_MODEL_OUTPUT_LIMIT'
               AND a.receipt->>'turnOutcome'='max-tokens' AND other.revision=0
               AND cardinality(other.feedback)=0 AND cardinality(other.feedback_hashes)=0
               AND other.repair_attempt_id IS NULL AND other.repair_reply_attempt_id IS NULL
               AND other.scope_review_attempt_id IS NULL AND other.final_grounding_replay_attempt_id IS NULL
               AND other.authorized_review_revision IS NULL AND other.authorized_revision_replay_attempt_id IS NULL
               AND other.review_replay_attempt_id IS NULL AND b.job_id=r.job_id
               AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts touch WHERE touch.job_id=r.job_id AND touch.task_id=other.task_id)))
          AND other.state='blocked' AND other.block_reason IS NOT DISTINCT FROM 'dependency'
          AND other.research_count=0 AND other.review_count=0 AND other.candidate_id IS NULL AND other.review_id IS NULL
          AND EXISTS(SELECT 1 FROM descendants d WHERE d.task_id=other.task_id))))
      AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts newer WHERE newer.job_id=r.job_id AND newer.task_id=t.task_id AND newer.started_at>a.started_at)
  `,[projectId,jobId,taskId,maxAttempts,continuationId])
  return rows.length===1?rows[0]:null
}

export function compactOutputLimitedReview(prompt,variant){
  const marker='\n任务数据：', index=prompt.lastIndexOf(marker)
  if(index<0)throw Error('审核提示缺少已冻结的任务数据。')
  const context=variant==='empty-completed'?'上次调用已结束，但未返回审核结果。':'上次输出达到长度上限。'
  const rule='\n'+context+'逐项审核全部原结论及原证据，在最终 JSON 里只写影响结论或证据的实际问题。通过且无问题时 issues 必须为空。每个问题只给精确 target、可唯一定位的最短原句和一句理由；有直接证据才附原编号。不要重述任务、证据表或思考过程；同一字段的同一问题不重复，但不得遗漏任何实际问题。先确保 JSON 完整闭合。'
  return prompt.slice(0,index)+rule+prompt.slice(index)
}

export function bindOutputReviewAmendment(row, scope) {
 const finding=row.candidate?.finding, issues=row.review?.issueDetails
 if(!Array.isArray(issues)||issues.length!==1||!Array.isArray(finding?.conclusions)||scope.targets?.length!==1||
    scope.allowAnswer!==false||scope.gapTargets?.length||scope.allowAppendGaps||scope.allowOriginalRead)return false
 const i=issues[0], original=i?.original
 if(!/^finding[.]conclusions\[\d+\]$/u.test(i?.target??'')||typeof original!=='string'||!original||finding.answer?.includes(original))return false
 const hits=finding.conclusions.flatMap((c,index)=>typeof c?.text==='string'&&c.text.includes(original)?[index]:[])
 return hits.length===1&&hits[0]===scope.targets[0]
}

export async function readOutputReviewAmendment(db, projectId, jobId, taskId, maxAttempts, {sourceOnlyEmpty=false}={}) {
 const {rows}=await db.query(`
   SELECT j.id,j.payload,r.policy_revision AS revision,r.resume_from AS "parentId",
    j.payload#>'{sectionRecovery,outputLimitReview}' AS "outputGrant",
    t.task_id AS "taskId",t.revision AS "sourceRevision",t.candidate_id AS "sourceCandidateId",
    t.review_id AS "reviewAttemptId",a.result AS candidate,v.result AS review
   FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   JOIN jobs prior ON prior.id=r.resume_from AND prior.project_id=r.project_id AND prior.policy_snapshot=j.policy_snapshot
   JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
   JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.revision=t.revision
     AND a.job_id=prior.id AND a.role='research' AND a.state='saved'
   JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=r.job_id AND v.task_id=t.task_id AND v.revision=t.revision
     AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL
   WHERE r.project_id=$1 AND r.job_id=$2 AND r.continuation_id IS NULL AND r.status='partial' AND j.status='partial' AND j.kind='workflow'
    AND j.payload->>'retryOutputLimitedReviewTask'=t.task_id AND j.payload#>>'{sectionRecovery,jobId}'=prior.id::text
    AND t.state='blocked' AND t.block_reason='review' AND t.research_count=1 AND t.review_count=2 AND t.review_count<$4
    AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
    AND v.result->>'modelDecision'='revise' AND v.result->>'decision'='revise'
    AND v.result->'modelIssues'=v.result->'issues' AND to_jsonb(t.feedback)=v.result->'issues'
    AND v.receipt->>'scope'='section-agent' AND v.receipt->>'role'='review' AND v.receipt->>'outcome'='completed'
    AND v.receipt->>'turnOutcome'='completed' AND v.receipt->>'attemptId'=v.id::text AND v.receipt->>'sessionId'='section-review-'||v.id::text
    AND v.receipt->>'requestedPolicyRevision'=r.policy_revision::text AND v.receipt#>'{parent,requests,0}' IS NOT NULL AND v.receipt#>'{calls,0}' IS NOT NULL
    AND (SELECT count(*) FROM pd_section_agent_attempts x WHERE x.job_id=r.job_id)=1
    AND (
     (NOT $5::boolean AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks x WHERE x.job_id=r.job_id AND x.task_id<>t.task_id AND x.state<>'approved'))
     OR ($5::boolean AND j.payload->>'researchEditorialScope'='true' AND j.payload->>'projectSourceOnly'='true'
      AND j.payload->>'sectionResearchOnly'='true' AND j.payload->>'policyResearch'='false'
      AND NOT (j.payload ?| array['generatePresentation','publicResearch','automaticPublicResearch','publicEvidence','publishedReview'])
      AND j.payload#>>'{sectionRecovery,outputLimitReview,variant}'='empty-completed'
      AND j.payload#>>'{sectionRecovery,outputLimitReview,sourceOnly}'='true'
      AND t.revision=0 AND a.finished_at<=v.started_at AND v.receipt#>>'{parent,status}'='recorded'
      AND nullif(v.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND nullif(v.receipt#>>'{actualRoute,model}','') IS NOT NULL
      AND EXISTS(SELECT 1 FROM pd_section_agent_runs prev WHERE prev.job_id=prior.id AND prev.project_id=r.project_id
       AND prev.continuation_id=r.job_id AND prev.owner_id=r.owner_id AND prev.outline_version=r.outline_version
       AND prev.policy_revision=r.policy_revision AND prev.plan_hash=r.plan_hash AND prev.input_hash=r.input_hash)
      AND NOT EXISTS(SELECT 1 FROM
       (SELECT * FROM pd_section_agent_tasks WHERE job_id=r.job_id AND task_id<>t.task_id) current_peer
       FULL JOIN (SELECT * FROM pd_section_agent_tasks WHERE job_id=prior.id AND task_id<>t.task_id) frozen_peer USING(task_id)
       WHERE current_peer.state NOT IN ('approved','blocked') OR current_peer.task_id IS NULL OR frozen_peer.task_id IS NULL
         OR (to_jsonb(current_peer)-'job_id') IS DISTINCT FROM (to_jsonb(frozen_peer)-'job_id'))
     ))
 `,[projectId,jobId,taskId,maxAttempts,sourceOnlyEmpty])
 if(rows.length!==1)return null
 const [row]=rows, grant=row.outputGrant
 if(!grant?.authorizedBy||grant.taskId!==row.taskId||grant.candidateId!==row.sourceCandidateId||
    grant.candidateHash!==row.candidate?.candidateHash||grant.revision!==row.sourceRevision||grant.reviewCount!==1||
    (sourceOnlyEmpty&&(grant.sourceOnly!==true||grant.variant!=='empty-completed'||grant.attemptId===row.reviewAttemptId)))return null
 const old=await readOutputLimitedReview(db,projectId,row.parentId,taskId,maxAttempts,jobId)
 if(!old||Object.keys(old.binding).some(k=>old.binding[k]!==grant[k]))return null
 return row
}

export function quoteOnlyReviewPacket(prompt){
 const marker='\n任务数据：', at=prompt.lastIndexOf(marker)
 if(at<0)throw Error('独立审核缺少冻结数据。')
 const data=JSON.parse(prompt.slice(at+marker.length))
 if(!Array.isArray(data.evidence))throw Error('独立审核缺少冻结引文表。')
 data.evidence=data.evidence.map(e=>e?.kind==='content'&&typeof e.quote==='string'&&e.quote.trim()?{...e,summary:e.quote}:e)
 return prompt.slice(0,at)+marker+JSON.stringify(data)
}

// Exception only for the next business review after one recorded native output-limit retry and its one fully saved focused amendment.
export async function readOutputReviewConsistency(db,projectId,jobId,taskId,maxAttempts){
 const {rows}=await db.query(`
 SELECT j.id,j.payload,r.policy_revision AS revision,
  t.task_id AS "taskId",t.revision AS "sourceRevision",t.candidate_id AS "sourceCandidateId",
  t.review_id AS "reviewAttemptId",a.result AS candidate,v.result AS review, prior.id AS "priorJobId"
 FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
 JOIN pd_section_agent_runs pr ON pr.job_id=r.resume_from AND pr.project_id=r.project_id AND pr.continuation_id=r.job_id
  AND pr.owner_id=r.owner_id AND pr.policy_revision=r.policy_revision AND pr.plan_hash=r.plan_hash
 JOIN jobs prior ON prior.id=pr.job_id AND prior.policy_snapshot=j.policy_snapshot
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_tasks old ON old.job_id=pr.job_id AND old.task_id=t.task_id AND old.revision=t.revision-1
  AND old.state='blocked' AND old.block_reason='review' AND old.research_count=1 AND old.review_count=$4-1
 JOIN pd_section_agent_attempts oldr ON oldr.id=old.review_id AND oldr.job_id=pr.job_id AND oldr.task_id=t.task_id
  AND oldr.role='review' AND oldr.state='saved' AND oldr.result->>'decision'='revise'
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=r.job_id AND a.task_id=t.task_id AND a.revision=t.revision
  AND a.role='research' AND a.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=r.job_id AND v.task_id=t.task_id AND v.revision=t.revision
  AND v.role='review' AND v.state='saved' AND v.finished_at IS NOT NULL
 WHERE r.project_id=$1 AND r.job_id=$2 AND r.status='partial' AND r.continuation_id IS NULL AND j.status='partial' AND j.kind='workflow'
  AND t.state='blocked' AND t.block_reason='retry_limit' AND t.research_count=2 AND t.review_count=$4
  AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
  AND prior.payload#>>'{sectionRecovery,outputLimitReview,taskId}'=t.task_id
  AND j.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceResearchCount}'='1'
  AND j.payload#>>'{sectionRecovery,authorizedReviewRevision,reviewAttemptId}'=oldr.id::text
  AND j.payload#>>'{sectionRecovery,authorizedReviewRevision,sourceCandidateId}'=old.candidate_id::text
  AND j.payload#>>'{sectionRecovery,authorizedReviewRevision,taskId}'=t.task_id
  AND a.finished_at<=v.started_at
  AND a.receipt#>>'{authorizedReviewRevision,reviewAttemptId}'=oldr.id::text
  AND a.receipt#>>'{authorizedReviewRevision,promptHash}' ~ '^[a-f0-9]{64}$'
  AND a.receipt#>>'{authorizedReviewRevision,responseHash}' ~ '^[a-f0-9]{64}$'
  AND v.result->>'decision'='revise' AND v.result->>'modelDecision'='revise' AND v.result->'modelIssues'=v.result->'issues' AND to_jsonb(t.feedback)=v.result->'issues'
  AND NOT EXISTS(SELECT 1 FROM (VALUES(a.id,a.role,a.receipt),(v.id,v.role,v.receipt)) e(id,role,receipt)
    WHERE e.receipt->>'attemptId' IS DISTINCT FROM e.id::text OR e.receipt->>'scope' IS DISTINCT FROM 'section-agent'
     OR e.receipt->>'role' IS DISTINCT FROM e.role OR e.receipt->>'outcome' IS DISTINCT FROM 'completed'
     OR e.receipt->>'sessionId' IS DISTINCT FROM ('section-'||e.role||'-'||e.id::text)
     OR e.receipt->>'requestedPolicyRevision' IS DISTINCT FROM r.policy_revision::text
     OR e.receipt#>'{parent,requests,0}' IS NULL OR e.receipt#>'{calls,0}' IS NULL)
  AND (SELECT count(*) FROM pd_section_agent_attempts x WHERE x.job_id=r.job_id)=2
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks x WHERE x.job_id=r.job_id AND x.task_id<>t.task_id AND x.state<>'approved')
 `,[projectId,jobId,taskId,maxAttempts])
 return rows.length===1?rows[0]:null
}

export function normalizeEchoedOriginalMetadata(raw, originals, decode) {
 if(typeof raw!=='string'||Buffer.byteLength(raw)>240000||!originals?.length)return raw
 let body
 try{body=decode(raw)}catch{return raw}
 if(!Array.isArray(body?.materials)||!body.materials.length)return raw
 const fields=new Set(['materialId','quote','summary','pages','startLine','endLine','index','kind','locator','filename','contentHash'])
 let changed=false
 const materials=[]
 for(const m of body.materials){
  if(!m||Array.isArray(m)||Object.keys(m).some(k=>!fields.has(k)))return raw
  const {filename,contentHash,...rest}=m
  if(Object.hasOwn(m,'filename')||Object.hasOwn(m,'contentHash')){
   const source=originals.find(x=>x.sourceId===m.materialId)
   if(!source||typeof filename!=='string'||filename!==source.name||!/^[a-f0-9]{64}$/u.test(contentHash??'')||contentHash!==source.sha256)return raw
   changed=true
  }
  materials.push(rest)
 }
 return changed?JSON.stringify({...body,materials}):raw
}

// Only trusted persisted selection may freeze the original round when preparing
// a one-section retry. The enclosing queue still uses its new request ID.
export function bindSinglePublishedRetryPreparation(prior, proof, request, ownerId) {
 const selected=prior?.publishedReview, plan=prior?.researchPlan, task=proof?.taskId
 if(!task||proof.ownerId!==ownerId||!ownerId||!proof.visualId||!proof.draftId||
   !request||Object.hasOwn(request,'publishedReview')||request.retryOutputLimitedReviewTask!==task||
   request.projectSourceOnly!==true||request.sectionResearchOnly!==true||
   prior.sectionAgents!==true||prior.sectionResearchOnly!==true||prior.projectSourceOnly!==true||prior.policyResearch!==false||
   ['generatePresentation','publicResearch','automaticPublicResearch','publicEvidence'].some(k=>Object.hasOwn(prior,k))||
   !Array.isArray(selected?.blockIds)||selected.blockIds.length!==1||selected.blockIds[0]!==task||
   selected.draftId!==proof.draftId||prior.baseDraftId!==proof.draftId||
   plan?.publicationReview?.draftId!==proof.draftId||typeof prior.requestId!=='string'||!prior.requestId||
   plan.publicationReview.round!==prior.requestId||!Array.isArray(plan.tasks)||plan.tasks.length!==1||
   plan.tasks[0]?.id!==task||plan.tasks[0]?.publishedSection?.draftId!==proof.draftId)return null
 return {...request,publishedReview:{draftId:proof.draftId,blockIds:[task]},requestId:prior.requestId}
}
