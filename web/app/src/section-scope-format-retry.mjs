import {isDeepStrictEqual} from 'node:util'
export async function readScopeFormatRetry(db,projectId,jobId,taskId,maxAttempts,continuationId=null){
 const {rows}=await db.query(`WITH RECURSIVE descendants(task_id) AS (
 SELECT $3::text
 UNION
 SELECT d.task_id FROM pd_section_agent_tasks d JOIN descendants p ON p.task_id=ANY(d.dependencies) WHERE d.job_id=$2
)
SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS revision,
 jsonb_build_object('taskId',t.task_id,'revision',t.revision,'researchCount',t.research_count,'reviewCount',t.review_count,
 'candidateId',c.id,'candidateHash',c.result->>'candidateHash','originalReviewId',o.id,'failedScopeId',a.id,
 'scopeHash',a.receipt#>>'{scopeReview,scopeHash}','failedResponseHash',a.receipt#>>'{scopeReview,decisionResponseHash}') AS binding
FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
JOIN pd_section_agent_attempts c ON c.job_id=r.job_id AND c.id=t.candidate_id AND c.task_id=t.task_id AND c.revision=t.revision AND c.role='research' AND c.state='saved'
JOIN pd_section_agent_attempts o ON o.job_id=r.job_id AND o.id=t.review_id AND o.id=t.scope_review_attempt_id AND o.task_id=t.task_id AND o.revision=t.revision AND o.role='review' AND o.state='saved'
JOIN pd_section_agent_attempts a ON a.job_id=r.job_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='review' AND a.state='failed'
WHERE r.project_id=$1 AND r.job_id=$2 AND r.continuation_id IS NOT DISTINCT FROM $5::uuid
 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
 AND j.payload->>'generatePresentation'='true'
 AND j.policy_snapshot->>'revision'=r.policy_revision::text
 AND j.payload#>'{sectionRecovery,scopeFormatRetry}' IS NULL
 AND t.state='blocked' AND t.block_reason='scope_review_failed' AND t.review_count=$4-1 AND t.research_count=1
 AND t.repair_attempt_id IS NULL AND t.repair_reply_attempt_id IS NULL AND t.review_replay_attempt_id IS NULL AND t.authorized_review_revision IS NULL
 AND c.result->>'candidateHash' ~ '^[a-f0-9]{64}$' AND c.finished_at<=o.started_at AND o.finished_at<=a.started_at
 AND o.result->>'modelDecision'='pass' AND o.result->'modelIssues'='[]'::jsonb
 AND o.receipt->>'scope'='section-agent' AND o.receipt->>'attemptId'=o.id::text AND o.receipt->>'outcome'='completed'
 AND o.receipt->>'requestedPolicyRevision'=r.policy_revision::text
 AND a.result IS NULL AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'uncertain'='false'
 AND a.failure->>'message'='独立范围复核缺少任务、候选、冻结范围、采用项、缺口或具体原因。'
 AND a.receipt->>'scope'='section-agent' AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'role'='review'
 AND a.receipt->>'sessionId'='section-review-'||a.id::text AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text
 AND a.receipt->>'outcome'='completed' AND a.receipt->>'turnOutcome'='completed' AND a.receipt#>>'{parent,status}'='recorded'
 AND a.receipt#>'{parent,requests,0}' IS NOT NULL AND a.receipt#>'{calls,0}' IS NOT NULL
 AND a.receipt#>>'{scopeReview,sourceJobId}'=j.id::text AND a.receipt#>>'{scopeReview,sourceAttemptId}'=o.id::text
 AND a.receipt#>>'{scopeReview,sourceCandidateId}'=c.id::text AND a.receipt#>>'{scopeReview,sourceCandidateHash}'=c.result->>'candidateHash'
 AND a.receipt#>>'{scopeReview,scopeHash}' ~ '^[a-f0-9]{64}$' AND a.receipt#>>'{scopeReview,decisionResponseHash}' ~ '^[a-f0-9]{64}$'
 AND a.receipt#>'{scopeReview,reply}' IS NULL
 AND (SELECT count(*) FROM pd_section_agent_attempts v WHERE v.job_id=r.job_id AND v.task_id=t.task_id)=3
 AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks u WHERE u.job_id=r.job_id AND u.task_id<>t.task_id AND NOT 
  (u.state='approved' OR (u.state='blocked' AND u.block_reason IS NOT DISTINCT FROM 'dependency' AND u.research_count=0 AND u.review_count=0 AND u.candidate_id IS NULL AND u.review_id IS NULL AND u.task_id IN (SELECT task_id FROM descendants))))`,[projectId,jobId,taskId,maxAttempts,continuationId])
 return rows.length===1?rows[0]:null
}
export function sameScopeFormatInput(old,next,sourceContract){
 // old contract is part of the frozen sourceInputHash; the new one gates the resumed worker.
 // Neither is used as a substitute for the independently frozen research/evidence fields.
 if(sourceContract!==old.sectionContractHash||![sourceContract,next.sectionContractHash].every(h=>/^[a-f0-9]{64}$/u.test(h??'')))return false
 return ['inputFingerprint','publicResearch','automaticPublicResearch','policyResearch','projectSourceOnly','publicEvidence'].every(k=>isDeepStrictEqual(old[k],next[k]))
}
export function sameScopeFormatTask(task,grant,bump=0){
 return task.task_id===grant.taskId&&task.candidate_id===grant.candidateId&&task.revision===grant.revision&&
 task.research_count===grant.researchCount&&task.review_count===grant.reviewCount+bump&&task.scope_review_attempt_id===grant.originalReviewId
}
export function sameScopeFormatGrant(grant,frame){
 const {authorizedBy,...binding}=grant
 return typeof authorizedBy==='string'&&authorizedBy.length>0&&!!frame&&isDeepStrictEqual(binding,frame.binding)
}
