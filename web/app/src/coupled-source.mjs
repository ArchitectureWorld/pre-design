import {isDeepStrictEqual as same} from 'node:util'
import {applyAuthorizedCoupledRevisionFromArchive} from './review-sentence-groups.mjs'
const hex=/^[a-f\d]{64}$/u
const empty=x=>Array.isArray(x)&&!x.length
const sourceOnly=p=>p?.sectionAgents===true&&p.sectionResearchOnly===true&&p.projectSourceOnly===true&&p.policyResearch===false&&
 p.researchContinuationVersion===1&&!p.generatePresentation&&!p.publicResearch&&!p.automaticPublicResearch&&!p.scopedResearch&&!p.publicEvidence
const marker='\n任务数据：'
// Exact same candidate and reviewer must remain attached to this root task
// through every descent from the paid historical review to the live head.
const lookup=`
 WITH RECURSIVE lineage AS (
   SELECT z.*,0 depth FROM pd_section_agent_runs z WHERE z.job_id=$3 AND z.project_id=$1 AND z.owner_id=$2 AND z.continuation_id IS NOT DISTINCT FROM $6::uuid
   UNION ALL
   SELECT z.*,l.depth+1 FROM lineage l JOIN pd_section_agent_runs z ON z.job_id=l.resume_from
     AND z.project_id=l.project_id AND z.owner_id=l.owner_id AND z.continuation_id=l.job_id
   WHERE l.depth<40
 )
 SELECT j.payload,j.policy_snapshot AS policy,r.job_id AS "jobId",r.input_hash AS "inputHash",r.policy_revision AS "policyRevision",
  r.plan_hash AS "planHash",r.outline_version AS "outlineVersion",t.task_id AS "taskId",t.revision,t.spec,t.dependencies,
  t.research_count AS "researchCount",t.review_count AS "reviewCount",t.candidate_id AS "candidateId",t.review_id AS "reviewId",
  b.result AS candidate,b.receipt AS "candidateReceipt",t.authorized_review_revision AS "consumedGrant",v.result AS verdict,v.receipt AS "reviewReceipt",h.payload AS "reviewPayload",
  s.job_id AS "reviewJobId",s.policy_revision AS "reviewPolicyRevision",h.policy_snapshot AS "reviewPolicy",
  d.payload AS "dossierPayload"
 FROM lineage r JOIN jobs j ON j.id=r.job_id AND j.project_id=$1 AND j.kind='workflow' AND j.status='partial'
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$4 AND t.state='blocked' AND t.block_reason='retry_limit'
 JOIN pd_section_agent_attempts b ON b.id=t.candidate_id AND b.role='research' AND b.task_id=t.task_id AND b.revision=t.revision AND b.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.role='review' AND v.task_id=t.task_id AND v.revision=t.revision AND v.state='saved'
 JOIN lineage s ON s.job_id=v.job_id AND s.job_id=b.job_id AND s.project_id=r.project_id AND s.plan_hash=r.plan_hash
 JOIN jobs h ON h.id=s.job_id AND h.project_id=$1 AND h.kind='workflow' AND h.status='partial'
 JOIN pd_dossier_tasks d ON d.job_id=r.job_id AND d.project_id=r.project_id
 WHERE r.depth=0 AND r.status='partial' AND t.review_count>=3 AND t.research_count>=1 AND b.result->>'candidateHash'=$5
 AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL AND t.authorized_revision_replay_attempt_id IS NULL
 AND v.result->>'decision'='revise' AND v.receipt->>'scope'='section-agent' AND v.receipt->>'outcome'='completed'
 AND NOT (v.receipt ? 'scopedSourceRevision')
 AND NOT EXISTS(SELECT 1 FROM lineage l JOIN pd_section_agent_tasks z ON z.job_id=l.job_id AND z.task_id=t.task_id
  WHERE l.depth<=s.depth AND (z.candidate_id,z.review_id,z.revision,z.review_count,z.research_count,z.spec,z.dependencies,z.authorized_review_revision)
    IS DISTINCT FROM (t.candidate_id,t.review_id,t.revision,t.review_count,t.research_count,t.spec,t.dependencies,t.authorized_review_revision))
 AND NOT EXISTS(SELECT 1 FROM jobs z WHERE z.project_id=$1 AND z.status IN ('queued','running','cancelling')
  AND ($6::uuid IS NULL OR z.id<>$6::uuid))
 AND NOT EXISTS(SELECT 1 FROM jobs z WHERE z.project_id=$1 AND z.payload#>>'{sectionRecovery,scopedSourceRevision,variant}'='coupled-review'
  AND z.payload#>>'{sectionRecovery,scopedSourceRevision,taskId}'=$4 AND ($6::uuid IS NULL OR z.id<>$6::uuid))
`
export async function readCoupledScopedSource(c,{projectId,ownerId,headJobId,taskId,legacyCandidateHash,continuationId=null,
 coupled,verified,readNative,digest,reviewEvidence,sectionInputHash,normalize,strictEnvelope}){
 if(!coupled||Object.keys(coupled).sort().join(',')!=='inferenceIndex,packet,relatedIssueIndexes')return null
 const {rows}=await c.query(lookup,[projectId,ownerId,headJobId,taskId,legacyCandidateHash,continuationId])
 const row=rows[0],r=row?.reviewReceipt
 if(rows.length!==1||!sourceOnly(row.payload)||!sourceOnly(row.reviewPayload)||!same(row.policy,row.reviewPolicy)||
   row.policyRevision!==row.reviewPolicyRevision||!empty(row.dependencies)||r.attemptId!==row.reviewId||
   r.sessionId!=='section-review-'+row.reviewId||r.role!=='review'||r.turnOutcome!=='completed'||
   r.requestedPolicyRevision!==row.policyRevision||!row.verdict?.issueDetails?.length||
   sectionInputHash({payload:row.payload,policy_snapshot:row.policy,dossierTask:row.dossierPayload},row.payload.sectionContractHash)!==row.inputHash)return null
 const old=row.consumedGrant,k=row.candidateReceipt
 if(old&&(
   old.mode!=='source-only-audited-gap-sync-v1'||old.authorizedBy!==ownerId||old.taskId!==taskId||
   old.correctedCandidateHash!==legacyCandidateHash||old.sourceRevision+1!==row.revision||
   old.sourceResearchCount!==row.researchCount||old.sourceReviewCount+1!==row.reviewCount||
   k?.scope!=='gap-projection-editorial'||k.role!=='research'||k.reviewAttemptId!==old.reviewAttemptId||
   k.correctedCandidateHash!==old.correctedCandidateHash||k.sourceCandidateHash!==old.sourceCandidateHash||
   k.normalizedReviewHash!==old.normalizedReviewHash||
   ![old.normalizedReviewHash,old.sourceCandidateHash,old.reviewArchiveHash].every(h=>hex.test(h??''))
 ))return null
 const evidence=reviewEvidence(row.candidate,[])
 if(!same(evidence,row.candidate.evidence))return null
 let proof=verified
 if(readNative){
  const archive=await readNative(row)
  const p=archive?.proof,raw=archive&&strictEnvelope(archive.response,row.taskId,legacyCandidateHash)
  if(!p||!raw||raw!==archive.response.trim()||p.attemptId!==row.reviewId||p.projectId!==projectId||
    p.sessionId!==r.sessionId||p.role!=='review'||p.policyRevision!==row.policyRevision||
    ![p.transcriptHash,p.promptHash,p.responseHash].every(x=>hex.test(x??''))||
    p.promptHash!==digest(archive.prompt)||p.responseHash!==digest(archive.response)||
    !same(archive.execution,r)||!empty(archive.materialReads)||!empty(archive.webReads))return null
  const at=archive.prompt.lastIndexOf(marker)
  if(at<0)return null
  let data
  try{data=JSON.parse(archive.prompt.slice(at+marker.length))}catch{return null}
  if(data?.task?.id!==taskId||data.candidateHash!==legacyCandidateHash||!same(data.finding,row.candidate.finding)||
    !same(data.evidence,evidence.map(({snapshot,...e},index)=>({index,...e})))||!same(normalize(raw,row,evidence,data),row.verdict))return null
  proof={envelope:raw,archiveIdentity:{sessionId:p.sessionId,sourceAttemptId:p.attemptId,policyRevision:p.policyRevision,transcriptHash:p.transcriptHash,
    responseHash:p.responseHash,receiptHash:digest(r)}}
 }
 const identity=proof?.archiveIdentity
 if(!identity||!hex.test(identity.transcriptHash??'')||!hex.test(identity.responseHash??'')||
   identity.sourceAttemptId!==row.reviewId||identity.sessionId!==r.sessionId||identity.policyRevision!==row.policyRevision||
   identity.receiptHash!==digest(r)||typeof proof.envelope!=='string'||digest(proof.envelope)!==identity.responseHash)return null
 const slot=row.candidate.finding?.conclusions?.[coupled.inferenceIndex]
 if(!slot)return null
 const trusted={taskId,candidateHash:legacyCandidateHash,verdictHash:digest(row.verdict),packetHash:digest(coupled.packet),
  reviewEnvelopeHash:digest(proof.envelope),inferenceIndex:coupled.inferenceIndex,inferenceBeforeHash:digest(slot),relatedIssueIndexes:coupled.relatedIssueIndexes}
 const corrected=applyAuthorizedCoupledRevisionFromArchive({candidate:row.candidate,verdict:row.verdict,verifiedEnvelope:proof.envelope,
   packet:coupled.packet,grant:trusted,digest})
 if(!corrected||corrected.candidateHash===legacyCandidateHash)return null
 return {row,corrected,grant:{kind:'signed-source-projection-v1',variant:'coupled-review',headJobId,taskId,oldCandidateHash:legacyCandidateHash,
  oldCandidateId:row.candidateId,oldReviewId:row.reviewId,nativeAttemptId:row.reviewId,sourceRevision:row.revision,
  sourceReviewCount:row.reviewCount,sourceResearchCount:row.researchCount,projectionHash:digest({trusted,identity,priorUsedGrant:old?digest(old):null}),
  correctedCandidateHash:corrected.candidateHash,receiptHash:identity.receiptHash,policyRevision:row.policyRevision,outlineVersion:row.outlineVersion,
  coupled,verified:proof}}
}
