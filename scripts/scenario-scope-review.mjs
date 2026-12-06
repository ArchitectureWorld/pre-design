import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {digest} from '../web/app/src/dossier/contract.mjs'
import {decodeLayoutResponse} from '../web/app/src/layout-library/response.mjs'
import {applySectionScopeReview,readSectionScopeReply,sectionScopeBasis,sectionReview} from '../web/app/src/section-agents.mjs'

const hash=/^[a-f0-9]{64}$/
function storedGate(research,review){
  if(research?.finding?.status!=='insufficient'||review?.decision!=='blocked'||review.scopeReview)return false
  return review.platformGate?.reason==='insufficient_finding'&&review.modelDecision==='pass'&&review.modelIssues?.length===0||
    !review.platformGate&&isDeepStrictEqual(review.issues,research.finding.gaps)
}

export function confirmedReviewTranscript(reader,project,attempt,policy){
  assert(attempt.role==='review'&&attempt.execution?.scope==='section-agent'&&attempt.execution.attemptId===attempt.id&&attempt.execution.outcome==='completed',
    '范围复核缺少本次独立审核的完成收执')
  return reader.replaySectionAttempt(project,{attemptId:attempt.id,role:'review',sessionId:attempt.execution.sessionId,policyRevision:policy.revision,
    policySnapshot:policy,expectedExecution:attempt.execution,signal:AbortSignal.timeout(60_000)})
}

export async function originalScopeCheck(reader,project,section,candidate,reviewer){
  if(!candidate||!reviewer||!storedGate(candidate.result,reviewer.result))return null
  assert(candidate.taskId===section.taskId&&candidate.role==='research'&&candidate.status==='saved'&&reviewer.taskId===section.taskId&&
    reviewer.revision===candidate.revision&&candidate.revision===section.revision&&reviewer.status==='saved','初审没有指向本节同一版原研究')
  const source=await confirmedReviewTranscript(reader,project,reviewer,reviewer.policySnapshot)
  const reply=decodeLayoutResponse(source.response),card=candidate.result,marker='\n任务数据：',i=source.prompt.lastIndexOf(marker)
  assert(i>=0&&reply?.taskId===section.taskId&&reply.candidateHash===card.candidateHash,'原审核回复不属于冻结候选')
  const request=JSON.parse(source.prompt.slice(i+marker.length))
  assert(request.task?.id===section.taskId&&request.candidateHash===card.candidateHash,'原审核指令引用其他节或其他候选')
  assert.deepEqual(request.finding,card.finding,'原审核看到的研究卡与源研究不同')
  const check={taskId:section.taskId,sourceJobId:reviewer.jobId,sourceAttemptId:reviewer.id,sourceCandidateId:candidate.id,
    sourceCandidateJobId:candidate.jobId,sourceCandidateHash:card.candidateHash,sourceProof:source.proof,originalDecision:reply}
  if(reply.decision==='blocked'&&Array.isArray(reply.issues)&&reply.issues.length){
    assert(!reviewer.result.platformGate,'平台门禁与真实原始审核终态冲突')
    const normalized=sectionReview(source.response,{id:section.taskId,title:section.title,scope:section.scope,depth:section.depth},card,request.evidence??card.evidence,request)
    assert.deepEqual(normalized.issues,reviewer.result.issues,'实际审核要求的缺口与存档不一致')
    return {...check,state:'native-blocked'}
  }
  assert(reply.decision==='pass'&&reply.issues?.length===0,'此前审核没有对该候选给出明确通过')
  if(section.depth==='blocked'||!card.finding.conclusions.some(c=>c.evidenceIndexes.length))return {...check,state:'no-eligible-conclusions'}
  const basis=sectionScopeBasis({id:section.taskId,title:section.title,depth:section.depth,scope:section.scope},card,source.proof)
  return {...check,state:'eligible',basis,scopeHash:digest(basis)}
}

export async function originalFailedReviewCheck(reader,project,section,candidate,reviewer){
  assert(candidate?.taskId===section.taskId&&candidate.role==='research'&&candidate.status==='saved'&&
    reviewer?.role==='review'&&reviewer.status==='failed'&&reviewer.failure?.code==='SECTION_INVALID'&&reviewer.failure.uncertain===false&&
    reviewer.taskId===section.taskId&&candidate.revision===reviewer.revision,'待回放的审核与对应研究候选不匹配')
  const archive=await confirmedReviewTranscript(reader,project,reviewer,reviewer.policySnapshot)
  const card=candidate.result,{candidateHash,...fields}=card,marker='\n任务数据：',at=archive.prompt.lastIndexOf(marker)
  assert(candidateHash===digest(fields)&&at>=0,'原审核没有完整冻结指令或候选哈希')
  const request=JSON.parse(archive.prompt.slice(at+marker.length))
  assert(request.task?.id===section.taskId&&request.candidateHash===candidateHash,'原审核实际针对另一节或候选')
  assert.deepEqual(request.finding,card.finding,'原审核实际看到的判断与冻结研究卡不同')
  const task={id:section.taskId,title:section.title,depth:section.depth,scope:section.scope}
  const restored=sectionReview(archive.response,task,card,request.evidence??card.evidence,request)
  return {taskId:section.taskId,state:'eligible',sourceJobId:reviewer.jobId,sourceAttemptId:reviewer.id,sourceCandidateId:candidate.id,
    sourceCandidateHash:candidateHash,sourceProof:archive.proof,reviewResult:restored,resultHash:digest(restored)}
}

export function verifiedReviewReplay(attempt,attempts,projectId,policyRevision){
  const t=attempt.execution,check=attempt.reviewReplayTranscript
  assert(t?.scope==='section-review-replay'&&t.role==='review'&&attempt.role==='review'&&attempt.status==='saved'&&
    !['sessionId','attemptId','actualRoute','parent','calls','scopeReview'].some(k=>Object.hasOwn(t,k)),'审核技术回放不得产生新的模型请求')
  const old=attempts.get(t.sourceAttemptId),research=attempts.get(check?.sourceCandidateId),p=t.proof
  assert(old?.role==='review'&&old.jobId===t.sourceJobId&&old.status==='failed'&&old.taskId===attempt.taskId&&old.revision===attempt.revision&&
    old.failure?.code==='SECTION_INVALID'&&old.failure.uncertain===false&&old.execution?.scope==='section-agent'&&old.execution.outcome==='completed'&&
    old.execution.attemptId===old.id&&old.execution.requestedPolicyRevision===policyRevision&&old.execution.parent?.requests?.length&&old.execution.calls?.length&&
    research?.role==='research'&&research.status==='saved'&&research.taskId===attempt.taskId&&research.revision===attempt.revision&&
    research.candidate?.candidateHash===t.candidateHash,'审核回放的来源、实际候选或失败证据不符')
  assert(p?.projectId===projectId&&p.role==='review'&&p.attemptId===old.id&&p.policyRevision===policyRevision&&p.sessionId===old.execution.sessionId&&
    p.eventCount===old.execution.eventCount&&p.eventCount>0&&[p.transcriptHash,p.promptHash,p.responseHash].every(h=>hash.test(h))&&
    typeof t.sourceResponse==='string'&&digest(t.sourceResponse)===p.responseHash&&(!old.failure.promptHash||old.failure.promptHash===p.promptHash)&&
    (!old.failure.responseHash||old.failure.responseHash===p.responseHash),'原审核会话未对应本项目的真实独立尝试')
  assert(check?.sourceJobId===old.jobId&&check.sourceAttemptId===old.id&&check.sourceCandidateHash===t.candidateHash&&
    check.state==='eligible'&&check.taskId===attempt.taskId&&check.resultHash===digest(attempt.review),'重放后的审核没有对应旧原文决定')
  assert.deepEqual(check.sourceProof,p,'原审核转录证明不同')
  assert.deepEqual(check.reviewResult,attempt.review,'重校后的审核与实际原模型决定不同')
  return {kind:'review-replay',source:old,proof:p,trace:t}
}

export async function scopeArchiveRecord(reader,project,row,related,section,policy){
  const t=row.execution.scopeReview,candidate=related.find(a=>a.id===t.sourceCandidateId),reviewer=related.find(a=>a.id===t.sourceAttemptId&&a.jobId===t.sourceJobId)
  const check=await originalScopeCheck(reader,project,section,candidate,reviewer)
  assert(check?.state==='eligible'&&t.sourceCandidateHash===check.sourceCandidateHash&&t.scopeHash===check.scopeHash,'新范围审核没有对应可核实的初审冲突')
  assert.deepEqual(check.sourceProof,t.proof,'新范围审核引用了另一份初审会话')
  const current=await confirmedReviewTranscript(reader,project,row,policy)
  assert(current.proof.responseHash===t.decisionResponseHash,'新范围审核决定的真实回复与收执哈希不一致')
  const marker='\n任务数据：',at=current.prompt.lastIndexOf(marker)
  assert(at>=0,'第二次独立审核缺少实际的冻结指令')
  const requested=JSON.parse(current.prompt.slice(at+marker.length))
  assert(requested.task?.id===row.taskId&&requested.scopeHash===check.scopeHash&&requested.candidateHash===check.sourceCandidateHash,
    '专家二审收到的任务、候选或范围不同')
  assert.deepEqual(requested.scopeBasis,check.basis,'专家收到的冻结范围与原件复核结果不同')
  assert.deepEqual(requested.originalFinding,candidate.result.finding,'专家看到的结论与原稿不同')
  assert.deepEqual(requested.sourceReview,{decision:'pass',issues:[]},'专家二审缺少真实初审决定')
  const verified={sourceProof:check.sourceProof,proof:current.proof,basis:check.basis,originalDecision:check.originalDecision}
  if(row.status==='saved'){
    const decision=readSectionScopeReply(current.response)
    const restored=applySectionScopeReview(check.basis,candidate.result,decision)
    assert.deepEqual(restored,row.result,'从初审原候选和新专家回复恢复的裁决或采用稿不同')
    Object.assign(verified,{decision,resultHash:digest(restored)})
  }
  return verified
}

export function verifiedScopeTrace(attempt,attempts,projectId,policyRevision){
  const ex=attempt.execution,t=ex?.scopeReview
  if(!t)return null
  const review=attempts.get(t.sourceAttemptId),research=attempts.get(t.sourceCandidateId),proof=t.proof
  assert(attempt.role==='review'&&ex.scope==='section-agent'&&ex.outcome==='completed'&&ex.attemptId===attempt.id&&ex.requestedPolicyRevision===policyRevision&&
    review?.role==='review'&&review.status==='saved'&&review.taskId===attempt.taskId&&review.jobId===t.sourceJobId&&review.revision===attempt.revision&&
    research?.role==='research'&&research.status==='saved'&&research.taskId===attempt.taskId&&research.revision===attempt.revision&&
    storedGate(research.candidate,review.review)&&research.candidate.candidateHash===t.sourceCandidateHash,'范围复核未绑定已存原候选及初审门禁')
  assert(proof?.projectId===projectId&&proof.attemptId===review.id&&proof.role==='review'&&proof.sessionId===review.execution?.sessionId&&
    proof.policyRevision===policyRevision&&proof.eventCount===review.execution.eventCount&&[proof.transcriptHash,proof.promptHash,proof.responseHash].every(h=>hash.test(h))&&
    proof.sessionId!==ex.sessionId&&review.execution?.parent?.requests?.length&&review.execution.calls?.length,'原审核不是本项目独立的真实会话')
  const actual=attempt.scopeTranscript
  assert(actual?.basis&&t.scopeHash===digest(actual.basis)&&actual.basis.sourceCandidateHash===t.sourceCandidateHash&&
    actual.basis.taskId===attempt.taskId&&actual.basis.sourceReviewResponseHash===proof.responseHash,'新审核冻结范围或来源哈希不匹配')
  assert.deepEqual(actual.sourceProof,proof,'原审核转录未验证')
  assert.deepEqual(t.basis,actual.basis,'新审核保存的限定范围与原件重建结果不同')
  assert(t.originalModelDecision==='pass'&&t.originalModelIssues?.length===0,'新审核收执把原模型通过与平台门禁混同')
  assert.deepEqual(actual.originalDecision,{taskId:attempt.taskId,candidateHash:t.sourceCandidateHash,decision:'pass',issues:[]},'原审核未明确通过该候选')
  assert(actual.proof?.projectId===projectId&&actual.proof.attemptId===attempt.id&&actual.proof.role==='review'&&actual.proof.sessionId===ex.sessionId&&
    actual.proof.eventCount===ex.eventCount&&actual.proof.policyRevision===policyRevision&&actual.proof.responseHash===t.decisionResponseHash&&
    [actual.proof.transcriptHash,actual.proof.promptHash,t.decisionResponseHash].every(h=>hash.test(h)),'范围复核的新独立付费会话或最终决定哈希不符')
  if(attempt.status==='saved'){
    assert.deepEqual(t.reply,actual.decision,'二审收执中的采用选择与真实模型回复不同')
    assert(actual.decision?.taskId===attempt.taskId&&actual.decision.candidateHash===t.sourceCandidateHash&&actual.decision.scopeHash===t.scopeHash&&
      ['limited_pass','blocked'].includes(actual.decision.decision)&&actual.resultHash===digest(attempt.review),'实际范围决定与归档的采用稿不一致')
    assert(attempt.review.scopeReview?.decision===actual.decision.decision,'审核员所选分支与存档不同')
  }
  return {kind:'scope-review',source:review,proof,trace:t}
}
