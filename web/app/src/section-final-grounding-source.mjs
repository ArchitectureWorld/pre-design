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
 const {rows:inherited}=await db.query(`WITH RECURSIVE branch AS (
 SELECT job_id,resume_from,project_id,owner_id,outline_version,policy_revision,plan_hash,0 depth,ARRAY[job_id] visited
 FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
 UNION ALL SELECT old.job_id,old.resume_from,old.project_id,old.owner_id,old.outline_version,old.policy_revision,old.plan_hash,n.depth+1,n.visited||old.job_id
 FROM branch n JOIN pd_section_agent_runs old ON old.job_id=n.resume_from AND old.project_id=n.project_id AND old.owner_id=n.owner_id
  AND old.outline_version=n.outline_version AND old.policy_revision=n.policy_revision AND old.plan_hash=n.plan_hash
 WHERE n.depth<64 AND NOT old.job_id=ANY(n.visited)
 ), "failedGroundingPair" AS (
 SELECT current_task.task_id AS "taskId",current_task.research_count,a.id AS original,b.id AS second
 FROM branch cur JOIN pd_section_agent_tasks current_task ON current_task.job_id=cur.job_id
 JOIN branch issue ON issue.depth>0 JOIN pd_section_agent_tasks measured ON measured.job_id=issue.job_id AND measured.task_id=current_task.task_id
  AND measured.revision=current_task.revision AND measured.research_count=current_task.research_count AND measured.review_count=current_task.review_count
  AND measured.spec=current_task.spec AND measured.dependencies=current_task.dependencies AND measured.feedback=current_task.feedback
  AND measured.state=current_task.state AND measured.block_reason=current_task.block_reason
 JOIN pd_section_agent_attempts a ON measured.repair_attempt_id=a.id AND a.job_id=issue.job_id AND a.task_id=measured.task_id AND a.revision=measured.revision
 JOIN pd_section_agent_attempts b ON b.job_id=issue.job_id AND b.task_id=a.task_id AND b.revision=a.revision AND b.started_at>=a.finished_at
  AND b.receipt#>>'{formatRetry,reason}'='grounding' AND b.receipt#>>'{formatRetry,sourceJobId}'=issue.job_id::text
  AND b.receipt#>>'{formatRetry,sourceAttemptId}'=a.id::text AND b.receipt#>>'{formatRetry,proof,attemptId}'=a.id::text
  AND b.receipt#>>'{formatRetry,proof,projectId}'=$1::text AND b.receipt#>>'{formatRetry,proof,policyRevision}'=cur.policy_revision::text
  AND b.receipt#>>'{formatRetry,proof,sessionId}'=a.receipt->>'sessionId' AND b.receipt#>>'{formatRetry,proof,role}'='research'
  AND b.receipt#>>'{formatRetry,proof,promptHash}'=a.failure->>'promptHash' AND b.receipt#>>'{formatRetry,proof,responseHash}'=a.failure->>'responseHash'
  AND b.receipt#>>'{formatRetry,proof,transcriptHash}' ~ '^[a-f0-9]{64}$'
  AND b.receipt#>>'{formatRetry,requestHash}' ~ '^[a-f0-9]{64}$' AND b.receipt#>>'{formatRetry,responseHash}' ~ '^[a-f0-9]{64}$'
  AND b.receipt#>>'{formatRetry,originalCount}' ~ '^[1-9][0-9]*$'
 WHERE cur.depth=0 AND current_task.state='blocked' AND current_task.block_reason='field_repair_failed'
  AND current_task.research_count=2 AND current_task.review_count=0 AND current_task.candidate_id IS NULL AND current_task.review_id IS NULL
  AND current_task.repair_attempt_id IS NULL AND current_task.repair_reply_attempt_id IS NULL AND current_task.authorized_review_revision IS NULL
  AND measured.candidate_id IS NULL AND measured.review_id IS NULL AND measured.repair_reply_attempt_id IS NULL AND measured.authorized_review_revision IS NULL
  AND ${completedResearch('a')} AND ${completedResearch('b')} AND a.failure->>'code'='SECTION_INVALID'
  AND a.failure->>'message' ~ '^逐节回复字段不符合约定：finding[.]conclusions[.]'
  AND b.failure->>'code'='WORKFLOW_POLICY_INVALID' AND b.failure->>'message'='官方引用与实际读取的原文不匹配。'
  AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts extra WHERE extra.job_id=issue.job_id AND extra.task_id=a.task_id AND extra.id NOT IN (a.id,b.id))
  AND NOT EXISTS(SELECT 1 FROM branch JOIN pd_section_agent_tasks checkpoint ON checkpoint.job_id=branch.job_id AND checkpoint.task_id=a.task_id
   WHERE branch.depth<issue.depth AND (checkpoint.revision IS DISTINCT FROM current_task.revision OR checkpoint.state IS DISTINCT FROM current_task.state
     OR checkpoint.block_reason IS DISTINCT FROM current_task.block_reason OR checkpoint.research_count IS DISTINCT FROM current_task.research_count
     OR checkpoint.review_count IS DISTINCT FROM 0 OR checkpoint.candidate_id IS NOT NULL OR checkpoint.review_id IS NOT NULL
     OR checkpoint.repair_reply_attempt_id IS NOT NULL OR checkpoint.authorized_review_revision IS NOT NULL))
  AND NOT EXISTS(SELECT 1 FROM branch JOIN pd_section_agent_attempts other ON other.job_id=branch.job_id AND other.task_id=a.task_id
   WHERE branch.depth<issue.depth AND (other.receipt IS NOT NULL OR other.state<>'failed' OR other.failure->>'uncertain' IS DISTINCT FROM 'false'))
 ) SELECT * FROM "failedGroundingPair"`,[projectId,jobId])
 const available=[]
 for(const row of [...rows,...inherited.filter(candidate=>!rows.some(r=>r.taskId===candidate.taskId)&&
   inherited.filter(r=>r.taskId===candidate.taskId).length===1)])
   if(row.research_count===await groundingRoleLimit(db,jobId,row.taskId)-1)available.push(row)
 return available
}

async function listDirectFinalGroundingArchives(db,projectId,jobId){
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
// Other tasks may advance the parent while this exhausted section remains
// untouched. Re-link its one completed archive, never its paid budget.
export async function listFinalGroundingArchives(db,projectId,jobId){
 const direct=await listDirectFinalGroundingArchives(db,projectId,jobId)
 const {rows:links}=await db.query(`WITH RECURSIVE ancestry AS (
  SELECT job_id,resume_from,project_id,owner_id,outline_version,policy_revision,plan_hash,0 depth,ARRAY[job_id] visited
  FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
  UNION ALL SELECT old.job_id,old.resume_from,old.project_id,old.owner_id,old.outline_version,old.policy_revision,old.plan_hash,cur.depth+1,cur.visited||old.job_id
  FROM ancestry cur JOIN pd_section_agent_runs old ON old.job_id=cur.resume_from AND old.project_id=cur.project_id AND old.owner_id=cur.owner_id
   AND old.outline_version=cur.outline_version AND old.policy_revision=cur.policy_revision AND old.plan_hash=cur.plan_hash
  WHERE cur.depth<64 AND NOT old.job_id=ANY(cur.visited)
 ), "inheritedFrozenFinal" AS (
  SELECT t.task_id AS "taskId",t.revision,t.research_count,issue.job_id AS "sourceJobId",a.id AS "attemptId"
  FROM ancestry cur JOIN pd_section_agent_tasks t ON t.job_id=cur.job_id
  JOIN ancestry issue ON issue.depth>0 JOIN pd_section_agent_tasks issued ON issued.job_id=issue.job_id AND issued.task_id=t.task_id
   AND issued.state=t.state AND issued.block_reason=t.block_reason AND issued.revision=t.revision AND issued.spec=t.spec
   AND issued.dependencies=t.dependencies AND issued.feedback=t.feedback AND issued.research_count=t.research_count AND issued.review_count=t.review_count
  JOIN pd_section_agent_attempts a ON a.job_id=issue.job_id AND a.task_id=t.task_id AND a.revision=t.revision
   AND a.role='research' AND a.state='failed' AND a.result IS NULL AND a.failure->>'uncertain'='false'
   AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'message' ~ '^逐节回复字段不符合约定：finding[.]conclusions[.]'
   AND a.receipt->>'scope'='section-agent' AND a.receipt->>'outcome'='completed' AND a.receipt#>>'{formatRetry,reason}'='grounding_final'
  WHERE cur.depth=0 AND t.state='blocked' AND t.block_reason='grounding_final_failed'
   AND t.candidate_id IS NULL AND t.review_id IS NULL AND t.authorized_review_revision IS NULL AND t.final_grounding_replay_attempt_id IS NULL
   AND issued.repair_attempt_id IS NOT NULL AND issued.repair_reply_attempt_id IS NOT NULL AND issued.candidate_id IS NULL
   AND issued.review_id IS NULL AND issued.authorized_review_revision IS NULL
   AND NOT EXISTS(SELECT 1 FROM ancestry newer LEFT JOIN pd_section_agent_tasks checkpoint ON checkpoint.job_id=newer.job_id AND checkpoint.task_id=t.task_id
    WHERE newer.depth<issue.depth AND (checkpoint.task_id IS NULL OR checkpoint.spec IS DISTINCT FROM t.spec
      OR checkpoint.dependencies IS DISTINCT FROM t.dependencies OR checkpoint.feedback IS DISTINCT FROM t.feedback
      OR checkpoint.revision IS DISTINCT FROM t.revision OR checkpoint.state IS DISTINCT FROM t.state OR checkpoint.block_reason IS DISTINCT FROM t.block_reason
      OR checkpoint.research_count IS DISTINCT FROM t.research_count OR checkpoint.review_count IS DISTINCT FROM t.review_count
      OR checkpoint.candidate_id IS NOT NULL OR checkpoint.review_id IS NOT NULL OR checkpoint.authorized_review_revision IS NOT NULL
      OR checkpoint.final_grounding_replay_attempt_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM pd_section_agent_attempts n WHERE n.job_id=newer.job_id AND n.task_id=t.task_id)))
 ) SELECT * FROM "inheritedFrozenFinal"`,[projectId,jobId])
 const inherited=[]
 for(const link of links){
  if(direct.some(d=>d.taskId===link.taskId)||links.filter(l=>l.taskId===link.taskId).length!==1||
   link.research_count!==await groundingRoleLimit(db,jobId,link.taskId))continue
  const matches=(await listDirectFinalGroundingArchives(db,projectId,link.sourceJobId)).filter(a=>
   a.taskId===link.taskId&&a.revision===link.revision&&a.finalJobId===link.sourceJobId&&a.finalAttemptId===link.attemptId)
  if(matches.length===1)inherited.push(matches[0])
 }
 return [...direct,...inherited]
}
export const matchesGroundingArchiveProof=matches
