import {isDeepStrictEqual as equal} from 'node:util'
import {omitUnsupportedDeferredExample} from './scope-aside.mjs'
const mode='source-only-audited-gap-sync-v1'
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)

function validReview(a,policy,expected){
 const r=a?.receipt, last=r?.calls?.at?.(-1)
 return a?.role==='review'&&a.state==='saved'&&a.finishedAt&&r?.scope==='section-agent'&&
  r.role==='review'&&r.outcome==='completed'&&r.turnOutcome==='completed'&&r.attemptId===a.id&&
  r.sessionId==='section-review-'+a.id&&r.requestedPolicyRevision===policy&&r.parent?.status==='recorded'&&
  Array.isArray(r.parent.requests)&&Array.isArray(r.calls)&&r.calls.length>=1&&r.calls.length<=2&&
  r.parent.requests.length===r.calls.length&&r.calls.every(c=>c?.sessionId===r.sessionId&&!!c.provider&&!!c.model)&&
  last?.provider===r.actualRoute?.provider&&last?.model===r.actualRoute?.model&&
  !r.calculations?.length&&!r.webFetches?.length&&a.result?.decision===expected&&a.result?.modelDecision===expected
}

export function proveClosureAnchor({verifiedLineage,sourceOnly,policy,task,grant,current,prior,candidate,review,priorCandidate,priorReview,localAttemptIds,digest}){
 if(verifiedLineage!==true||sourceOnly!==true||typeof digest!=='function'||!task?.taskId||
    !grant?.authorizedBy||grant.mode!==mode||grant.projectionKind!=='deferred-aside'||grant.taskId!==task.taskId||
    task.state!=='approved'||task.blockReason!==null||task.candidateId!==candidate?.id||task.reviewId!==review?.id||
    !equal(task.grant,grant)||task.revision!==grant.sourceRevision+1||
    task.researchCount!==grant.sourceResearchCount||task.reviewCount!==grant.sourceReviewCount+1||
    !prior?.jobId||prior.jobId!==current?.resumeFrom||prior.continuationId!==current.jobId||
    candidate?.jobId!==current.jobId||review?.jobId!==current.jobId||
    priorCandidate?.jobId!==prior.jobId||priorReview?.jobId!==prior.jobId||
    [candidate,review,priorCandidate,priorReview].some(a=>a?.taskId!==task.taskId)||
    [candidate,review].some(a=>a.revision!==task.revision)||
    [priorCandidate,priorReview].some(a=>a.revision!==grant.sourceRevision)||
    candidate.role!=='research'||candidate.state!=='saved'||priorCandidate.role!=='research'||priorCandidate.state!=='saved'||
    priorCandidate.id!==grant.sourceCandidateId||priorReview.id!==grant.reviewAttemptId||
    !Array.isArray(localAttemptIds)||localAttemptIds.length!==2||new Set(localAttemptIds).size!==2||
    !localAttemptIds.includes(candidate.id)||!localAttemptIds.includes(review.id)||
    !candidate.finishedAt||!review.startedAt||new Date(candidate.finishedAt)>new Date(review.startedAt)||
    !validReview(review,policy,'pass')||!validReview(priorReview,policy,'revise'))return null
 const audit=candidate.receipt
 if(audit?.scope!=='gap-projection-editorial'||audit.role!=='research'||audit.attemptId||audit.calls||audit.parent||audit.actualRoute||
    audit.reviewAttemptId!==grant.reviewAttemptId||audit.normalizedReviewHash!==grant.normalizedReviewHash||
    audit.correctedCandidateHash!==grant.correctedCandidateHash||audit.sourceCandidateHash!==grant.sourceCandidateHash)return null
 const {candidateHash:oldHash,...old}=priorCandidate.result??{}, {candidateHash:newHash,...next}=candidate.result??{}
 if(!sha(oldHash)||oldHash!==grant.sourceCandidateHash||digest(old)!==oldHash||!sha(newHash)||
    newHash!==grant.correctedCandidateHash||digest(next)!==newHash||digest(priorReview.result)!==grant.normalizedReviewHash)return null
 const projection=omitUnsupportedDeferredExample(priorCandidate.result,priorReview.result,task.spec)
 return projection&&equal({...old,finding:projection.finding},next)?
  {taskId:task.taskId,candidateHash:newHash,verifiedIndependentResult:true}:null
}
