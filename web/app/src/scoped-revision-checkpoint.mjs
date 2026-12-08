import {projectDocumentedListGap} from './documented-list-gap.mjs'
import {readCoupledScopedSource} from './coupled-source.mjs'
import {classifyMissingAuditReference} from './audit-scope.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {randomUUID} from 'node:crypto'
import {bindScopedSourceRevision,applyScopedSourceRevision,materializeScopedSourcePacket} from './scoped-source-revision.mjs'
const HEX=/^[0-9a-f]{64}$/u
const sourceOnly=p=>p?.sectionAgents===true&&p.sectionResearchOnly===true&&p.projectSourceOnly===true&&p.policyResearch===false&&
  p.researchContinuationVersion===1&&!p.generatePresentation&&!p.publicResearch&&!p.automaticPublicResearch&&!p.scopedResearch&&!p.publicEvidence
const reject=()=>Object.assign(new Error('原件返修的已签名意见、证据范围或独立审核次数已变化。'),{code:'SECTION_SCOPED_REVISION_MISMATCH',statusCode:409})
export async function readScopedRevisionSource(c,{projectId,ownerId,headJobId,taskId,legacyCandidateHash,continuationId=null,variant=undefined,coupled,verified,strictEnvelope,normalize,readNative,digest,reviewEvidence,sectionInputHash}){
 if(variant==='coupled-review')return await readCoupledScopedSource(c,{projectId,ownerId,headJobId,taskId,legacyCandidateHash,
   continuationId,coupled,verified,strictEnvelope,normalize,readNative,digest,reviewEvidence,sectionInputHash})
 const documented=variant==='documented-list',audit=variant==='audit-context'
 if(variant!==undefined&&!audit&&!documented)return null
 const {rows}=await c.query(`
  SELECT j.payload,j.policy_snapshot AS policy,r.job_id AS "jobId",r.input_hash AS "inputHash",r.policy_revision AS "policyRevision",
    r.plan_hash AS "planHash",r.outline_version AS "outlineVersion",t.task_id AS "taskId",t.revision,t.spec,t.dependencies,
    t.research_count AS "researchCount",t.review_count AS "reviewCount",
    t.candidate_id AS "candidateId",t.review_id AS "reviewId",b.result AS candidate,b.receipt AS "candidateReceipt",b.job_id AS "candidateJobId",v.result AS verdict,v.receipt,
    d.payload AS "dossierPayload",a.failure AS "nativeFailure",a.receipt AS "nativeReceipt",
    native.id AS "nativeJobId",native.payload AS "nativePayload",native.policy_snapshot AS "nativePolicy",a.id AS "nativeAttemptId"
  FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
  JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$4
  JOIN pd_section_agent_attempts b ON b.id=t.candidate_id AND b.role='research' AND b.task_id=t.task_id AND b.revision=t.revision AND b.state='saved'
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=j.id AND v.role='review' AND v.task_id=t.task_id AND v.revision=t.revision AND v.state='saved'
  JOIN jobs native ON native.id=r.resume_from AND native.project_id=j.project_id AND native.kind='workflow' AND native.status='partial'
  JOIN pd_section_agent_attempts a ON a.job_id=native.id AND a.task_id=t.task_id AND a.revision=t.revision
   AND a.role='review' AND a.state=CASE WHEN $7::boolean THEN 'failed' ELSE 'uncertain' END AND a.id::text=v.receipt->>'sourceAttemptId'
  JOIN pd_dossier_tasks d ON d.job_id=r.job_id AND d.project_id=r.project_id
  WHERE j.id=$3 AND j.project_id=$1 AND r.owner_id=$2 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
   AND r.continuation_id IS NOT DISTINCT FROM $6::uuid AND t.state='blocked' AND t.block_reason='review'
   AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
   AND b.result->>'candidateHash'=$5 AND v.result->>'decision'='revise'
   AND v.receipt->>'scope'=CASE WHEN $7::boolean THEN 'scoped-archive-review-v1' ELSE 'frozen-literal-archive-review-v1' END
   AND (NOT $7::boolean OR (b.job_id=native.id AND a.result IS NULL))
   AND NOT EXISTS(SELECT 1 FROM jobs z WHERE z.project_id=$1 AND z.status IN ('queued','running','cancelling')
      AND ($6::uuid IS NULL OR z.id<>$6::uuid))
  `,[projectId,ownerId,headJobId,taskId,legacyCandidateHash,continuationId,audit||documented])
 const row=rows[0],link=row?.payload?.sectionRecovery?.archiveOnlyFrozenReview,receipt=row?.receipt
 if(rows.length!==1||!sourceOnly(row.payload)||!link||link.taskId!==taskId||row.payload.sectionRecovery.jobId!==row.nativeJobId||
    !same(row.nativePolicy,row.policy)||row.policyRevision!==row.policy?.revision||!Array.isArray(row.dependencies)||row.dependencies.length||
    receipt.role!=='review'||receipt.candidateHash!==legacyCandidateHash||receipt.modelRequestsInThisJob!==0||
    link.sourceAttemptId!==receipt.sourceAttemptId||link.transcriptHash!==receipt.transcriptHash||
    receipt.sourceJobId!==row.nativeJobId||row.nativeAttemptId!==link.sourceAttemptId||
    ((audit||documented)?(row.nativeFailure?.code!=='SECTION_REPLAY_UNAVAILABLE'||row.nativeFailure.uncertain!==false):
      (row.nativeFailure?.code!=='SECTION_RECEIPT_MISSING'||row.nativeFailure.uncertain!==true))||
    row.nativeReceipt?.outcome!=='completed'||row.nativeReceipt.attemptId!==row.nativeAttemptId||
    ![receipt.transcriptHash,receipt.promptHash,receipt.responseHash].every(x=>HEX.test(x??''))||
    receipt.promptHash!==row.nativeFailure.promptHash||receipt.responseHash!==row.nativeFailure.responseHash||
    sectionInputHash({payload:row.payload,policy_snapshot:row.policy,dossierTask:row.dossierPayload},row.payload.sectionContractHash)!==row.inputHash)return null
 if(audit||documented){
  const g=row.nativePayload?.sectionRecovery?.scopedSourceRevision,card=row.candidateReceipt
  if(!g||!sourceOnly(row.nativePayload)||(documented?g.variant!=='coupled-review':g.variant!==undefined)||g.kind!=='signed-source-projection-v1'||
    g.authorizedBy!==ownerId||g.taskId!==taskId||g.correctedCandidateHash!==legacyCandidateHash||
    row.candidateJobId!==row.nativeJobId||link.variant!=='scoped-projection'||link.projectionHash!==g.projectionHash||
    !HEX.test(g.projectionHash??'')||g.oldCandidateHash===legacyCandidateHash||card?.scope!=='signed-original-source-projection'||
    card.candidateHash!==legacyCandidateHash||card.sourceReviewId!==g.oldReviewId||card.sourceJobId!==g.headJobId||
    card.projectionHash!==g.projectionHash||card.modelRequests!==0||row.revision!==g.sourceRevision+1||
    row.reviewCount!==g.sourceReviewCount+1||row.researchCount!==g.sourceResearchCount||
    g.policyRevision!==row.policyRevision||g.outlineVersion!==row.outlineVersion)return null
  const {candidateHash,...candidateBody}=row.candidate
  if(documented){
   if(g.verified?.archiveIdentity?.sourceAttemptId!==g.oldReviewId||
      !HEX.test(g.verified.archiveIdentity.transcriptHash??'')||!g.coupled||
      receipt.originalNativeRequests!==2||receipt.originalNativeCalls!==2||
      !same(row.nativeReceipt.parent?.requests.map(x=>x.sessionId),[row.nativeReceipt.sessionId,row.nativeReceipt.sessionId]))return null
   const projected=projectDocumentedListGap({candidate:row.candidate,verdict:row.verdict,digest})
   if(!projected)return null
   const {value,...proof}=projected
   const grant={kind:'signed-source-projection-v1',variant,headJobId,taskId,oldCandidateHash:legacyCandidateHash,
    oldCandidateId:row.candidateId,oldReviewId:row.reviewId,nativeAttemptId:row.nativeAttemptId,
    sourceRevision:row.revision,sourceReviewCount:row.reviewCount,sourceResearchCount:row.researchCount,
    projectionHash:digest({priorProjection:g.projectionHash,proof}),correctedCandidateHash:value.candidateHash,
    receiptHash:digest(receipt),policyRevision:row.policyRevision,outlineVersion:row.outlineVersion}
   return {row,grant,corrected:value}
  }
  const plan=classifyMissingAuditReference({candidate:row.candidate,task:row.spec,verdict:row.verdict})
  if(!plan||digest(candidateBody)!==candidateHash)return null
  const grant={kind:'signed-source-projection-v1',variant,headJobId,taskId,oldCandidateHash:legacyCandidateHash,
    oldCandidateId:row.candidateId,oldReviewId:row.reviewId,nativeAttemptId:row.nativeAttemptId,
    sourceRevision:row.revision,sourceReviewCount:row.reviewCount,sourceResearchCount:row.researchCount,
    auditPacketHash:digest(plan.packet),projectionHash:digest({priorProjection:g.projectionHash,...plan}),
    correctedCandidateHash:candidateHash,receiptHash:digest(receipt),policyRevision:row.policyRevision,outlineVersion:row.outlineVersion}
  return {row,grant,corrected:row.candidate}
 }
 const evidence=reviewEvidence(row.candidate,[]),options={candidate:row.candidate,verdict:row.verdict,evidence,digest}
 const plan=bindScopedSourceRevision(options),packet=materializeScopedSourcePacket(plan)
 const corrected=applyScopedSourceRevision({...options,plan,packet})
 if(!corrected||corrected.candidateHash===legacyCandidateHash)return null
 const grant={kind:'signed-source-projection-v1',headJobId,taskId,oldCandidateHash:legacyCandidateHash,
  oldCandidateId:row.candidateId,oldReviewId:row.reviewId,nativeAttemptId:row.nativeAttemptId,
  sourceRevision:row.revision,sourceReviewCount:row.reviewCount,sourceResearchCount:row.researchCount,
  projectionHash:digest(plan),correctedCandidateHash:corrected.candidateHash,receiptHash:digest(receipt),
  policyRevision:row.policyRevision,outlineVersion:row.outlineVersion}
 return {row,grant,corrected}
}

export async function openScopedRevisionCandidate(c,{jobId,projectId,ownerId,grant,sourceLoader,digest}){
 const scoped=await sourceLoader(c,{projectId,ownerId,headJobId:grant.headJobId,taskId:grant.taskId,legacyCandidateHash:grant.oldCandidateHash,variant:grant.variant,coupled:grant.coupled,verified:grant.verified,continuationId:jobId})
 if(!scoped||grant.authorizedBy!==ownerId||!same(scoped.grant,(( {authorizedBy,...g})=>g)(grant)))throw reject()
 const id=randomUUID(),next=grant.sourceRevision+1
 const receipt={scope:'signed-original-source-projection',role:'research',sourceJobId:grant.headJobId,
   sourceCandidateId:grant.oldCandidateId,sourceReviewId:grant.oldReviewId,candidateHash:grant.correctedCandidateHash,
   projectionHash:grant.projectionHash,modelRequests:0}
 await c.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,completion_hash,finished_at)
   VALUES ($1,$2,$3,'research',$4,'saved',$5,$6,$7,now())`,
  [id,jobId,grant.taskId,next,scoped.corrected,receipt,digest({receipt,result:scoped.corrected})])
 await c.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,revision,
  candidate_id,review_id,feedback,feedback_hashes,block_reason,repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,
  final_grounding_replay_attempt_id,authorized_review_revision,authorized_revision_replay_attempt_id,review_replay_attempt_id)
 SELECT $2,task_id,position,spec,dependencies, CASE WHEN task_id=$3 THEN 'awaiting_review' ELSE state END,
  research_count,review_count,CASE WHEN task_id=$3 THEN $5::int ELSE revision END,
  CASE WHEN task_id=$3 THEN $4::uuid ELSE candidate_id END,CASE WHEN task_id=$3 THEN NULL ELSE review_id END,
  CASE WHEN task_id=$3 THEN '{}'::text[] ELSE feedback END,feedback_hashes,
  CASE WHEN task_id=$3 THEN NULL ELSE block_reason END,
  repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,final_grounding_replay_attempt_id,CASE WHEN task_id=$3 AND $6::boolean THEN NULL ELSE authorized_review_revision END,
  authorized_revision_replay_attempt_id,review_replay_attempt_id FROM pd_section_agent_tasks WHERE job_id=$1`,
 [grant.headJobId,jobId,grant.taskId,id,next,grant.variant==='coupled-review'])
 const check=await c.query(`WITH old AS (SELECT * FROM pd_section_agent_tasks WHERE job_id=$1),
 new AS (SELECT * FROM pd_section_agent_tasks WHERE job_id=$2)
 SELECT 1 FROM old o FULL JOIN new n USING(task_id)
 WHERE o.task_id IS NULL OR n.task_id IS NULL OR
  (to_jsonb(n)-'job_id'-'created_at'-'updated_at') IS DISTINCT FROM
  ((to_jsonb(o)-'job_id'-'created_at'-'updated_at') || CASE WHEN o.task_id=$3 THEN jsonb_build_object(
   'state','awaiting_review','revision',$5::int,'candidate_id',$4::uuid,'review_id',NULL,'feedback',to_jsonb('{}'::text[]),'block_reason',NULL) || CASE WHEN $6::boolean THEN jsonb_build_object('authorized_review_revision',NULL) ELSE '{}'::jsonb END
   ELSE '{}'::jsonb END) LIMIT 1`,[grant.headJobId,jobId,grant.taskId,id,next,grant.variant==='coupled-review'])
 if(check.rowCount)throw reject()
}
export async function assertScopedRevisionReview(c,{jobId,task,grant,role}){
 if(role!=='review'||task.task_id!==grant.taskId||task.revision!==grant.sourceRevision+1||
    task.review_count!==grant.sourceReviewCount||task.research_count!==grant.sourceResearchCount||
    task.candidate?.candidateHash!==grant.correctedCandidateHash)throw reject()
 const {rowCount}=await c.query(`SELECT 1 FROM pd_section_agent_attempts a WHERE a.id=$2 AND a.job_id=$1 AND a.task_id=$3
   AND a.state='saved' AND a.role='research' AND a.receipt->>'scope'='signed-original-source-projection'
   AND a.receipt->>'sourceReviewId'=$4 AND a.receipt->>'projectionHash'=$5
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts v WHERE v.job_id=$1 AND v.id<>a.id)`,
   [jobId,task.candidate_id,grant.taskId,grant.oldReviewId,grant.projectionHash])
 if(rowCount!==1)throw reject()
}
