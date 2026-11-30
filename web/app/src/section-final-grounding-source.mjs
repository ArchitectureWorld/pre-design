import {isDeepStrictEqual} from 'node:util'
// Three reached terminal, billable research turns. This source only permits an unbilled validation of the last archive.
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value)
const proofFields=['projectId','attemptId','role','sessionId','policyRevision','eventCount','promptHash','responseHash','transcriptHash']
const compact=proof=>Object.fromEntries(proofFields.filter(k=>proof?.[k]!==undefined).map(k=>[k,proof[k]]))
function matches(proof,expected){
 return !!proof&&Object.entries(expected).every(([key,value])=>isDeepStrictEqual(proof[key],value))&&[proof.promptHash,proof.responseHash,proof.transcriptHash].every(hash)
}
function completedResearch(alias){
 return `${alias}.role='research' AND ${alias}.state='failed' AND ${alias}.result IS NULL AND ${alias}.finished_at IS NOT NULL AND ${alias}.failure->>'uncertain'='false'
  AND ${alias}.receipt->>'scope'='section-agent' AND ${alias}.receipt->>'role'='research' AND ${alias}.receipt->>'outcome'='completed'
  AND ${alias}.receipt->>'attemptId'=${alias}.id::text AND ${alias}.receipt->>'sessionId'='section-research-'||${alias}.id::text
  AND ${alias}.receipt->>'requestedPolicyRevision'=cur.policy_revision::text AND ${alias}.receipt#>'{parent,requests,0}' IS NOT NULL
  AND ${alias}.receipt#>'{calls,0}' IS NOT NULL AND NULLIF(${alias}.receipt#>>'{actualRoute,model}','') IS NOT NULL
  AND NULLIF(${alias}.receipt#>>'{actualRoute,provider}','') IS NOT NULL`
}
// Count an explicitly resumed, natively aborted call separately from completed grounding turns.
export async function groundingRoleLimit(db,jobId,taskId){
 const {rows:[row]}=await db.query(`WITH RECURSIVE chain AS(
   SELECT job_id,resume_from,project_id,owner_id,plan_hash,policy_revision,outline_version FROM pd_section_agent_runs WHERE job_id=$1
   UNION SELECT r.job_id,r.resume_from,r.project_id,r.owner_id,r.plan_hash,r.policy_revision,r.outline_version FROM chain n
    JOIN pd_section_agent_runs r ON r.job_id=n.resume_from AND r.project_id=n.project_id AND r.owner_id=n.owner_id
    AND r.plan_hash=n.plan_hash AND r.policy_revision=n.policy_revision AND r.outline_version=n.outline_version
 ) SELECT count(DISTINCT a.id)::int AS n FROM chain n JOIN jobs j ON j.id=n.job_id
 JOIN pd_section_agent_attempts a ON a.job_id=n.resume_from AND a.task_id=$2 AND a.id::text=j.payload#>>'{sectionRecovery,stopped,attemptId}'
 WHERE a.state='interrupted' AND a.role='research' AND a.result IS NULL AND j.payload#>>'{sectionRecovery,stopped,reason}'='aborted'
 AND j.payload#>>'{sectionRecovery,stopped,transcriptHash}' ~ '^[a-f0-9]{64}$'`,[jobId,taskId])
 return 3+row.n
}

export async function unusedGroundingPairs(db,projectId,jobId){
 const {rows}=await db.query(`WITH RECURSIVE ancestry AS (
 SELECT job_id,resume_from,project_id,policy_revision,owner_id,plan_hash,outline_version,0 AS depth FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
 UNION ALL SELECT prev.job_id,prev.resume_from,prev.project_id,prev.policy_revision,prev.owner_id,prev.plan_hash,prev.outline_version,n.depth+1
 FROM ancestry n JOIN pd_section_agent_runs prev ON prev.job_id=n.resume_from AND prev.project_id=n.project_id AND prev.policy_revision=n.policy_revision
 AND prev.owner_id=n.owner_id AND prev.plan_hash=n.plan_hash AND prev.outline_version=n.outline_version
 ) SELECT t.task_id AS "taskId",t.research_count,t.repair_attempt_id AS original,t.repair_reply_attempt_id AS second
 FROM pd_section_agent_runs r JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
 JOIN pd_section_agent_attempts b ON b.id=t.repair_reply_attempt_id AND b.job_id IN (SELECT job_id FROM ancestry) AND b.task_id=t.task_id AND b.revision=t.revision
 JOIN pd_section_agent_runs prev ON prev.job_id=b.job_id AND prev.project_id=r.project_id AND prev.policy_revision=r.policy_revision AND prev.plan_hash=r.plan_hash
 WHERE r.project_id=$1 AND r.job_id=$2 AND t.state='blocked' AND t.block_reason='field_repair_failed'
 AND b.state='failed' AND b.failure->>'uncertain'='false' AND b.receipt->>'outcome'='completed' AND b.receipt#>>'{formatRetry,reason}'='grounding'
 AND b.receipt#>>'{formatRetry,sourceAttemptId}'=t.repair_attempt_id::text AND t.research_count>=2
 AND EXISTS(SELECT 1 FROM pd_section_agent_attempts f WHERE f.job_id=t.job_id AND f.task_id=t.task_id
  AND f.role='research' AND f.revision=t.revision AND f.state='failed' AND f.receipt IS NULL AND (f.failure->>'code'='SECTION_REPAIR_SOURCE' OR f.failure->>'code'='SECTION_REPLAY_UNAVAILABLE' AND
    f.failure->>'message'='压缩事务与当前回合、真实模型调用或续接步骤不一致。') AND f.failure->>'uncertain'='false' AND f.started_at>b.started_at)
 AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts f WHERE f.job_id=t.job_id AND f.task_id=t.task_id AND f.receipt IS NOT NULL AND f.id NOT IN (b.id,t.repair_attempt_id))
 AND NOT EXISTS(SELECT 1 FROM ancestry n JOIN pd_section_agent_attempts other ON other.job_id=n.job_id AND other.task_id=t.task_id
  WHERE n.depth<(SELECT depth FROM ancestry WHERE job_id=b.job_id) AND (other.receipt IS NOT NULL OR other.state<>'failed' OR other.failure->>'uncertain' IS DISTINCT FROM 'false'))`,[projectId,jobId])
 const available=[]
 for(const row of rows)if(row.research_count===await groundingRoleLimit(db,jobId,row.taskId)-1)available.push(row)
 return available
}

export async function listFinalGroundingArchives(db,projectId,jobId){
 const {rows}=await db.query(`WITH RECURSIVE lineage AS(
  SELECT job_id,resume_from,owner_id,outline_version,policy_revision,plan_hash FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
  UNION SELECT r.job_id,r.resume_from,r.owner_id,r.outline_version,r.policy_revision,r.plan_hash FROM pd_section_agent_runs r JOIN lineage n
    ON r.job_id=n.resume_from WHERE r.project_id=$1 AND r.owner_id=n.owner_id AND r.outline_version=n.outline_version AND r.policy_revision=n.policy_revision AND r.plan_hash=n.plan_hash
 ) SELECT t.task_id AS "taskId",t.research_count,t.revision,cur.policy_revision AS "policyRevision",
  a.id AS "sourceAttemptId",a.job_id AS "sourceJobId",b.id AS "paidAttemptId",b.job_id AS "paidJobId",f.id AS "finalAttemptId",f.job_id AS "finalJobId",
  b.receipt->'formatRetry' AS middle,f.receipt->'formatRetry' AS last,
  a.receipt->'eventCount' AS "originalEvents",b.receipt->'eventCount' AS "paidEvents",f.receipt->'eventCount' AS "finalEvents",
  a.failure->>'promptHash' AS "originalPrompt",a.failure->>'responseHash' AS "originalResponse"
 FROM pd_section_agent_runs cur JOIN pd_section_agent_tasks t ON t.job_id=cur.job_id
 JOIN pd_section_agent_attempts a ON a.id=t.repair_attempt_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.job_id IN(SELECT job_id FROM lineage)
 JOIN pd_section_agent_attempts b ON b.id=t.repair_reply_attempt_id AND b.task_id=t.task_id AND b.revision=t.revision AND b.job_id IN(SELECT job_id FROM lineage)
 JOIN LATERAL(SELECT x.* FROM pd_section_agent_attempts x WHERE (x.job_id=t.job_id AND t.block_reason='grounding_final_failed'
   OR t.block_reason='grounding_replay_failed' AND x.job_id=cur.resume_from AND x.job_id IN(SELECT job_id FROM lineage)
     AND x.id=t.final_grounding_replay_attempt_id AND EXISTS(
      SELECT 1 FROM pd_section_agent_tasks orig WHERE orig.job_id=x.job_id AND orig.task_id=t.task_id AND orig.revision=t.revision
       AND orig.repair_attempt_id=a.id AND orig.repair_reply_attempt_id=b.id AND orig.block_reason='grounding_final_failed'
       AND orig.research_count=t.research_count AND orig.review_count=t.review_count)
     AND EXISTS(SELECT 1 FROM pd_section_agent_attempts local WHERE local.job_id=t.job_id AND local.task_id=t.task_id
       AND local.revision=t.revision AND local.role='research' AND local.state='failed' AND local.receipt IS NULL
       AND local.failure->>'uncertain'='false' AND (local.failure->>'code'='LAYOUT_INVALID' OR local.failure->>'code'='SECTION_INVALID' AND local.failure->>'message' IN ('逐节回复字段不符合约定：finding.status','逐节回复字段不符合约定：finding.gaps'))))
   AND x.task_id=t.task_id ORDER BY x.started_at DESC,x.id DESC LIMIT 1) f ON f.revision=t.revision
 WHERE cur.project_id=$1 AND cur.job_id=$2 AND t.state='blocked' AND t.block_reason IN ('grounding_final_failed','grounding_replay_failed') AND t.research_count>=3 AND t.review_count<3
  AND a.id<>b.id AND b.id<>f.id AND a.id<>f.id AND ${completedResearch('a')} AND ${completedResearch('b')} AND ${completedResearch('f')}
  AND f.failure->>'code' IN ('LAYOUT_INVALID','SECTION_INVALID','WORKFLOW_RESEARCH_INVALID','WORKFLOW_POLICY_INVALID','DOSSIER_SOURCE','DOSSIER_QUOTE','DOSSIER_LOCATOR')
  AND b.receipt#>>'{formatRetry,reason}'='grounding' AND f.receipt#>>'{formatRetry,reason}'='grounding_final' ORDER BY t.position`,[projectId,jobId])
 const valid=[]
 for(const row of rows)if(row.research_count===await groundingRoleLimit(db,jobId,row.taskId))valid.push(row)
 return valid.flatMap(r=>{
  const {middle:m,last:l}=r,p=l.previousGrounding
  const identity=(id,count)=>({projectId,attemptId:id,role:'research',sessionId:'section-research-'+id,policyRevision:r.policyRevision,...(count!=null?{eventCount:count}:{})})
  if(m.sourceAttemptId!==r.sourceAttemptId||m.sourceJobId!==r.sourceJobId||l.sourceAttemptId!==m.sourceAttemptId||l.sourceJobId!==m.sourceJobId||
     p?.sourceAttemptId!==r.paidAttemptId||p?.sourceJobId!==r.paidJobId||!Number.isSafeInteger(m.originalCount)||m.originalCount<1||l.originalCount!==m.originalCount||
     !matches(m.proof,identity(r.sourceAttemptId,r.originalEvents))||!matches(l.proof,compact(m.proof))||
     (r.originalPrompt&&r.originalPrompt!==m.proof.promptHash)||(r.originalResponse&&r.originalResponse!==m.proof.responseHash)||
     !matches(p.proof,{...identity(r.paidAttemptId,r.paidEvents),promptHash:m.requestHash,responseHash:m.responseHash})||
     ![l.requestHash,l.responseHash,l.evidenceTableHash].every(hash))return []
  return [{taskId:r.taskId,revision:r.revision,mode:'replay-final-grounding',sourceAttemptId:r.sourceAttemptId,sourceJobId:r.sourceJobId,paidAttemptId:r.paidAttemptId,
   paidJobId:r.paidJobId,finalAttemptId:r.finalAttemptId,finalJobId:r.finalJobId,originalCount:l.originalCount,evidenceTableHash:l.evidenceTableHash,
   originalIdentity:compact(m.proof),paidIdentity:compact(p.proof),finalIdentity:{...identity(r.finalAttemptId,r.finalEvents),promptHash:l.requestHash,responseHash:l.responseHash}}]
 })
}
export const matchesGroundingArchiveProof=matches
