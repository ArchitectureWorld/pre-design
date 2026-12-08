import {verifyAuditPassRecovery} from './audit-pass-recovery.mjs'
import {verifyScopedReviewRecovery} from './scoped-review-recovery.mjs'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {verifyArchiveOnlyCorrection} from './frozen-review-archive-only.mjs'
const HEX=/^[0-9a-f]{64}$/u
const refuse=(message,code='SECTION_ARCHIVE_CORRECTION_MISMATCH')=>Object.assign(new Error(message),{statusCode:409,code})
const fail=()=>refuse('原独立审核的完整签名、候选或当前续接位置无法核验。')
const originalOnly=p=>p?.sectionAgents===true&&p.sectionResearchOnly===true&&p.projectSourceOnly===true&&p.policyResearch===false&&
 !p.generatePresentation&&!p.publicResearch&&!p.automaticPublicResearch&&!p.scopedResearch&&!p.publicEvidence
const lookup=`
 SELECT j.id,j.status AS "jobStatus",j.payload,j.policy_snapshot AS policy,
 r.project_id AS "projectId",r.owner_id AS "ownerId",r.outline_version AS "outlineVersion",r.input_hash AS "inputHash",
 r.policy_revision AS "policyRevision",r.plan_hash AS "planHash",r.resume_from AS "resumeFrom",r.status AS "runStatus",
 t.task_id AS "taskId",t.state AS "sectionState",t.block_reason AS "blockReason",t.revision,t.spec,t.dependencies,
 t.candidate_id AS "candidateId",t.research_count AS "researchCount",t.review_count AS "reviewCount",b.result AS candidate,b.receipt AS "candidateReceipt",
 a.id AS "attemptId",a.role,a.state AS "attemptState",a.receipt,a.failure,a.result AS "attemptResult",
 d.id AS "dossierTaskId",d.payload AS "dossierPayload",d.query AS "dossierQuery"
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.job_id=r.job_id AND a.task_id=t.task_id AND a.id=$4 AND a.revision=t.revision
 JOIN pd_section_agent_attempts b ON b.id=t.candidate_id AND b.task_id=t.task_id AND b.revision=t.revision
 JOIN jobs bj ON bj.id=b.job_id AND bj.project_id=r.project_id AND bj.kind='workflow'
 JOIN pd_dossier_tasks d ON d.job_id=r.job_id AND d.project_id=r.project_id
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
 AND r.owner_id=$5 AND r.continuation_id IS NULL AND t.state='blocked' AND t.block_reason=CASE WHEN $6::boolean AND NOT $7::boolean THEN 'review_failed' ELSE 'uncertain' END
 AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
 AND a.role='review' AND a.state=CASE WHEN $6::boolean AND NOT $7::boolean THEN 'failed' ELSE 'uncertain' END AND a.result IS NULL AND a.finished_at IS NOT NULL
 AND b.role='research' AND b.state='saved'
 AND NOT EXISTS(SELECT 1 FROM jobs x WHERE x.project_id=$1 AND x.status IN ('queued','running','cancelling'))
 AND (NOT $6::boolean OR (b.job_id=j.id AND b.receipt->>'scope'='signed-original-source-projection' AND t.review_id IS NULL))
 AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=r.job_id
   AND other.id<>a.id AND (NOT $6::boolean OR other.id<>b.id))
 AND NOT EXISTS(SELECT 1 FROM jobs other WHERE other.project_id=$1 AND other.payload#>>'{sectionRecovery,archiveOnlyFrozenReview,sourceAttemptId}'=a.id::text)
`
async function read(db,p,body,lock=false){
 const audit=body.variant==='audit-context',documented=body.variant==='documented-list',scoped=audit||documented||body.variant==='scoped-projection'
 const {rows}=await db.query(lookup+(lock?' FOR UPDATE OF j,r,t,a,d':''),[p.id,body.sourceJobId,body.taskId,body.attemptId,p.owner_id,scoped,audit])
 const row=rows[0],g=row?.payload?.sectionRecovery?.[scoped?'scopedSourceRevision':'frozenLiteralReview'],z=row?.dossierPayload
 if(rows.length!==1||!originalOnly(row.payload)||!g||row.payload.researchContinuationVersion!==1||
    (scoped&&(audit?g.variant!=='audit-context':documented?g.variant!=='documented-list':
      g.variant!==undefined&&(g.variant!=='coupled-review'||g.verified?.archiveIdentity?.sourceAttemptId!==g.oldReviewId||
        !HEX.test(g.verified.archiveIdentity.transcriptHash??'')||!g.coupled)))||
    g.kind!==(scoped?'signed-source-projection-v1':'frozen-literal-tech-review-v1')||g.authorizedBy!==p.owner_id||g.taskId!==row.taskId||
    g.headJobId!==row.resumeFrom||row.payload.sectionRecovery.jobId!==row.resumeFrom||
    (scoped?(g.correctedCandidateHash!==body.candidateHash||row.candidateReceipt?.sourceReviewId!==g.oldReviewId||row.candidateReceipt?.sourceJobId!==row.resumeFrom):
      (g.candidateId!==row.candidateId||g.candidateHash!==body.candidateHash))||row.candidate?.candidateHash!==body.candidateHash||
    row.payload.baseRevision!==body.baseRevision||row.outlineVersion!==body.outlineVersion||row.policyRevision!==g.policyRevision||
    row.payload.outlineVersion!==body.outlineVersion||!row.dependencies||row.dependencies.length||
    z?.taskId!==row.dossierTaskId||z?.projectId!==p.id||!HEX.test(z.snapshotHash??'')||!HEX.test(z.inputHash??''))return null
 return row
}
export async function prepareArchivedReviewCheckpoint({db,workers,project,body,policy,digest,sectionInputHash,strictEnvelope,sectionReview,
 sectionReviewEvidence,sectionReviewEcho,checkConflict}){
 const row=await read(db,project,body)
 if(!row||!same(row.policy,policy)||
    row.inputHash!==sectionInputHash({payload:row.payload,policy_snapshot:row.policy,dossierTask:row.dossierPayload},row.payload.sectionContractHash)||
    !workers?.replaySectionAttempt)throw fail()
 const archive=await workers.replaySectionAttempt(project,{attemptId:row.attemptId,role:'review',sessionId:row.receipt.sessionId,
  policyRevision:row.policyRevision,policySnapshot:policy,expectedExecution:row.receipt})
 const evidence=sectionReviewEvidence(row.candidate,[])
 const scoped=body.variant==='scoped-projection'||body.variant==='documented-list'
 const normal=x=>sectionReview(x,row.spec,row.candidate,evidence,sectionReviewEcho(row.candidate,[],[],1))
 const value=body.variant==='audit-context'?verifyAuditPassRecovery({row,projectId:project.id,policy,archive,evidence,digest,
  strictEnvelope,normalize:normal}):scoped?verifyScopedReviewRecovery({
   state:{jobStatus:row.jobStatus,runStatus:row.runStatus,state:row.sectionState,blockReason:row.blockReason,taskId:row.taskId,
     revision:row.revision,researchCount:row.researchCount,reviewCount:row.reviewCount,jobId:row.id},
   grant:row.payload.sectionRecovery.scopedSourceRevision,policy,projectId:project.id,candidate:row.candidate,candidateReceipt:row.candidateReceipt,
   attempt:{id:row.attemptId,jobId:row.id,role:row.role,state:row.attemptState,revision:row.revision,receipt:row.receipt,
     result:row.attemptResult,failure:row.failure},archive,evidence,digest,strictEnvelope,normalize:normal,checkConflict
 }):verifyArchiveOnlyCorrection({state:{status:row.jobStatus,sectionState:row.sectionState,blockReason:row.blockReason,
    taskId:row.taskId,revision:row.revision,researchCount:row.researchCount,reviewCount:row.reviewCount},
  attempt:{id:row.attemptId,jobId:row.id,role:row.role,state:row.attemptState,receipt:row.receipt,failure:row.failure},
  grant:row.payload.sectionRecovery.frozenLiteralReview,projectId:project.id,policySnapshot:policy,archive,spec:row.spec,candidate:row.candidate,
  evidence,digest,strictEnvelope,normalize:x=>sectionReview(x,row.spec,row.candidate,evidence,sectionReviewEcho(row.candidate,[],[],1)),checkConflict})
 if(!value)throw fail()
 return {row,value,digest}
}
export async function appendArchivedReviewCheckpoint({connection:c,project,body,requestFingerprint,prepared,progress}){
 const {row:prior,value,digest}=prepared
 const row=await read(c,project,body,true)
 const passing=body.variant==='audit-context'||body.variant==='documented-list'
 if(!row||!same(prior,row)||value?.verdict?.decision!==(passing?'pass':'revise')||value.sourceAttemptId!==body.attemptId||
    value.sourceJobId!==body.sourceJobId||value.candidateHash!==body.candidateHash||(body.variant?value.modelRequests!==0:value.technicalCorrectionOnly!==true))throw fail()
 const id=randomUUID(),reviewId=randomUUID(),dossierId=randomUUID(),previous=row.payload
 const copied={...previous,requestId:body.requestId,sectionRecovery:{jobId:row.id,contractHash:previous.sectionContractHash,
   archiveOnlyFrozenReview:{sourceAttemptId:value.sourceAttemptId,transcriptHash:value.transcriptHash,taskId:row.taskId,
     ...(body.variant?{variant:body.variant,projectionHash:value.projectionHash}:{})}}}
 const dossier={...row.dossierPayload,taskId:dossierId,sourceTaskId:row.dossierPayload.sourceTaskId??row.dossierTaskId,
   sourceJobId:row.dossierPayload.sourceJobId??row.id,recoveryOfJobId:row.id}
 const receipt={scope:body.variant==='documented-list'?'documented-list-native-archive-v1':passing?'audit-context-native-archive-v1':body.variant==='scoped-projection'?'scoped-archive-review-v1':'frozen-literal-archive-review-v1',role:'review',sourceJobId:row.id,sourceAttemptId:row.attemptId,
   candidateHash:body.candidateHash,transcriptHash:value.transcriptHash,promptHash:value.promptHash,responseHash:value.responseHash,
   modelRequestsInThisJob:0,originalNativeRequests:value.nativeRequests,originalNativeCalls:value.nativeCalls,...(passing?{...(body.variant==='audit-context'?{verifiedNativeRetries:value.verifiedRetries}:{}),projectionHash:value.projectionHash}:{})}
 await c.query(`INSERT INTO jobs(id,project_id,request_id,fingerprint,kind,payload,status,policy_snapshot,progress,started_at,finished_at)
    VALUES ($1,$2,$3,$4,'workflow',$5,'partial',$6,$7,now(),now())`,
   [id,project.id,body.requestId,requestFingerprint,copied,row.policy,progress])
 await c.query(`INSERT INTO pd_section_agent_runs(job_id,project_id,owner_id,outline_version,input_hash,policy_revision,plan_hash,resume_from,status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'partial')`,[id,project.id,project.owner_id,row.outlineVersion,row.inputHash,row.policyRevision,row.planHash,row.id])
 await c.query(`INSERT INTO pd_dossier_tasks(id,project_id,request_id,fingerprint,job_id,query,payload)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`,[dossierId,project.id,'job-'+id,digest({dossierId,source:row.dossierTaskId,jobId:id}),id,row.dossierQuery,dossier])
 await c.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,completion_hash,finished_at)
    VALUES ($1,$2,$3,'review',$4,'saved',$5,$6,$7,now())`,[reviewId,id,row.taskId,row.revision,value.verdict,receipt,digest({receipt,verdict:value.verdict})])
 await c.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,revision,
    candidate_id,review_id,feedback,feedback_hashes,block_reason,repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,
    final_grounding_replay_attempt_id,authorized_review_revision,authorized_revision_replay_attempt_id,review_replay_attempt_id)
   SELECT $2,task_id,position,spec,dependencies,CASE WHEN task_id=$3 AND $7::boolean THEN 'approved' ELSE state END,research_count,review_count,revision,candidate_id,
    CASE WHEN task_id=$3 THEN $4::uuid ELSE review_id END,
    CASE WHEN task_id=$3 THEN $5::text[] ELSE feedback END,
    CASE WHEN task_id=$3 THEN array_append(feedback_hashes,$6::text) ELSE feedback_hashes END,
    CASE WHEN task_id=$3 THEN CASE WHEN $7::boolean THEN NULL ELSE 'review' END ELSE block_reason END,
    repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,final_grounding_replay_attempt_id,
    authorized_review_revision,authorized_revision_replay_attempt_id,review_replay_attempt_id FROM pd_section_agent_tasks WHERE job_id=$1`,
  [row.id,id,row.taskId,reviewId,value.verdict.issues,digest(value.verdict.issues),passing])
 const drift=await c.query(`WITH source AS (SELECT * FROM pd_section_agent_tasks WHERE job_id=$1),
    child AS (SELECT * FROM pd_section_agent_tasks WHERE job_id=$2)
  SELECT 1 FROM source s FULL JOIN child z USING(task_id)
  WHERE s.task_id IS NULL OR z.task_id IS NULL OR
    (to_jsonb(s)-'job_id'-'updated_at'-'created_at' - (CASE WHEN s.task_id=$3 THEN ARRAY['review_id','feedback','feedback_hashes','block_reason','state'] ELSE ARRAY[]::text[] END))
    IS DISTINCT FROM (to_jsonb(z)-'job_id'-'updated_at'-'created_at' - (CASE WHEN s.task_id=$3 THEN ARRAY['review_id','feedback','feedback_hashes','block_reason','state'] ELSE ARRAY[]::text[] END)) LIMIT 1`,
  [row.id,id,row.taskId])
 if(drift.rowCount)throw fail()
 const {rowCount:target}=await c.query(`SELECT 1 FROM pd_section_agent_tasks WHERE job_id=$1 AND task_id=$2
  AND review_id=$3 AND candidate_id=$4 AND research_count=$5 AND review_count=$6 AND state=$7 AND block_reason IS NOT DISTINCT FROM $8::text`,
  [id,row.taskId,reviewId,row.candidateId,row.researchCount,row.reviewCount,passing?'approved':'blocked',passing?null:'review'])
 if(target!==1)throw fail()
 const moved=await c.query("UPDATE pd_section_agent_runs SET continuation_id=$2 WHERE job_id=$1 AND continuation_id IS NULL",[row.id,id])
 if(moved.rowCount!==1)throw fail()
 const {rows:[n]}=await c.query(`SELECT count(*)::int AS total,
  count(*) FILTER (WHERE state='approved')::int AS approved,count(*) FILTER (WHERE state='blocked')::int AS blocked
  FROM pd_section_agent_tasks WHERE job_id=$1`,[id])
 await c.query("UPDATE jobs SET result=$2 WHERE id=$1",[id,{response:passing?'已从原生会话归档恢复独立审核的通过结果，没有再次调用模型；原候选及其他章节不变。':'已从签名原档恢复独立审核的返修意见，没有再次调用模型；原候选及其他章节不变。',
  sectionRunId:id,counts:n,archiveOnly:true,modelRequests:0}])
 return {id,status:'partial',modelRequests:0}
}
