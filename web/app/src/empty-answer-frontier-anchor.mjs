import {isDeepStrictEqual as equal} from 'node:util'
import {bindReviewedAnswerSentences,decodeBoundAnswerPatch} from './answer-spans.mjs'
import {bindEmptyReviewAnswer} from './section-source-amendment.mjs'
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const receipt=(a,role,policy)=>{
 const r=a?.receipt, calls=r?.calls,session='section-'+role+'-'+a?.id
 return a?.role===role&&a.state==='saved'&&Number.isFinite(Date.parse(a.finishedAt))&&
  r?.scope==='section-agent'&&r.role===role&&r.outcome==='completed'&&r.turnOutcome==='completed'&&
  r.attemptId===a.id&&r.sessionId===session&&r.requestedPolicyRevision===policy&&r.parent?.status==='recorded'&&
  Array.isArray(r.parent.requests)&&r.parent.requests.length>=1&&Array.isArray(calls)&&calls.length>=1&&calls.length<=3&&
  r.parent.requests.length<=calls.length&&calls.every(c=>c?.sessionId===session&&c.provider&&c.model)&&
  r.actualRoute?.provider===calls.at(-1).provider&&r.actualRoute?.model===calls.at(-1).model&&
  !r.calculations?.length&&!r.webFetches?.length
}
const before=(x,y)=>Number.isFinite(Date.parse(x))&&Number.isFinite(Date.parse(y))&&Date.parse(x)<=Date.parse(y)

// Only stored authenticated evidence is accepted; by construction this does
// not infer a child's readiness from a cosmetic edit, model intent or text.
export function proveEmptyAnswerFrontierAnchor({sourceOnly,verifiedLineage,policy,ownerId,grant,task,
 headId,parentId,parentContinuation,parentPayload,priorCandidate,priorReview,candidate,review,localAttemptIds,digest}={}){
 const last=parentPayload?.sectionRecovery?.outputLimitReview
 if(sourceOnly!==true||verifiedLineage!==true||typeof digest!=='function'||!ownerId||grant?.authorizedBy!==ownerId||
  grant.emptyReviewAnswer!==true||grant.consistency!==true||grant.answerSentences!==true||grant.mode!==undefined||
  grant.sourceRevision!==0||grant.sourceResearchCount!==1||grant.sourceReviewCount!==2||grant.taskId!==task?.taskId||
  grant.allowAnswer!==true||grant.targets?.length!==0||grant.allowOriginalRead||grant.allowAppendGaps||grant.gapTargets||
  !headId||!parentId||headId===parentId||parentContinuation!==headId||
  parentPayload?.projectSourceOnly!==true||parentPayload.sectionResearchOnly!==true||parentPayload.researchEditorialScope!==true||
  parentPayload.retryOutputLimitedReviewTask!==task.taskId||last?.variant!=='empty-completed'||last.sourceOnly!==true||
  last.taskId!==task.taskId||last.candidateId!==grant.sourceCandidateId||last.candidateHash!==grant.sourceCandidateHash||
  !priorCandidate?.jobId||priorCandidate.jobId!==parentPayload.sectionRecovery.jobId||
  priorCandidate.jobId===headId||priorCandidate.jobId===parentId||priorReview?.jobId!==parentId||candidate?.jobId!==headId||review?.jobId!==headId||
  priorCandidate.id!==grant.sourceCandidateId||priorReview.id!==grant.reviewAttemptId||task.candidateId!==candidate.id||task.reviewId!==review.id||
  task.state!=='approved'||task.reason!==null||task.revision!==1||task.researchCount!==2||task.reviewCount!==3||
  !equal(task.grant,grant)||[priorCandidate,priorReview,candidate,review].some(x=>x.taskId!==task.taskId)||
  [priorCandidate,priorReview].some(x=>x.revision!==0)||[candidate,review].some(x=>x.revision!==1)||
  !Array.isArray(localAttemptIds)||localAttemptIds.length!==2||candidate.id===review.id||
  !localAttemptIds.includes(candidate.id)||!localAttemptIds.includes(review.id)||
  !before(priorCandidate.finishedAt,priorReview.startedAt)||!before(priorReview.finishedAt,candidate.startedAt)||
  !before(candidate.finishedAt,review.startedAt)||!receipt(candidate,'research',policy)||!receipt(priorCandidate,'research',policy)||
  !receipt(review,'review',policy)||!receipt(priorReview,'review',policy)||
  review.result?.decision!=='pass'||review.result?.modelDecision!=='pass'||!equal(review.result.issues,[])||
  !equal(review.result.modelIssues,[])||!equal(bindEmptyReviewAnswer(priorCandidate.result,priorReview.result),grant.sourceMaterialIds))return null
 const trace=candidate.receipt.authorizedReviewRevision
 if(trace?.reviewAttemptId!==grant.reviewAttemptId||trace.sourceCandidateHash!==grant.sourceCandidateHash||
    !sha(trace.promptHash)||!sha(trace.responseHash))return null
 const {candidateHash:oldHash,...old}=priorCandidate.result??{}, {candidateHash:newHash,...next}=candidate.result??{}
 if(!sha(oldHash)||!sha(newHash)||oldHash===newHash||oldHash!==grant.sourceCandidateHash||
    digest(old)!==oldHash||digest(next)!==newHash||!Array.isArray(old.evidence)||!Array.isArray(next.evidence)||
    !equal(old.evidence,next.evidence.slice(0,old.evidence.length)))return null
 const scope=bindReviewedAnswerSentences(priorCandidate.result,priorReview.result)
 const answer=decodeBoundAnswerPatch(trace.answerPatch,task.taskId,oldHash,old.finding.answer,scope)
 return answer!==null&&equal({...old,evidence:null,finding:{...old.finding,answer}},{...next,evidence:null})?
  {taskId:task.taskId,candidateHash:newHash,verifiedIndependentResult:true}:null
}
