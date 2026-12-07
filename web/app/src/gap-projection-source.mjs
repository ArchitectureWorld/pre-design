import {omitUnsupportedDeferredExample} from './scope-aside.mjs'
import {isDeepStrictEqual} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'
import {projectReviewedGap} from './gap-projection.mjs'
export const gapProjectionMode='source-only-audited-gap-sync-v1'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
function native(r,role,id,policy){
 return r?.scope==='section-agent'&&r.role===role&&r.outcome==='completed'&&r.attemptId===id&&
  r.sessionId==='section-'+role+'-'+id&&r.requestedPolicyRevision===policy&&!!r.actualRoute?.provider&&!!r.actualRoute?.model&&
  r.turnOutcome==='completed'&&r.parent?.status==='recorded'&&Array.isArray(r.parent.requests)&&
  Array.isArray(r.calls)&&r.calls.length>=1&&r.calls.length<=(role==='review'?2:1)&&r.parent.requests.length===r.calls.length&&
  r.calls.every(c=>c?.sessionId===r.sessionId&&!!c.provider&&!!c.model)&&
  r.calls.at(-1).provider===r.actualRoute.provider&&r.calls.at(-1).model===r.actualRoute.model&&
  !r.calculations?.length&&!r.webFetches?.length
}
export async function frozenGapProjection(db,projectId,jobId,taskId,continuationId=null){
 const {rows}=await db.query(`
 SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS revision,
 t.task_id AS "taskId",t.spec AS spec,parent.job_id AS "parentJobId",t.feedback,t.revision AS "sourceRevision",t.candidate_id AS "sourceCandidateId",t.review_id AS "reviewAttemptId",
 t.research_count AS "sourceResearchCount",t.review_count AS "sourceReviewCount",
 a.result AS candidate,a.receipt AS "researchReceipt",v.result AS review,v.receipt AS "reviewReceipt"
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=j.id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=j.id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
 JOIN pd_section_agent_runs parent ON parent.job_id=r.resume_from AND parent.continuation_id=r.job_id
   AND (parent.project_id,parent.owner_id,parent.policy_revision,parent.outline_version,parent.plan_hash)=(r.project_id,r.owner_id,r.policy_revision,r.outline_version,r.plan_hash)
 JOIN jobs original ON original.id=parent.job_id AND original.project_id=j.project_id AND original.policy_snapshot=j.policy_snapshot
 WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
 AND (r.continuation_id IS NULL OR r.continuation_id=$4::uuid)
 AND t.state='blocked' AND t.block_reason='retry_limit' AND t.research_count=4
 AND ((t.review_count=4 AND t.authorized_review_revision->>'answerSentences'='true') OR
      (t.review_count=5 AND j.payload->>'repairGapConsistency'='true' AND t.authorized_review_revision->>'mode'='source-only-audited-gap-sync-v1'
       AND t.authorized_review_revision->>'sourceReviewCount'='4' AND NOT (t.authorized_review_revision?'projectionKind')))
 AND t.authorized_review_revision=j.payload#>'{sectionRecovery,authorizedReviewRevision}'
 AND nullif(t.authorized_review_revision->>'authorizedBy','') IS NOT NULL
 AND t.authorized_review_revision->>'taskId'=t.task_id
 AND t.revision=(t.authorized_review_revision->>'sourceRevision')::int+1
 AND j.payload#>>'{sectionRecovery,jobId}'=parent.job_id::text
 AND j.payload#>>'{sectionRecovery,contractHash}'=original.payload->>'sectionContractHash'
 AND a.finished_at<=v.started_at AND v.finished_at IS NOT NULL
 AND (SELECT count(*) FROM pd_section_agent_attempts x WHERE x.job_id=j.id)=2
 AND j.id=(SELECT id FROM jobs x WHERE x.project_id=$1 AND x.kind='workflow' AND x.id IS DISTINCT FROM $4::uuid ORDER BY x.created_at DESC,x.id DESC LIMIT 1)
 `,[projectId,jobId,taskId,continuationId])
 if(rows.length!==1)return null
 const r=rows[0],p=r.payload,g=p.sectionRecovery?.authorizedReviewRevision,trace=r.researchReceipt?.authorizedReviewRevision
 if(!isOriginalMaterialsLane(p)||r.policySnapshot?.revision!==r.revision||!native(r.reviewReceipt,'review',r.reviewAttemptId,r.revision)||
  !isDeepStrictEqual(r.feedback,r.review?.issues))return null
 const aside=r.sourceReviewCount===5
 if(aside){
  const receipt=r.researchReceipt
  if(receipt?.scope!=='gap-projection-editorial'||receipt.role!=='research'||receipt.calls||receipt.parent||receipt.actualRoute||receipt.attemptId||
    receipt.reviewAttemptId!==g.reviewAttemptId||receipt.sourceCandidateHash!==g.sourceCandidateHash||
    receipt.correctedCandidateHash!==g.correctedCandidateHash||receipt.correctedCandidateHash!==r.candidate?.candidateHash||
    receipt.normalizedReviewHash!==g.normalizedReviewHash)return null
  const {rows:[before]}=await db.query(`SELECT a.result AS candidate,v.result AS review,a.receipt AS study,v.receipt AS decision
   FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=t.job_id AND a.role='research' AND a.state='saved'
   JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=t.job_id AND v.role='review' AND v.state='saved'
   WHERE t.job_id=$1 AND t.task_id=$2 AND t.candidate_id=$3 AND t.review_id=$4 AND t.revision=$5 AND
    t.research_count=4 AND t.review_count=4`,[r.parentJobId,taskId,g.sourceCandidateId,g.reviewAttemptId,g.sourceRevision])
  if(!before||before.candidate?.candidateHash!==g.sourceCandidateHash||digest(before.review)!==g.normalizedReviewHash||
     !native(before.study,'research',g.sourceCandidateId,r.revision)||!native(before.decision,'review',g.reviewAttemptId,r.revision))return null
  const prior=projectReviewedGap(before.candidate,before.review),{candidateHash:oldHash,...oldCard}=before.candidate
  if(!prior||digest(oldCard)!==oldHash||
     !isDeepStrictEqual({...oldCard,finding:prior.finding,candidateHash:g.correctedCandidateHash},r.candidate))return null
 }else if(!native(r.researchReceipt,'research',r.sourceCandidateId,r.revision)||!hash(trace?.promptHash)||!hash(trace?.responseHash)||
  trace.reviewAttemptId!==g.reviewAttemptId||trace.sourceCandidateHash!==g.sourceCandidateHash||
  !Array.isArray(trace.answerPatch?.edits)||trace.answerPatch.taskId!==taskId||trace.answerPatch.candidateHash!==g.sourceCandidateHash)return null
 const {candidateHash,...card}=r.candidate??{}
 if(card.finding?.taskId!==taskId||!hash(candidateHash)||digest(card)!==candidateHash)return null
 const correction=aside?omitUnsupportedDeferredExample(r.candidate,r.review,r.spec):projectReviewedGap(r.candidate,r.review)
 if(!correction)return null
 const corrected={...card,finding:correction.finding}
 const correctedCandidateHash=digest(corrected)
 const binding={mode:gapProjectionMode,taskId,reviewAttemptId:r.reviewAttemptId,sourceCandidateId:r.sourceCandidateId,
  sourceCandidateHash:candidateHash,sourceRevision:r.sourceRevision,sourceResearchCount:r.sourceResearchCount,sourceReviewCount:r.sourceReviewCount,
  correctedCandidateHash,normalizedReviewHash:digest(r.review),...(aside?{projectionKind:'deferred-aside'}:{})}
 return {binding,value:{...corrected,candidateHash:correctedCandidateHash},id:r.id,payload:p,revision:r.revision,policySnapshot:r.policySnapshot}
}
