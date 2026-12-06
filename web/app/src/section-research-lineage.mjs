import {isDeepStrictEqual} from 'node:util'
import {sectionInputHash} from './section-agents.mjs'
import {listFinalGroundingArchives} from './section-final-grounding-source.mjs'

export const maxSectionRoleAttempts=3
// Shared by the public recovery eligibility check and the transactional checkpoint copy.
export const sectionCheckpointStatesSql=`WITH RECURSIVE ancestry AS (
      SELECT job_id,resume_from FROM pd_section_agent_runs WHERE job_id=$1
      UNION SELECT r.job_id,r.resume_from FROM ancestry n JOIN pd_section_agent_runs r ON r.job_id=n.resume_from
    ),checkpoint AS (
      SELECT t.*,original.id AS source_attempt,broken.id AS failed_review_attempt,
        CASE WHEN paid.id IS NOT NULL THEN 'scalar_pdf_pages' ELSE original.receipt#>>'{formatRetry,reason}' END AS previous_format, original.receipt#>>'{formatRetry,sourceJobId}' AS grounding_origin_job, CASE
        WHEN paid.id IS NOT NULL THEN 'pending'
        WHEN block_reason='dependency' THEN 'pending'
        WHEN block_reason='research_failed' AND research_count<$3 AND review_count<$3 AND (NOT $4 OR original.id IS NOT NULL) THEN 'pending'
        WHEN $4 AND t.block_reason IN ('review','scope_conflict') AND t.review_count<$3 AND t.spec->>'depth'<>'blocked'
          AND referee.state='saved' AND referee.receipt->>'outcome'='completed' AND referee.receipt->>'attemptId'=referee.id::text
          AND referee.result->>'decision'='blocked' AND NOT (referee.result?'scopeReview')
          AND card.state='saved' AND card.result->'finding'->>'status'='insufficient'
          AND EXISTS(SELECT 1 FROM jsonb_array_elements(card.result->'finding'->'conclusions') claim WHERE jsonb_array_length(claim->'evidenceIndexes')>0)
          AND ((referee.result->>'modelDecision'='pass' AND referee.result->'platformGate'->>'scopeReviewEligible'='true') OR
            (NOT (referee.result?'modelDecision') AND referee.result->'issues'=card.result->'finding'->'gaps')) THEN 'awaiting_review'
        WHEN $4 AND t.block_reason='field_repair_failed' AND t.research_count<$3 AND t.review_count<$3
         AND original.receipt#>>'{formatRetry,reason}'='invalid_json' AND NOT (original.receipt->'formatRetry'?'originalCount')
         AND original.receipt->>'scope'='section-agent' AND original.receipt->>'role'='research' AND original.receipt->>'sessionId'='section-research-'||original.id::text
         AND original.receipt#>'{parent,requests,0}' IS NOT NULL AND original.receipt#>'{calls,0}' IS NOT NULL
         AND original.receipt#>>'{formatRetry,sourceAttemptId}'=t.repair_attempt_id::text
         AND original.receipt#>>'{formatRetry,requestHash}' ~ '^[a-f0-9]{64}$' AND original.receipt#>>'{formatRetry,responseHash}' ~ '^[a-f0-9]{64}$'
         AND EXISTS(SELECT 1 FROM pd_section_agent_attempts a JOIN ancestry n ON n.job_id=a.job_id
          WHERE a.id=t.repair_attempt_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='failed'
           AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'outcome'='completed' AND a.failure->>'uncertain'='false'
           AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'message'='逐节模型须返回完整 JSON。'
           AND original.receipt#>>'{formatRetry,proof,sessionId}'=a.receipt->>'sessionId' AND original.receipt#>>'{formatRetry,proof,attemptId}'=a.id::text
           AND original.receipt#>>'{formatRetry,proof,promptHash}' ~ '^[a-f0-9]{64}$' AND original.receipt#>>'{formatRetry,proof,responseHash}' ~ '^[a-f0-9]{64}$'
           AND original.receipt#>>'{formatRetry,sourceJobId}'=a.job_id::text) THEN 'pending'
        WHEN $4 AND block_reason='field_repair_failed' AND review_count<$3 AND research_count BETWEEN 2 AND $3 AND original.id<>t.repair_attempt_id
          AND original.receipt->>'scope'='section-agent' AND original.receipt->>'role'='research'
          AND original.receipt->>'sessionId'='section-research-'||original.id::text AND original.receipt#>'{parent,requests,0}' IS NOT NULL
          AND original.receipt#>'{calls,0}' IS NOT NULL AND NULLIF(original.receipt#>>'{actualRoute,model}','') IS NOT NULL
          AND NULLIF(original.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND original.receipt#>>'{formatRetry,reason}'='grounding'
          AND original.receipt#>>'{formatRetry,sourceAttemptId}'=t.repair_attempt_id::text
          AND jsonb_typeof(original.receipt#>'{formatRetry,originalCount}')='number' AND original.receipt#>>'{formatRetry,originalCount}' ~ '^[1-9][0-9]*$'
          AND original.receipt#>>'{formatRetry,requestHash}' ~ '^[a-f0-9]{64}$' AND original.receipt#>>'{formatRetry,responseHash}' ~ '^[a-f0-9]{64}$'
          AND EXISTS(SELECT 1 FROM pd_section_agent_attempts a JOIN ancestry n ON n.job_id=a.job_id
            JOIN pd_section_agent_runs src ON src.job_id=a.job_id JOIN pd_section_agent_runs cur ON cur.job_id=t.job_id
            WHERE a.id=t.repair_attempt_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='failed' AND a.failure->>'uncertain'='false'
              AND src.project_id=cur.project_id AND src.owner_id=cur.owner_id AND src.outline_version=cur.outline_version AND src.policy_revision=cur.policy_revision AND src.plan_hash=cur.plan_hash
              AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research' AND a.receipt->>'outcome'='completed' AND a.receipt->>'attemptId'=a.id::text
              AND a.receipt->>'sessionId'='section-research-'||a.id::text AND a.receipt#>'{parent,requests,0}' IS NOT NULL AND a.receipt#>'{calls,0}' IS NOT NULL
              AND NULLIF(a.receipt#>>'{actualRoute,model}','') IS NOT NULL AND NULLIF(a.receipt#>>'{actualRoute,provider}','') IS NOT NULL
              AND a.receipt->>'requestedPolicyRevision'=cur.policy_revision::text AND original.receipt->>'requestedPolicyRevision'=cur.policy_revision::text
              AND original.receipt#>>'{formatRetry,sourceJobId}'=a.job_id::text AND original.receipt#>>'{formatRetry,proof,projectId}'=cur.project_id::text
              AND original.receipt#>>'{formatRetry,proof,attemptId}'=a.id::text AND original.receipt#>>'{formatRetry,proof,role}'='research'
              AND original.receipt#>>'{formatRetry,proof,sessionId}'=a.receipt->>'sessionId' AND original.receipt#>>'{formatRetry,proof,policyRevision}'=cur.policy_revision::text
              AND original.receipt#>>'{formatRetry,proof,promptHash}' ~ '^[a-f0-9]{64}$' AND original.receipt#>>'{formatRetry,proof,responseHash}' ~ '^[a-f0-9]{64}$'
              AND original.receipt#>>'{formatRetry,proof,transcriptHash}' ~ '^[a-f0-9]{64}$'
              AND (NOT (a.failure?'responseHash') OR a.failure->>'responseHash'=original.receipt#>>'{formatRetry,proof,responseHash}')
              AND (NOT (a.failure?'promptHash') OR a.failure->>'promptHash'=original.receipt#>>'{formatRetry,proof,promptHash}')
          ) THEN 'pending'
        WHEN $4 AND block_reason='field_repair_failed' AND review_count<$3 AND original.id<>t.repair_attempt_id AND NOT (original.receipt?'semanticRepair' OR original.receipt?'fieldChoiceCorrection' OR original.receipt?'formatRetry')
          AND EXISTS(SELECT 1 FROM pd_section_agent_attempts a JOIN ancestry n ON n.job_id=a.job_id
            WHERE a.id=t.repair_attempt_id AND a.role='research' AND a.state='failed' AND a.revision=t.revision AND a.task_id=t.task_id
            AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'outcome'='completed' AND a.failure->>'uncertain'='false') THEN 'pending'
        WHEN $4 AND t.block_reason IN ('review_failed','review_replay_failed') AND broken.id IS NOT NULL AND card.state='saved'
          AND card.result#>>'{finding,taskId}'=t.task_id AND card.result->>'candidateHash' ~ '^[0-9a-f]{64}$' THEN 'awaiting_review'
        WHEN NOT $4 AND block_reason='review_failed' AND review_count<$3 THEN 'awaiting_review'
        ELSE t.state END AS next_state
      FROM pd_section_agent_tasks t LEFT JOIN LATERAL (
        SELECT a.id,a.state,a.failure,a.receipt FROM pd_section_agent_attempts a WHERE $4 AND a.job_id=t.job_id AND a.task_id=t.task_id
        AND a.role='research' AND a.revision=t.revision ORDER BY a.started_at DESC,a.id DESC LIMIT 1
      ) original ON original.state='failed' AND original.failure->>'uncertain'='false'
        AND original.failure->>'code' IN ('SECTION_INVALID','WORKFLOW_RESEARCH_INVALID','DOSSIER_SOURCE','DOSSIER_QUOTE','DOSSIER_LOCATOR')
        AND original.receipt->>'outcome'='completed' AND original.receipt->>'attemptId'=original.id::text
      LEFT JOIN LATERAL(
        SELECT paid.id FROM pd_section_agent_attempts paid JOIN pd_section_agent_runs cur ON cur.job_id=t.job_id
        JOIN LATERAL(SELECT f.* FROM pd_section_agent_attempts f WHERE f.job_id=t.job_id AND f.task_id=t.task_id
          AND f.revision=t.revision AND f.role='research' ORDER BY f.started_at DESC,f.id DESC LIMIT 1) terminal ON true
        WHERE $4 AND t.state='blocked' AND t.block_reason='field_repair_failed' AND t.research_count=$3 AND t.review_count<$3
          AND t.repair_reply_attempt_id IS NULL AND t.authorized_review_revision IS NULL
          AND paid.id=t.repair_attempt_id AND paid.job_id=t.job_id AND paid.task_id=t.task_id AND paid.revision=t.revision AND paid.role='research'
          AND paid.state='failed' AND paid.result IS NULL AND paid.finished_at IS NOT NULL AND paid.failure->>'uncertain'='false'
          AND paid.failure->>'code'='SECTION_INVALID' AND paid.failure->>'message' ~ '^逐节回复字段不符合约定：materials[.][0-9]+[.]pages$'
          AND paid.failure->>'promptHash' ~ '^[a-f0-9]{64}$' AND paid.failure->>'responseHash' ~ '^[a-f0-9]{64}$'
          AND paid.receipt->>'scope'='section-agent' AND paid.receipt->>'role'='research' AND paid.receipt->>'outcome'='completed'
          AND paid.receipt->>'attemptId'=paid.id::text AND paid.receipt->>'sessionId'='section-research-'||paid.id::text
          AND paid.receipt->>'requestedPolicyRevision'=cur.policy_revision::text AND paid.receipt#>'{calls,0}' IS NOT NULL
          AND paid.receipt#>'{parent,requests,0}' IS NOT NULL AND NOT (paid.receipt?'formatRetry')
          AND terminal.started_at>=paid.finished_at AND terminal.state='failed' AND terminal.result IS NULL AND terminal.finished_at IS NOT NULL
          AND terminal.failure->>'uncertain'='false' AND terminal.failure->>'code'='SECTION_MODEL_FAILED'
          AND terminal.receipt->>'scope'='section-agent' AND terminal.receipt->>'outcome'='failed' AND terminal.receipt->>'attemptId'=terminal.id::text
          AND terminal.receipt->>'requestedPolicyRevision'=cur.policy_revision::text
          AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts newer
            WHERE newer.job_id=t.job_id AND newer.task_id=t.task_id AND newer.revision=t.revision
              AND newer.started_at>=paid.finished_at AND newer.id<>terminal.id)
      ) paid ON true
      LEFT JOIN LATERAL (SELECT a.id,a.state,a.failure,a.receipt FROM pd_section_agent_attempts a
        WHERE $4 AND (a.job_id=t.job_id OR (t.block_reason='review_replay_failed' AND a.id=t.review_replay_attempt_id
         AND EXISTS(SELECT 1 FROM pd_section_agent_runs cur JOIN pd_section_agent_runs src ON src.job_id=cur.resume_from
           JOIN pd_section_agent_tasks origin ON origin.job_id=src.job_id
           WHERE cur.job_id=t.job_id AND src.job_id=a.job_id AND src.project_id=cur.project_id AND src.owner_id=cur.owner_id
             AND src.plan_hash=cur.plan_hash AND src.outline_version=cur.outline_version AND src.policy_revision=cur.policy_revision
             AND origin.task_id=t.task_id AND origin.revision=t.revision AND origin.candidate_id=t.candidate_id)
         AND EXISTS(SELECT 1 FROM pd_section_agent_attempts local WHERE local.job_id=t.job_id AND local.task_id=t.task_id
           AND local.role='review' AND local.revision=t.revision AND local.state='failed' AND local.receipt IS NULL
           AND local.failure->>'code'='SECTION_INVALID' AND local.failure->>'uncertain'='false')))
        AND (t.block_reason<>'review_replay_failed' OR a.id=t.review_replay_attempt_id)
        AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='review'
        ORDER BY a.started_at DESC,a.id DESC LIMIT 1) broken ON broken.state='failed' AND broken.failure->>'uncertain'='false'
        AND broken.failure->>'code'='SECTION_INVALID' AND broken.receipt->>'scope'='section-agent' AND broken.receipt->>'role'='review'
        AND broken.receipt->>'outcome'='completed' AND broken.receipt->>'attemptId'=broken.id::text
        AND broken.receipt->>'sessionId'='section-review-'||broken.id::text AND broken.receipt#>'{parent,requests,0}' IS NOT NULL
        AND NULLIF(broken.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND NULLIF(broken.receipt#>>'{actualRoute,model}','') IS NOT NULL
        AND NOT (broken.receipt?'scopeReview')
      LEFT JOIN pd_section_agent_attempts referee ON referee.id=t.review_id AND referee.role='review' AND referee.task_id=t.task_id AND referee.revision=t.revision
      LEFT JOIN pd_section_agent_attempts card ON card.id=t.candidate_id AND card.role='research' AND card.task_id=t.task_id AND card.revision=t.revision
      WHERE t.job_id=$1
    )`

const hash=/^[a-f0-9]{64}$/u
const repairReasons=new Set(['SECTION_INVALID','WORKFLOW_RESEARCH_INVALID','DOSSIER_SOURCE','DOSSIER_QUOTE','DOSSIER_LOCATOR'])
const same=(a,b,keys)=>keys.every(k=>isDeepStrictEqual(a[k],b[k]))

function locateOriginal(rows){
 const leaf=rows[0],localPreflights=[],inheritedJobIds=[],jobs=[]
 let target=null,previous=null
 for(const row of rows){
  if(!previous||row.jobId!==previous.jobId){
   if(previous&&(previous.parentJobId!==row.jobId||row.childJobId!==previous.jobId))return null
   if(!same(leaf,row,['ownerId','outlineVersion','policyRevision','planHash','spec','revision','candidateId','reviewId','researchCount','reviewCount'])||
    row.taskState!=='blocked'||!['field_repair_failed','research_failed'].includes(row.blockReason)||row.paidRepair)return null
   if(row.anchor&&target&&row.anchor!==target)return null
   target??=row.anchor;previous=row;jobs.push(row.jobId)
  }
  if(!row.attemptId){inheritedJobIds.push(row.jobId);continue}
  if(!row.finished||row.attemptState!=='failed'||row.role!=='research'||row.attemptRevision!==row.revision||row.uncertain!=='false')return null
  if(row.noReceipt&&row.noResult&&['SECTION_REPLAY_UNAVAILABLE','SECTION_REPAIR_UNSUPPORTED'].includes(row.failureCode)&&row.anchor&&row.anchor!==row.attemptId){
   if(target!==row.anchor||row.localMarker&&(
    row.localMarker.sourceAttemptId!==target||row.localMarker.sessionId!==null||row.localMarker.requestCount!==0))return null
   localPreflights.push({jobId:row.jobId,attemptId:row.attemptId,failureCode:row.failureCode})
   continue
  }
  // The first other attempt is a hard boundary, including an incomplete/uncertain call or another paid candidate.
  if(!localPreflights.length||row.attemptId!==target||!row.nativeCompleted||!repairReasons.has(row.failureCode)||
     !row.noResult||row.fieldWork||!row.modelRequest||row.sessionId!=='section-research-'+target||row.receiptRevision!==String(leaf.policyRevision))return null
  return {jobs,taskId:leaf.taskId,revision:leaf.revision,sourceJobId:row.jobId,sourceAttemptId:target,failureCode:row.failureCode,localPreflights,inheritedJobIds}
 }
 return null
}

// Only the unusual no-dispatch path consults dossier snapshots. All other checkpoint modes use the shared CTE above.
export async function listSectionAncestorRecoveries(db,projectId,jobId){
 const {rows}=await db.query(`WITH RECURSIVE lineage AS (
   SELECT r.*,0 AS distance,ARRAY[r.job_id] AS path FROM pd_section_agent_runs r WHERE r.job_id=$2 AND r.project_id=$1
   UNION ALL SELECT r.*,l.distance+1,l.path||r.job_id FROM lineage l JOIN pd_section_agent_runs r ON r.job_id=l.resume_from
     WHERE r.project_id=$1 AND NOT (r.job_id=ANY(l.path))
  ),targets AS (SELECT t.task_id FROM pd_section_agent_tasks t WHERE t.job_id=$2 AND t.state='blocked' AND t.block_reason='field_repair_failed'
    AND t.research_count>0 AND t.research_count<$3 AND t.review_count<$3)
  SELECT l.job_id AS "jobId",l.resume_from AS "parentJobId",l.continuation_id AS "childJobId",l.owner_id AS "ownerId",
    l.outline_version AS "outlineVersion",l.policy_revision AS "policyRevision",l.plan_hash AS "planHash",
    g.task_id AS "taskId",t.spec,t.revision,t.candidate_id AS "candidateId",t.review_id AS "reviewId",
    t.research_count AS "researchCount",t.review_count AS "reviewCount",t.state AS "taskState",t.block_reason AS "blockReason",
    t.repair_attempt_id AS anchor,t.repair_reply_attempt_id AS "paidRepair",a.id AS "attemptId",a.revision AS "attemptRevision",
    a.role,a.state AS "attemptState",a.finished_at IS NOT NULL AS finished,a.result IS NULL AS "noResult",a.receipt IS NULL AS "noReceipt",
    a.failure->>'code' AS "failureCode",a.failure->>'uncertain' AS uncertain,a.failure->'localPreflight' AS "localMarker",
    a.receipt->>'sessionId' AS "sessionId",a.receipt->>'requestedPolicyRevision' AS "receiptRevision",
    a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research' AND a.receipt->>'outcome'='completed'
      AND a.receipt->>'attemptId'=a.id::text AS "nativeCompleted",
    a.receipt?'fieldRepair' OR a.receipt?'semanticRepair' OR a.receipt?'fieldChoiceCorrection' OR a.receipt?'formatRetry' AS "fieldWork",
    a.receipt#>'{parent,requests,0}' IS NOT NULL AND a.receipt#>'{calls,0}' IS NOT NULL
      AND NULLIF(a.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND NULLIF(a.receipt#>>'{actualRoute,model}','') IS NOT NULL AS "modelRequest"
  FROM lineage l CROSS JOIN targets g LEFT JOIN pd_section_agent_tasks t ON t.job_id=l.job_id AND t.task_id=g.task_id
  LEFT JOIN pd_section_agent_attempts a ON a.job_id=l.job_id AND a.task_id=g.task_id
  ORDER BY g.task_id,l.distance,a.started_at DESC,a.id DESC`,[projectId,jobId,maxSectionRoleAttempts])
 const groups=new Map()
 for(const row of rows){if(!groups.has(row.taskId))groups.set(row.taskId,[]);groups.get(row.taskId).push(row)}
 const matches=[...groups.values()].map(locateOriginal).filter(Boolean)
 if(!matches.length)return []
 const ids=[...new Set(matches.flatMap(m=>m.jobs))]
 const {rows:inputs}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot,r.input_hash AS stored,r.policy_revision AS revision,
   d.payload->>'snapshotHash' AS "snapshotHash",d.payload->>'state' AS "dossierState",d.payload->>'projectId' AS "dossierProject"
   FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   LEFT JOIN pd_dossier_tasks d ON d.job_id=j.id AND d.project_id=r.project_id
   WHERE r.project_id=$1 AND r.job_id=ANY($2::uuid[])`,[projectId,ids])
 const byId=new Map(inputs.map(row=>[row.id,row])),leaf=byId.get(jobId)
 if(!leaf?.payload?.sectionAgents||!hash.test(leaf.payload.sectionContractHash))return []
 function frozen(id){
  const row=byId.get(id),p=row?.payload
  if(!p?.sectionAgents||!hash.test(p.sectionContractHash)||!p.inputFingerprint||!p.researchPlan||
    row.policy_snapshot?.revision!==row.revision||!isDeepStrictEqual(row.policy_snapshot,leaf.policy_snapshot)||
    !same(p,leaf.payload,['outlineVersion','outlineInputHash','baseRevision','sectionResearchOnly','generatePresentation','publicResearch','policyResearch']))return false
  if(row.snapshotHash&&(!hash.test(row.snapshotHash)||row.dossierProject!==projectId))return false
  const job={payload:p,policy_snapshot:row.policy_snapshot,dossierTask:row.snapshotHash?{snapshotHash:row.snapshotHash,state:row.dossierState}:null}
  return sectionInputHash(job,p.sectionContractHash)===row.stored&&sectionInputHash(job,leaf.payload.sectionContractHash)===leaf.stored
 }
 return matches.filter(m=>m.jobs.every(frozen)).map(({jobs,...entry})=>entry)
}

export async function listSectionRecoveryTargets(db,projectId,jobId){
 const {rows}=await db.query(sectionCheckpointStatesSql+`
  SELECT task_id AS "taskId",revision,
   CASE block_reason WHEN 'research_failed' THEN 'recover-research' WHEN 'field_repair_failed' THEN CASE WHEN previous_format='scalar_pdf_pages' THEN 'replay-scalar-pdf-page' WHEN previous_format='invalid_json' THEN 'recover-research' WHEN previous_format='grounding' THEN 'replay-grounding' ELSE 'replay-pair' END
     WHEN 'review_replay_failed' THEN 'replay-existing-review' WHEN 'review_failed' THEN 'replay-existing-review' ELSE 'independent-scope-review' END AS mode,
   CASE block_reason WHEN 'research_failed' THEN source_attempt WHEN 'field_repair_failed' THEN CASE WHEN previous_format='invalid_json' THEN source_attempt ELSE repair_attempt_id END
     WHEN 'review_replay_failed' THEN failed_review_attempt WHEN 'review_failed' THEN failed_review_attempt ELSE review_id END AS "sourceAttemptId",
   CASE WHEN previous_format='grounding' AND block_reason='field_repair_failed' THEN source_attempt END AS "paidAttemptId",
   CASE WHEN previous_format='grounding' AND block_reason='field_repair_failed' THEN grounding_origin_job END AS "groundingSourceJobId"
  FROM checkpoint t JOIN pd_section_agent_runs r ON r.job_id=t.job_id AND r.project_id=$2
  WHERE t.state='blocked' AND t.block_reason<>'dependency' AND next_state IN ('pending','awaiting_review') ORDER BY position`,
  [jobId,projectId,maxSectionRoleAttempts,true])
 const direct=new Set(rows.map(r=>r.taskId)),ancestors=await listSectionAncestorRecoveries(db,projectId,jobId)
 const final=await listFinalGroundingArchives(db,projectId,jobId)
 return [...rows.map(({paidAttemptId,groundingSourceJobId,...r})=>paidAttemptId?{...r,paidAttemptId,sourceJobId:groundingSourceJobId,paidJobId:jobId}:r),
  ...final.map(({originalIdentity,paidIdentity,finalIdentity,...target})=>target),
  ...ancestors.filter(r=>!direct.has(r.taskId)).map(r=>({...r,mode:'recover-research'}))]
}
