const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const filled=x=>typeof x==='string'&&x.length>0

// The reader must select this evidence from the latest checkpoint and its
// exact same-policy ancestry. This is not sufficient by itself for enqueue.
export function compactResearchGrant(rows,expected){
 if(!Array.isArray(rows)||rows.length!==1||!expected)return null
 const [r]=rows,e=r?.receipt,f=r?.failure
 if(!r||['projectId','ownerId','headJobId','taskId'].some(k=>!filled(expected[k])||expected[k]!==r[k])||
    !filled(r.sourceJobId)||!filled(r.attemptId)||!hex(r.inputHash)||!hex(r.planHash)||
    !Number.isInteger(r.outlineVersion)||r.outlineVersion<1||!Number.isInteger(r.policyRevision)||r.policyRevision<1||
    r.state!=='blocked'||r.blockReason!=='research_failed'||r.revision!==0||r.researchCount!==1||r.reviewCount!==0||
    r.candidateId!==null||r.reviewId!==null||f?.code!=='SECTION_MODEL_OUTPUT_LIMIT'||f?.uncertain!==false||
    e?.scope!=='section-agent'||e.role!=='research'||e.attemptId!==r.attemptId||e.sessionId!=='section-research-'+r.attemptId||
    e.requestedPolicyRevision!==r.policyRevision||e.outcome!=='failed'||e.turnOutcome!=='max-tokens'||
    e.parent?.status!=='recorded'||!Array.isArray(e.parent.requests)||!e.parent.requests.length||
    !Array.isArray(e.calls)||!e.calls.length)return null
 const keys=['projectId','ownerId','headJobId','sourceJobId','taskId','attemptId','inputHash','planHash','policyRevision','outlineVersion']
 return {...Object.fromEntries(keys.map(k=>[k,r[k]])),roles:['research','review']}
}

// Inspect only the current head and its direct frozen predecessor. A
// different outcome, grandparent out of scope, or multiple receipts cannot
// silently fund a retry. continuationId is set only when checking the
// already-locked child of the head during execution.
export async function readCompactResearchGrant(db,expected,continuationId=null){
 const {projectId,ownerId,headJobId,taskId}=expected
 const {rows}=await db.query(`
 SELECT h.project_id AS "projectId",h.owner_id AS "ownerId",h.job_id AS "headJobId",src.job_id AS "sourceJobId",
    t.task_id AS "taskId",a.id AS "attemptId",h.input_hash AS "inputHash",h.plan_hash AS "planHash",
    h.policy_revision AS "policyRevision",h.outline_version AS "outlineVersion",t.revision,
    t.research_count AS "researchCount",t.review_count AS "reviewCount",t.state,t.block_reason AS "blockReason",
    t.candidate_id AS "candidateId",t.review_id AS "reviewId",a.failure,a.receipt
 FROM pd_section_agent_runs h JOIN jobs hj ON hj.id=h.job_id AND hj.project_id=h.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.task_id=$4
 JOIN pd_section_agent_runs src ON (src.job_id=h.job_id OR (src.job_id=h.resume_from AND src.continuation_id=h.job_id))
   AND src.project_id=h.project_id AND src.owner_id=h.owner_id AND src.outline_version=h.outline_version
   AND src.policy_revision=h.policy_revision AND src.plan_hash=h.plan_hash AND src.input_hash=h.input_hash
 JOIN jobs sj ON sj.id=src.job_id AND sj.project_id=src.project_id
 JOIN pd_section_agent_tasks old ON old.job_id=src.job_id AND old.task_id=t.task_id
   AND old.state=t.state AND old.block_reason=t.block_reason AND old.revision=t.revision AND old.spec=t.spec
   AND old.dependencies=t.dependencies AND old.research_count=t.research_count AND old.review_count=t.review_count
   AND old.candidate_id IS NULL AND old.review_id IS NULL
 JOIN pd_section_agent_attempts a ON a.job_id=src.job_id AND a.task_id=old.task_id AND a.revision=old.revision
   AND a.state='failed' AND a.role='research' AND a.finished_at IS NOT NULL AND a.result IS NULL
 WHERE h.project_id=$1 AND h.owner_id=$2 AND h.job_id=$3 AND h.continuation_id IS NOT DISTINCT FROM $5::uuid
   AND h.status='partial' AND hj.status=h.status AND src.status='partial' AND sj.status=src.status
   AND hj.kind='workflow' AND sj.kind='workflow' AND hj.policy_snapshot=sj.policy_snapshot
   AND hj.payload->>'inputFingerprint'=sj.payload->>'inputFingerprint'
   AND hj.payload->>'outlineInputHash'=sj.payload->>'outlineInputHash'
   AND hj.payload->>'reportSkillHash' IS NOT DISTINCT FROM sj.payload->>'reportSkillHash'
   AND hj.payload->>'sectionResearchOnly'='true' AND hj.payload->>'projectSourceOnly'='true'
   AND hj.payload->>'researchContinuationVersion'='1' AND hj.payload->>'policyResearch'='false'
   AND sj.payload->>'sectionResearchOnly'='true' AND sj.payload->>'projectSourceOnly'='true'
   AND sj.payload->>'researchContinuationVersion'='1' AND sj.payload->>'policyResearch'='false'
   AND NOT (hj.payload ?| array['publishedReview','generatePresentation','publicResearch','automaticPublicResearch','publicEvidence','scopedResearch','compactOutputResearchTask'])
   AND NOT (sj.payload ?| array['publishedReview','generatePresentation','publicResearch','automaticPublicResearch','publicEvidence','scopedResearch','compactOutputResearchTask'])
   AND t.candidate_id IS NULL AND t.review_id IS NULL
   AND (SELECT COUNT(*) FROM pd_section_agent_attempts x
         WHERE x.job_id IN (h.job_id,src.job_id) AND x.task_id=t.task_id)=1
 `,[projectId,ownerId,headJobId,taskId,continuationId])
 return compactResearchGrant(rows,expected)
}
