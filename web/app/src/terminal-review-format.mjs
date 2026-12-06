import {isDeepStrictEqual} from 'node:util'

// This is admission for ONE genuine new review, not repair or reinterpretation.
// Only clearly unbound malformed records associated with the exact signed old
// parser failure are eligible. General invalid-schema or semantic decisions are not.
const plainKeyEscapes=s=>s.replace(/\\u00([0-7][0-9a-f])/giu,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
const purelyTechnical=error=>error?.code==='SECTION_INVALID'&&error.uncertain===false&&error.message==='逐节模型须返回完整 JSON。'
const hex64=s=>typeof s==='string'&&/^[a-f0-9]{64}$/u.test(s)
const nativeReceipt=(a,policyRevision)=>a.receipt?.scope==='section-agent'&&a.receipt.role==='review'&&a.receipt.outcome==='completed'&&a.receipt.attemptId===a.id&&
 a.receipt.sessionId==='section-review-'+a.id&&a.receipt.requestedPolicyRevision===policyRevision&&
 !!a.receipt.actualRoute?.provider&&!!a.receipt.actualRoute?.model&&Array.isArray(a.receipt.parent?.requests)&&a.receipt.parent.requests.length>0&&
 Array.isArray(a.receipt.calls)&&a.receipt.calls.length>0&&!a.receipt.scopeReview
export function definitelyUnboundMalformedReview(text,expectedTaskId){
 if(typeof text!=='string'||typeof expectedTaskId!=='string'||!expectedTaskId)return false
 const raw=text.trim(),ascii=plainKeyEscapes(raw)
 if(raw.length>4096||!raw.startsWith('{')||raw.endsWith('}')||
    !/"taskId"\s*:/u.test(ascii)||!/"issues"\s*:/u.test(ascii)||
    ascii.includes(expectedTaskId)||/[a-f0-9]{64}/iu.test(ascii)||/"candidateHash"\s*:/u.test(ascii)||
    /"decision"\s*:\s*"(?:pass|revise|blocked|limited_pass)"/u.test(ascii))return false
 const starts=[],ends=[]
 for(let i=0;i<raw.length;i++)if(raw[i]==='{')starts.push(i);else if(raw[i]==='}')ends.push(i)
 if(starts.length+ends.length>32)return false
 for(const start of starts)for(const end of ends)if(end>start){
  try{JSON.parse(raw.slice(start,end+1));return false}catch{ /* omitted invalid substring */ }
 }
 return true
}

const frozen=['projectId','ownerId','outlineVersion','planHash','policyRevision']
const taskFrozen=['taskId','revision','candidateId','researchCount','reviewCount']
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k])
const zeroAttempt=(a,row)=>a?.jobId===row.jobId&&a.taskId===row.task.taskId&&a.role==='review'&&a.revision===row.task.revision&&
 a.state==='failed'&&a.result===null&&a.receipt===null&&purelyTechnical(a.failure)&&Number.isFinite(a.startedAt)&&Number.isFinite(a.finishedAt)&&a.startedAt<=a.finishedAt
// Rows of precisely the active checkpoint, two technical bridges, and paid
// original. Authoritative DB must also freeze spec/approval/dependency/evidence
// and reject sibling case grants before calling this shape verifier.
export function technicalReviewCheckpoint({rows,grant,continuationId=null,maxReviewAttempts}={}){
 if(!Array.isArray(rows)||rows.length!==4||new Set(rows.map(r=>r.jobId)).size!==4||!grant)return
 const [head,bridge2,bridge1,origin]=rows,t=head.task
 if(!t||head.continuationId!==continuationId||head.jobId!==grant.currentJobId||origin.jobId!==grant.originalJobId||
   t.taskId!==grant.taskId||t.candidateId!==grant.candidateId||!t.candidateId||!hex64(grant.candidateHash)||
   !Number.isSafeInteger(t.revision)||!Number.isSafeInteger(t.researchCount)||!Number.isSafeInteger(t.reviewCount)||
   t.reviewCount<1||!Number.isSafeInteger(maxReviewAttempts)||t.reviewCount>=maxReviewAttempts)return
 if(rows.some((r,i)=>!r.task||!same(head,r,frozen)||!same(t,r.task,taskFrozen)||r.priorTechnicalGrant===true||
   i<3&&(r.resumeFrom!==rows[i+1].jobId||!['partial','failed'].includes(r.jobState)||!['partial','blocked'].includes(r.runState)||
   r.task.reviewId!==null||r.task.state!=='blocked'||r.task.blockReason!=='review_replay_failed'||r.task.reviewReplayAttemptId!==grant.originalAttemptId)))return
 const card=origin.candidate,a=origin.attempt
 if(card?.id!==grant.candidateId||card.taskId!==t.taskId||card.revision!==t.revision||card.hash!==grant.candidateHash||
   card.role!=='research'||card.state!=='saved'||a?.id!==grant.originalAttemptId||a.jobId!==origin.jobId||a.taskId!==t.taskId||a.revision!==t.revision||
   a.role!=='review'||a.state!=='failed'||a.result!==null||!purelyTechnical(a.failure)||a.failure.promptHash!==grant.promptHash||
   a.failure.responseHash!==grant.responseHash||!hex64(grant.promptHash)||!hex64(grant.responseHash)||!nativeReceipt(a,head.policyRevision)||
   !Number.isFinite(a.finishedAt)||head.attempts?.length!==0||bridge1.attempts?.length!==1||bridge2.attempts?.length!==1||
   origin.attempts?.length!==1||origin.attempts[0]?.id!==grant.originalAttemptId)return
 if(!zeroAttempt(bridge1.attempts[0],bridge1)||!zeroAttempt(bridge2.attempts[0],bridge2)||a.finishedAt>bridge1.attempts[0].startedAt||
   bridge1.attempts[0].finishedAt>bridge2.attempts[0].startedAt)return
 return {t,origin,a}
}

export async function proveTechnicalReviewRetry({digest,verifyNativeArchive,...input}={}){
 const frame=technicalReviewCheckpoint(input)
 if(!frame)return
 const {a,t}=frame,{grant,rows:[head]}=input
 try{
  const archive=await verifyNativeArchive(a)
  const proof=archive?.proof
  if(!isDeepStrictEqual(archive?.execution,a.receipt)||proof?.attemptId!==a.id||proof.role!=='review'||proof.projectId!==head.projectId||proof.policyRevision!==head.policyRevision||
    proof.sessionId!==a.receipt.sessionId||proof.promptHash!==grant.promptHash||proof.responseHash!==grant.responseHash||
    !hex64(proof.transcriptHash)||typeof archive.prompt!=='string'||typeof archive.response!=='string'||
    digest(archive.prompt)!==grant.promptHash||digest(archive.response)!==grant.responseHash||
    !definitelyUnboundMalformedReview(archive.response,t.taskId))return
  return {...grant,transcriptHash:proof.transcriptHash,scope:'technical-review-once',revision:t.revision,
    researchCount:t.researchCount,expectedPreviousReviewCount:t.reviewCount}
 }catch{return}
}
