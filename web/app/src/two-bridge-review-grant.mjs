import {exactArchivedReviewEnvelope} from './exact-review-envelope.mjs'

const hex64=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value)
const sameKeys=(a,b,keys)=>keys.every(k=>a[k]===b[k])
const frame=['projectId','ownerId','outlineVersion','planHash','policyRevision']
const frozenTask=['taskId','revision','candidateId','researchCount','reviewCount']
const parseError=error=>error?.code==='SECTION_INVALID'&&error.uncertain===false&&error.message==='逐节模型须返回完整 JSON。'
const terminalZeroCall=(attempt,bridge)=>attempt?.jobId===bridge.jobId&&attempt.taskId===bridge.task.taskId&&attempt.revision===bridge.task.revision&&attempt.role==='review'&&attempt.state==='failed'&&attempt.receipt===null&&attempt.result===null&&parseError(attempt.failure)

// Data must be read from canonical, locked DB rows and verified replay worker.
// `grant` is a server-constructed one-off authorization, NEVER request-body data.
// This pure check does not authorize any job/persistence by itself.
export function validateExplicitTwoBridgeFrame({grant,current,prior,original,continuationId=null}={}){
 if(typeof grant?.taskId!=='string'||!grant.taskId||!hex64(grant.candidateHash)||!hex64(grant.promptHash)||!hex64(grant.responseHash)||
   ![grant.currentJobId,grant.priorJobId,grant.originalJobId,grant.originalAttemptId,grant.candidateId].every(x=>typeof x==='string'&&x.length))return
 if(new Set([grant.currentJobId,grant.priorJobId,grant.originalJobId]).size!==3||
   current?.jobId!==grant.currentJobId||prior?.jobId!==grant.priorJobId||original?.jobId!==grant.originalJobId||
   current.resumeFrom!==prior.jobId||prior.resumeFrom!==original.jobId||current.continuationId!==continuationId)return
 if(frame.some(k=>current[k]===undefined||current[k]===null)||![prior,original].every(row=>sameKeys(current,row,frame)))return
 const a=current.task,b=prior.task,c=original.task
 if(!a||!b||!c||a.taskId!==grant.taskId||a.candidateId!==grant.candidateId||
   original.candidate?.id!==grant.candidateId||original.candidate?.hash!==grant.candidateHash||
   original.candidate?.role!=='research'||original.candidate?.state!=='saved'||
   ![b,c].every(task=>sameKeys(a,task,frozenTask))||
   !Number.isSafeInteger(a.revision)||!Number.isSafeInteger(a.researchCount)||!Number.isSafeInteger(a.reviewCount))return
 for(const bridge of [current,prior]){
  const t=bridge.task
  if(!['partial','failed'].includes(bridge.jobState)||!['partial','blocked'].includes(bridge.runState)||
    t.state!=='blocked'||t.blockReason!=='review_replay_failed'||t.reviewId!==null||
    t.reviewReplayAttemptId!==grant.originalAttemptId||!Array.isArray(bridge.sameRevisionReviewAttempts)||
    bridge.sameRevisionReviewAttempts.length!==1||!terminalZeroCall(bridge.sameRevisionReviewAttempts[0],bridge))return
 }
 const native=original.attempt
 if(native?.id!==grant.originalAttemptId||native.jobId!==original.jobId||native.taskId!==a.taskId||native.revision!==a.revision||
   native.role!=='review'||native.state!=='failed'||native.result!==null||!parseError(native.failure)||
   native.failure.promptHash!==grant.promptHash||native.failure.responseHash!==grant.responseHash||
   native.receipt?.attemptId!==native.id||native.receipt.role!=='review'||native.receipt.outcome!=='completed'||
   native.receipt.scope!=='section-agent'||native.receipt.sessionId!=='section-review-'+native.id||
   native.receipt.requestedPolicyRevision!==current.policyRevision||
   !native.receipt.parent?.requests?.length||!native.receipt.calls?.length||
   !native.receipt.actualRoute?.provider||!native.receipt.actualRoute?.model||native.receipt.scopeReview)return
 const previous=prior.sameRevisionReviewAttempts[0],latest=current.sameRevisionReviewAttempts[0]
 if(![native.finishedAt,previous.startedAt,previous.finishedAt,latest.startedAt,latest.finishedAt].every(Number.isFinite)||
   !(native.finishedAt<=previous.startedAt&&previous.startedAt<=previous.finishedAt&&previous.finishedAt<=latest.startedAt&&latest.startedAt<=latest.finishedAt))return
 return {native,task:a}
}

export async function proveExplicitTwoBridgeReview({verifyArchive,digest,validateReview,...frame}={}){
 const validated=validateExplicitTwoBridgeFrame(frame)
 if(!validated)return
 const {native,task:a}=validated,{current,original,grant}=frame
 try{
  // verifyArchive must be the existing authenticating archive read with all
  // expected native worker/attempt/session/route/receipt and frozen prompt checks.
  const archive=await verifyArchive(native)
  const proof=archive?.proof
  if(!proof||proof.attemptId!==native.id||proof.role!=='review'||proof.sessionId!==native.receipt.sessionId||
    proof.projectId!==current.projectId||proof.policyRevision!==current.policyRevision||
    proof.promptHash!==grant.promptHash||proof.responseHash!==grant.responseHash||!hex64(proof.transcriptHash)||
    typeof archive.prompt!=='string'||typeof archive.response!=='string'||
    digest(archive.prompt)!==grant.promptHash||digest(archive.response)!==grant.responseHash)return
  const body=exactArchivedReviewEnvelope(archive.response,a.taskId,grant.candidateHash)
  if(!body)return
  // The existing semantic gate may return pass, revise, OR blocked; preserve
  // that outcome instead of treating a successful replay as an approval.
  const review=await validateReview(body,original)
  if(!['pass','revise','blocked'].includes(review?.decision)||!Array.isArray(review.issues))return
  return {taskId:a.taskId,candidateId:a.candidateId,candidateHash:grant.candidateHash,originalAttemptId:native.id,proof,
    reviewedEnvelopeHash:digest(body),review,researchCount:a.researchCount,reviewCount:a.reviewCount}
 }catch{return}
}

