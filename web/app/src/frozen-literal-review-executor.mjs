import {isDeepStrictEqual as same} from 'node:util'
const hex=/^[0-9a-f]{64}$/u
const verdicts=new Set(['pass','revise','blocked'])
const noRead=value=>Array.isArray(value)&&value.length===0
function refuse(code,message){
 throw Object.assign(new Error(message),{code})
}
const deny=(message)=>refuse('SECTION_REVIEW_REPLAY_SOURCE',message)
const receipt=(message)=>refuse('SECTION_RECEIPT_MISSING',message)
const noSideEffects=Object.freeze({readMaterial:false,readWeb:false,calculate:false})

// The scheduler owns the durable, one-use claim. This worker verifies one
// native dispatch and never retries or writes a task/approval on its own.
export async function runFrozenLiteralReview({grant,claim,projectId,policyRevision,source,prompt,digest,
 stillCurrent,readArchive,invoke,readPromptData,normalize,originalConflict,strictEnvelope}){
 if(!grant||!claim||!source||!projectId||!Number.isSafeInteger(policyRevision)||
    grant.policyRevision!==policyRevision||claim.role!=='review'||claim.replayOnly||claim.scoped||
    grant.taskId!==claim.taskId||grant.candidateId!==claim.candidateId||grant.candidateHash!==claim.candidate?.candidateHash||
    !hex.test(grant.candidateHash??'')||grant.revision!==claim.revision||grant.researchCount!==claim.researchCount||
    grant.reviewCount!==2||claim.reviewCount!==grant.reviewCount+1||
    !claim.attemptId||claim.attemptId===grant.oldReviewId||source.attemptId!==grant.oldReviewId||
    source.jobId!==grant.sourceJobId||!source.execution?.sessionId)
  deny('补审必须绑定同一候选、原审核与一次剩余领取。')
 await stillCurrent()
 const old=await readArchive({attemptId:source.attemptId,execution:source.execution})
 const oldProof=old?.proof
 if(!oldProof||oldProof.attemptId!==source.attemptId||oldProof.role!=='review'||oldProof.projectId!==projectId||
    oldProof.policyRevision!==policyRevision||oldProof.sessionId!==source.execution.sessionId||!same(old.execution,source.execution)||
    oldProof.transcriptHash!==grant.transcriptHash||!hex.test(oldProof.transcriptHash??'')||
    typeof old.prompt!=='string'||typeof old.response!=='string'||
    oldProof.promptHash!==grant.promptHash||oldProof.promptHash!==digest(old.prompt)||
    oldProof.responseHash!==grant.responseHash||oldProof.responseHash!==digest(old.response)||
    !noRead(old.materialReads)||!noRead(old.webReads))
  deny('无法验证原生审核的签名与受限读取范围。')
 const data=readPromptData(prompt),oldData=readPromptData(old.prompt)
 // The task projection is verified by the archive binding builder. Never
 // replace its evidence or interpreted candidate here.
 if(!data||!oldData||data.candidateHash!==grant.candidateHash||!same(data,oldData)||
    originalConflict(old.response,oldData,'source')?.code!=='SECTION_REVIEW_LITERAL_CONFLICT')
  deny('原误报或冻结审核任务已变化。')
 await stillCurrent()
 const result=await invoke(prompt,noSideEffects)
 const exec=result?.execution
 if(!exec?.sessionId||exec.sessionId===source.execution.sessionId||!Array.isArray(exec.parent?.requests)||
    exec.parent.requests.length!==1||!noRead(result.materialReads)||!noRead(result.webReads)||typeof result.response!=='string')
  receipt('新补审未证明只调用一次独立审核、未读取新资料。')
 const fresh=await readArchive({attemptId:claim.attemptId,execution:exec}),p=fresh?.proof
 if(!p||p.attemptId!==claim.attemptId||p.role!=='review'||p.projectId!==projectId||p.policyRevision!==policyRevision||
    p.sessionId!==exec.sessionId||!same(fresh.execution,exec)||fresh.prompt!==prompt||fresh.response!==result.response||
    !noRead(fresh.materialReads)||!noRead(fresh.webReads)||
    p.promptHash!==digest(prompt)||p.responseHash!==digest(result.response)||p.transcriptHash===oldProof.transcriptHash||
    !hex.test(p.transcriptHash??''))
  receipt('新审核签名与原生执行收执不匹配。')
 const envelope=strictEnvelope(result.response,claim.taskId,grant.candidateHash)
 if(!envelope||envelope!==result.response.trim())deny('新审核没有返回完整、唯一的 JSON。')
 const body=JSON.parse(envelope)
 if(!body||Array.isArray(body)||body.taskId!==claim.taskId||body.candidateHash!==grant.candidateHash||
    !verdicts.has(body.decision)||originalConflict(result.response,data,'fresh'))
  deny('新审核未绑定候选，或重复了已证伪的格式问题。')
 const outcome=normalize(envelope)
 if(!outcome||!verdicts.has(outcome.decision)||(outcome.decision==='pass'&&body.decision!=='pass'))
  deny('技术补审不能替代独立审核的真实结论。')
 await stillCurrent()
 return {outcome,trace:{sourceAttemptId:source.attemptId,freshAttemptId:claim.attemptId,
  sourceTranscriptHash:oldProof.transcriptHash,transcriptHash:p.transcriptHash,promptHash:p.promptHash,responseHash:p.responseHash}}
}
