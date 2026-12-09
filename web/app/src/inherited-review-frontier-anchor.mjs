import {isDeepStrictEqual as equal} from 'node:util'
const before=(a,b)=>Number.isFinite(Date.parse(a))&&Number.isFinite(Date.parse(b))&&Date.parse(a)<=Date.parse(b)
export function approveInheritedReviewAnchor({row:x,origin,verifiedLineage,digest}={}){
 if(!x||!origin?.binding||verifiedLineage!==true||typeof digest!=='function')return null
 const {authorizedBy,originJobId,originChild,...binding}=x.grant??{}
 const o=origin.binding,r=x.receipt,b=x.review,session='section-review-'+x.reviewId
 if(!authorizedBy||authorizedBy!==x.ownerId||!originChild||x.candidateJob!==originJobId||origin.id!==originJobId||
  origin.policySnapshot?.revision!==x.policy||!equal(binding,o)||o.variant||o.sourceOnly!==true||
  x.state!=='approved'||!equal(x.currentTask,x.issuedTask)||x.taskId!==o.taskId||x.candidateId!==o.candidateId||x.revision!==o.revision||
  x.reviewCount!==o.reviewCount+1||!Number.isInteger(x.researchCount)||x.researchCount<1||
  !before(x.candidateFinished,x.failureFinished)||!before(x.failureFinished,x.reviewStarted)||
  !Array.isArray(x.localAttemptIds)||x.localAttemptIds.length!==1||x.localAttemptIds[0]!==x.reviewId||
  b?.decision!=='pass'||b.modelDecision!=='pass'||!equal(b.modelIssues,[])||!equal(b.issues,[])||
  r?.scope!=='section-agent'||r.role!=='review'||r.outcome!=='completed'||r.turnOutcome!=='completed'||
  r.attemptId!==x.reviewId||r.sessionId!==session||r.requestedPolicyRevision!==x.policy||r.parent?.status!=='recorded'||
  !Array.isArray(r.parent.requests)||!r.parent.requests.length||!Array.isArray(r.calls)||!r.calls.length||r.calls.length>3||
  r.parent.requests.length>r.calls.length||r.calls.some(c=>c?.sessionId!==session||!c.provider||!c.model)||
  r.actualRoute?.provider!==r.calls.at(-1)?.provider||r.actualRoute?.model!==r.calls.at(-1)?.model||r.calculations?.length||r.webFetches?.length)return null
 const {candidateHash,...candidate}=x.candidate??{}
 return candidate.finding?.taskId===x.taskId&&candidateHash===o.candidateHash&&/^[a-f0-9]{64}$/u.test(candidateHash??'')&&digest(candidate)===candidateHash?
  {taskId:x.taskId,candidateHash,verifiedIndependentResult:true}:null
}
