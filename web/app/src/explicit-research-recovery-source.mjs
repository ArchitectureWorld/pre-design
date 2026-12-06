import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {isDeepStrictEqual} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {extractArchivedResearchCard} from './archived-research-envelope.mjs'

const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const blockId=v=>typeof v==='string'&&/^outline-(?:0[1-9]|1[01])-[1-9]\d*$/u.test(v)
export const archivedResearchProofSql=`
WITH RECURSIVE head AS (
 SELECT r.*,j.payload,j.policy_snapshot FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
 WHERE r.job_id=$2 AND r.project_id=$1 AND r.status IN ('partial','blocked') AND r.continuation_id IS NULL
 AND j.kind='workflow' AND j.status IN ('failed','partial')
), ancestry(job_id,resume_from,depth,visited) AS (
 SELECT job_id,resume_from,0,ARRAY[job_id] FROM head
 UNION ALL
 SELECT x.job_id,x.resume_from,n.depth+1,n.visited||x.job_id FROM ancestry n JOIN pd_section_agent_runs x ON x.job_id=n.resume_from
 JOIN head h ON x.project_id=h.project_id AND x.owner_id=h.owner_id AND x.outline_version=h.outline_version
  AND x.policy_revision=h.policy_revision AND x.plan_hash=h.plan_hash
 WHERE n.depth<32 AND NOT x.job_id=ANY(n.visited)
)
SELECT h.job_id AS id,h.payload,h.project_id AS "projectId",h.policy_revision AS revision,h.policy_snapshot AS "policySnapshot",
 t.task_id AS "taskId",t.revision AS "taskRevision",t.spec,t.feedback,t.research_count AS "researchCount",t.review_count AS "reviewCount",
 q.id AS "candidateId",q.result->>'candidateHash' AS "candidateHash",q.result->'finding' AS "previousFinding",
 v.id AS "reviewId",a.id AS "attemptId",a.job_id AS "sourceJobId",a.receipt,a.failure
FROM head h JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.task_id=$3
JOIN ancestry s ON true JOIN pd_section_agent_attempts a ON a.job_id=s.job_id AND a.task_id=t.task_id AND a.revision=t.revision
JOIN jobs origin ON origin.id=a.job_id AND origin.project_id=h.project_id AND origin.policy_snapshot=h.policy_snapshot
JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.role='review' AND v.state='saved'
 AND v.task_id=t.task_id AND v.revision=t.revision-1 AND v.job_id IN(SELECT job_id FROM ancestry)
JOIN pd_section_agent_attempts q ON q.id=t.candidate_id AND q.role='research' AND q.state='saved'
 AND q.task_id=t.task_id AND q.revision=v.revision AND q.job_id IN(SELECT job_id FROM ancestry)
WHERE t.state='blocked' AND t.block_reason='research_failed' AND t.research_count=3 AND t.review_count=2
 AND t.authorized_review_revision IS NULL AND v.result->>'decision'='revise' AND v.result->>'modelDecision'='revise'
 AND v.result->'issues'=v.result->'modelIssues' AND to_jsonb(t.feedback)=v.result->'issues'
 AND q.result#>>'{finding,taskId}'=t.task_id
 AND a.role='research' AND a.state='failed' AND a.result IS NULL AND a.failure->>'uncertain'='false'
 AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'message'='逐节模型须返回完整 JSON。'
 AND a.failure->>'promptHash'~'^[a-f0-9]{64}$' AND a.failure->>'responseHash'~'^[a-f0-9]{64}$'
 AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research' AND a.receipt->>'outcome'='completed'
 AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'sessionId'='section-research-'||a.id::text
 AND a.receipt->>'requestedPolicyRevision'=h.policy_revision::text AND NOT(a.receipt?'formatRetry')
 AND jsonb_array_length(coalesce(a.receipt->'calculations','[]'::jsonb))=0
 AND a.receipt#>'{parent,requests,0}' IS NOT NULL AND a.receipt#>'{calls,0}' IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM ancestry newer LEFT JOIN pd_section_agent_tasks nt ON nt.job_id=newer.job_id AND nt.task_id=t.task_id
  WHERE newer.depth<=s.depth AND (nt.spec IS DISTINCT FROM t.spec OR nt.dependencies IS DISTINCT FROM t.dependencies
   OR nt.feedback IS DISTINCT FROM t.feedback OR nt.feedback_hashes IS DISTINCT FROM t.feedback_hashes
   OR nt.candidate_id IS DISTINCT FROM t.candidate_id OR nt.review_id IS DISTINCT FROM t.review_id
   OR nt.research_count IS DISTINCT FROM t.research_count OR nt.review_count IS DISTINCT FROM t.review_count OR nt.revision IS DISTINCT FROM t.revision
   OR nt.state IS DISTINCT FROM t.state OR nt.block_reason IS DISTINCT FROM t.block_reason OR nt.authorized_review_revision IS NOT NULL
   OR EXISTS(SELECT 1 FROM pd_section_agent_attempts later WHERE later.job_id=newer.job_id AND later.task_id=t.task_id
    AND later.revision=t.revision AND later.id<>a.id)))
ORDER BY a.id LIMIT 2`

// Completes a read-only preflight; only the server constructs a durable grant.
export function prepareArchivedResearchGrant(row,archive,{hashValue=digest}={}){
 const proof=archive?.proof, native=row?.receipt
 if(!row||!native||!proof||row.researchCount!==3||row.reviewCount!==2||!blockId(row.taskId)||
  !hash(row.candidateHash)||!Array.isArray(row.feedback)||!row.feedback.length||
  row.failure?.code!=='SECTION_INVALID'||row.failure.uncertain!==false||row.failure.message!=='逐节模型须返回完整 JSON。'||
  native.scope!=='section-agent'||native.role!=='research'||native.outcome!=='completed'||native.attemptId!==row.attemptId||
  native.sessionId!=='section-research-'+row.attemptId||native.requestedPolicyRevision!==row.revision||
  !Array.isArray(native.parent?.requests)||!native.parent.requests.length||!Array.isArray(native.calls)||!native.calls.length||
  native.calculations?.length||native.formatRetry||!isDeepStrictEqual(archive.execution,native)||
  proof.attemptId!==row.attemptId||proof.role!=='research'||proof.sessionId!==native.sessionId||
  proof.projectId!==row.projectId||proof.policyRevision!==row.revision||
  ![proof.promptHash,proof.responseHash,proof.transcriptHash].every(hash)||
  proof.promptHash!==row.failure.promptHash||proof.responseHash!==row.failure.responseHash||
  typeof archive.prompt!=='string'||typeof archive.response!=='string'||hashValue(archive.prompt)!==proof.promptHash||
  hashValue(archive.response)!==proof.responseHash)return null
 const item=extractArchivedResearchCard(archive.response,row.taskId)
 if(!item)return null
 const marker='\n任务数据：', offset=archive.prompt.lastIndexOf(marker)
 if(offset<0)return null
 let frame,card
 try{frame=JSON.parse(archive.prompt.slice(offset+marker.length));card=JSON.parse(item.text)}catch{return null}
 if(!frame||!isDeepStrictEqual(row.spec,frame.task)||!isDeepStrictEqual(row.feedback,frame.feedback)||
  !isDeepStrictEqual(frame.previousCandidate,{candidateHash:row.candidateHash,finding:row.previousFinding})||
  !Array.isArray(frame.evidence)||!Array.isArray(frame.approvedDependencies)||
  [card.materials,card.policySources,card.externalSources].some(rows=>rows.length))return null
 return {taskId:row.taskId,attemptId:row.attemptId,jobId:row.sourceJobId,revision:row.taskRevision,proof,start:item.start,end:item.end,
  envelopeHash:hashValue(item.text),candidateId:row.candidateId,candidateHash:row.candidateHash,reviewId:row.reviewId}
}

export async function proveRequestedArchivedResearch(db,workers,project,checkpointJobId,taskId){
 if(!blockId(taskId)||typeof workers?.replaySectionAttempt!=='function')return null
 const {rows}=await db.query(archivedResearchProofSql,[project.id,checkpointJobId,taskId])
 if(rows.length!==1)return null
 const [row]=rows
 if(row.id!==checkpointJobId||row.projectId!==project.id||row.taskId!==taskId||row.policySnapshot?.revision!==row.revision||
  !(await checkArchivedResearchLineage(db,project.id,checkpointJobId,row.sourceJobId)))return null
 let archive
 try{archive=await workers.replaySectionAttempt(project,{attemptId:row.attemptId,role:'research',sessionId:row.receipt.sessionId,
  policyRevision:row.revision,policySnapshot:row.policySnapshot,expectedExecution:row.receipt})}catch{return null}
 const grant=prepareArchivedResearchGrant(row,archive)
 return grant?{id:row.id,payload:row.payload,revision:row.revision,policySnapshot:row.policySnapshot,archivedResearchEnvelope:grant}:null
}

// Read-only selector for a future, separately authorized one-review job.
// No model invocation, approval, task mutation or reservation is performed here.
export async function selectArchivedResearchAwaitingReview(db,projectId,checkpointJobId,taskId){
 if(!blockId(taskId))return null
 const {rows}=await db.query(`SELECT j.id AS "jobId",r.policy_revision AS "policyRevision",t.task_id AS "taskId",
 t.revision,t.candidate_id AS "candidateId",a.result->>'candidateHash' AS "candidateHash",t.research_count AS "researchCount",
 t.review_count AS "reviewCount",a.receipt,j.payload#>'{sectionRecovery,archivedResearchEnvelope}' AS grant
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status='partial'
 AND r.status='partial' AND r.continuation_id IS NULL AND t.state='awaiting_review' AND t.review_id IS NULL
 AND t.research_count=3 AND t.review_count=2 AND a.job_id=j.id AND a.task_id=t.task_id AND a.revision=t.revision
 AND a.role='research' AND a.state='saved' AND a.receipt->>'scope'='archived-research-envelope-replay'
 AND a.result#>>'{finding,taskId}'=t.task_id`,[projectId,checkpointJobId,taskId])
 if(rows.length!==1)return null
 const [row]=rows,{receipt,grant}=row
 if(!grant||grant.taskId!==row.taskId||grant.revision!==row.revision||!hash(row.candidateHash)||
   receipt.sourceAttemptId!==grant.attemptId||receipt.sourceJobId!==grant.jobId||receipt.envelopeHash!==grant.envelopeHash||
   receipt.proof?.projectId!==projectId||receipt.proof.policyRevision!==row.policyRevision||
   !isDeepStrictEqual(receipt.proof,grant.proof)||receipt.parent||receipt.calls||receipt.actualRoute)return null
 return {jobId:row.jobId,taskId:row.taskId,revision:row.revision,candidateId:row.candidateId,candidateHash:row.candidateHash,
  remainingIndependentReviews:1,researchCount:row.researchCount,reviewCount:row.reviewCount,policyRevision:row.policyRevision}
}
