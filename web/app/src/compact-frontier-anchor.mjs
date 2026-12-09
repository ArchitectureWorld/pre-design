import {isDeepStrictEqual} from 'node:util'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const when=t=>Date.parse(t)
export function proveCompactFrontierAnchor({grant,prior,task,policy,headId,parentId,attempts,localAttemptIds}){
 if(!grant||!prior||!task||!headId||!parentId)return null
 const {authorizedBy,...proof}=grant
 if(!authorizedBy||authorizedBy!==grant.ownerId||!isDeepStrictEqual(proof,prior)||
    parentId!==prior.headJobId||prior.policyRevision!==policy||
    task.taskId!==prior.taskId||task.state!=='approved'||task.signedApproval!==true||
    task.revision!==0||task.researchCount!==2||task.reviewCount!==1||!hash(task.candidateHash)||
    !Array.isArray(attempts)||attempts.length!==2||
    !Array.isArray(localAttemptIds)||localAttemptIds.length!==2||
    new Set(localAttemptIds).size!==2||!localAttemptIds.includes(task.candidateId)||!localAttemptIds.includes(task.reviewId))return null
 const c=attempts.find(x=>x.id===task.candidateId),v=attempts.find(x=>x.id===task.reviewId)
 const native=(x,role)=>x?.jobId===headId&&x.taskId===task.taskId&&x.role===role&&x.state==='saved'&&x.revision===0&&
  Number.isFinite(when(x.startedAt))&&Number.isFinite(when(x.finishedAt))&&when(x.startedAt)<=when(x.finishedAt)&&
  x.receipt?.scope==='section-agent'&&x.receipt.role===role&&x.receipt.attemptId===x.id&&
  x.receipt.sessionId==='section-'+role+'-'+x.id&&x.receipt.requestedPolicyRevision===policy&&
  x.receipt.outcome==='completed'&&x.receipt.turnOutcome==='completed'&&x.receipt.parent?.status==='recorded'&&
  x.receipt.parent.requests?.length>0&&x.receipt.calls?.length>0
 if(!native(c,'research')||!native(v,'review')||when(c.finishedAt)>when(v.startedAt)||
    c.result?.finding?.taskId!==task.taskId||c.result.candidateHash!==task.candidateHash||
    !v.result||Object.hasOwn(v.result,'taskId')&&v.result.taskId!==task.taskId||
    Object.hasOwn(v.result,'candidateHash')&&v.result.candidateHash!==task.candidateHash||
    v.result.decision!=='pass'||v.result.modelDecision!=='pass')return null
 return {taskId:task.taskId,candidateHash:task.candidateHash,verifiedIndependentResult:true}
}
