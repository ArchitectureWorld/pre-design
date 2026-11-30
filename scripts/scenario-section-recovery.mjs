import assert from 'node:assert/strict'
import {workflowFingerprint} from '../web/app/src/workflow-contract.mjs'
import {digest} from '../web/app/src/dossier/contract.mjs'
import * as sectionContracts from '../web/app/src/section-agents.mjs'

const hash=/^[a-f0-9]{64}$/
const recoverableFailures=new Set(['SECTION_INVALID','WORKFLOW_RESEARCH_INVALID','DOSSIER_SOURCE','DOSSIER_QUOTE','DOSSIER_LOCATOR'])

function paidFailedResearch(attempt,task,policyRevision){
  const ex=attempt?.execution
  return attempt?.role==='research'&&attempt.status==='failed'&&attempt.taskId===task.taskId&&attempt.revision===task.revision&&attempt.failure?.uncertain===false&&
    ex?.scope==='section-agent'&&ex.outcome==='completed'&&ex.attemptId===attempt.id&&ex.role==='research'&&ex.sessionId==='section-research-'+attempt.id&&
    ex.requestedPolicyRevision===policyRevision&&ex.actualRoute?.provider&&ex.actualRoute?.model&&ex.parent?.requests?.length&&ex.calls?.length
}
export function verifyUnbilledAncestor(witness,audit,priorAudits){
  const lineage=[...priorAudits,audit],position=lineage.findIndex(a=>a.job.id===witness.sourceJobId)
  assert(position>=0&&witness.localPreflights?.length&&Array.isArray(witness.inheritedJobIds),'缺少本批原付费研究或连续零调用的预核记载')
  const relevant=lineage.slice(position),source=relevant[0],root=source.attempts.find(a=>a.id===witness.sourceAttemptId)
  const target=audit.sections.find(s=>s.taskId===witness.taskId)
  assert(target?.status==='blocked'&&target.blockReason==='field_repair_failed'&&target.revision===witness.revision&&target.researchCount<3&&target.reviewCount<3&&
    paidFailedResearch(root,target,audit.job.policyRevision)&&recoverableFailures.has(root.failure.code)&&witness.failureCode===root.failure.code,
    '原付费尝试、当前阻断任务或剩余预算与祖先收执不符')
  const ids=new Set(relevant.map(a=>a.job.id)),locals=new Map(witness.localPreflights.map(r=>[r.attemptId,r])),seen=new Set()
  assert(witness.inheritedJobIds.every(id=>ids.has(id))&&locals.size===witness.localPreflights.length,'继承或零预核记录来自其他作业')
  for(const [i,entry] of relevant.entries()){
    const task=entry.sections.find(s=>s.taskId===target.taskId)
    assert(entry.job.projectId===audit.job.projectId&&task?.revision===target.revision&&task.blockReason===target.blockReason&&task.status===target.status&&
      task.researchCount===target.researchCount&&task.reviewCount===target.reviewCount&&task.candidateId===target.candidateId&&task.reviewId===target.reviewId&&
      (!task.repairAttemptId||task.repairAttemptId===root.id),'继承的状态、归属、候选、额度或修订发生变化')
    if(!i)assert(task.repairAttemptId===root.id,'原技术预核未绑定指定付费尝试')
    const same=entry.attempts.filter(a=>a.taskId===target.taskId&&a.revision===witness.revision)
    const after=i?same:same.slice(same.findIndex(a=>a.id===root.id)+1)
    if(i&&!after.length)assert(witness.inheritedJobIds.includes(entry.job.id),'无调用的继承作业未在回执内')
    for(const a of after){
      const record=locals.get(a.id)
      assert(record?.jobId===entry.job.id&&a.jobId===entry.job.id&&a.role==='research'&&a.status==='failed'&&a.execution===null&&
        a.failure?.uncertain===false&&a.failure.code===record.failureCode&&a.failure.code==='SECTION_REPLAY_UNAVAILABLE',
        '付费调用、不确定终态或不匹配的本地预核不能跨越')
      seen.add(a.id)
    }
  }
  assert.equal(seen.size,locals.size,'零调用预核收执未全部对应实际尝试')
  return {taskId:target.taskId,revision:target.revision,mode:'recover-research',sourceJobId:source.job.id,sourceAttemptId:root.id,
    failureCode:root.failure.code,localPreflights:witness.localPreflights,inheritedJobIds:witness.inheritedJobIds}
}
function recoverableSections(audit,priorAudits){
  const eligible=[]
  const all=[...priorAudits.flatMap(p=>p.attempts),...audit.attempts]
  for(const s of audit.sections){
    if(s.status!=='blocked')continue
    const ancestor=audit.ancestorRecoveries?.find(a=>a.taskId===s.taskId&&a.revision===s.revision)
    if(ancestor){eligible.push(verifyUnbilledAncestor(ancestor,audit,priorAudits));continue}
    if(s.blockReason==='review_failed'){
      const check=audit.reviewReplayChecks?.find(c=>c.taskId===s.taskId&&c.state==='eligible'&&c.sourceCandidateId===s.candidateId)
      if(check)eligible.push({taskId:s.taskId,mode:'replay-existing-review',sourceJobId:check.sourceJobId,sourceAttemptId:check.sourceAttemptId,
        sourceCandidateId:check.sourceCandidateId,sourceCandidateHash:check.sourceCandidateHash,sourceProof:check.sourceProof,decision:check.reviewResult?.decision})
      continue
    }
    if(s.reviewCount>=3)continue
    if(['review','scope_conflict'].includes(s.blockReason)){
      const check=audit.scopeChecks?.find(c=>c.taskId===s.taskId&&c.state==='eligible'&&c.sourceCandidateId===s.candidateId&&c.sourceAttemptId===s.reviewId)
      if(check)eligible.push({taskId:s.taskId,mode:'independent-scope-review',sourceJobId:check.sourceJobId,sourceAttemptId:check.sourceAttemptId,
        sourceCandidateId:s.candidateId,sourceCandidateHash:check.sourceCandidateHash,scopeHash:check.scopeHash,originalReviewProof:check.sourceProof})
      continue
    }
    const previous=audit.attempts.filter(a=>a.jobId===audit.job.id&&a.taskId===s.taskId&&a.role==='research'&&a.revision===s.revision).at(-1)
    if(!paidFailedResearch(previous,s,audit.job.policyRevision))continue
    if(s.blockReason==='research_failed'&&s.researchCount<3&&recoverableFailures.has(previous.failure.code)){
      eligible.push({taskId:s.taskId,mode:'recover-research',sourceAttemptId:previous.id,revision:s.revision,failureCode:previous.failure.code})
    }
    if(s.blockReason==='field_repair_failed'&&s.repairAttemptId&&recoverableFailures.has(previous.failure.code)){
      const root=all.find(a=>a.id===s.repairAttemptId)
      if(!paidFailedResearch(root,s,audit.job.policyRevision)||root.id===previous.id)continue
      const trace=previous.execution.fieldRepair
      if(trace&&(trace.sourceAttemptId!==root.id||trace.sourceJobId!==root.jobId))continue
      eligible.push({taskId:s.taskId,mode:'replay-existing-repair',sourceAttemptId:root.id,sourceJobId:root.jobId,
        paidRepairAttemptId:previous.id,paidRepairJobId:previous.jobId,revision:s.revision,failureCode:previous.failure.code,
        semanticChoiceSlotAvailable:s.researchCount<3})
    }
  }
  if(!audit.platformRecoveryTargets)return eligible
  return eligible.filter(e=>audit.platformRecoveryTargets.some(target=>target.taskId===e.taskId&&target.sourceAttemptId===e.sourceAttemptId&&
    target.mode===(e.mode==='replay-existing-repair'?'replay-pair':e.mode)))
}

export function prepareSectionRepair(checkpoint,project,dossier,step,jobId,audit,priorAudits=[]){
  assert(['research','presentation'].includes(step)&&project.id===checkpoint.projectId,'逐节返修须绑定本批项目和原阶段')
  const previous=checkpoint.jobAttempts?.[step]
  if(previous?.some(a=>a.jobId===jobId)){
    assert(previous.at(-1).jobId===jobId&&previous.at(-1).recovery==='section-repair','该来源已经由其他代际接续')
    return false
  }
  const job=audit.job,run=audit.run,body=checkpoint.requests[step]?.body,readOnly=step==='research'
  const path='/projects/'+project.id+'/workflow/'+(readOnly?'section-research':'presentation')
  const view=project.workflow.agentRun,external=project.jobs.find(j=>j.id===jobId)
  assert(checkpoint.jobs[step]===jobId&&checkpoint.requests[step]?.path===path&&job.id===jobId&&job.projectId===project.id&&job.kind==='workflow'&&
    ['failed','partial'].includes(job.status)&&external?.kind==='workflow'&&external.status===job.status&&job.requestId===body?.requestId&&job.reservations===1,
    '逐节来源不属于当前场景已受理的失败或部分完成作业')
  const draft=project.workflow.current,visual=project.workflow.visuals?.current,baseline=checkpoint.publicationBaseline
  assert(!project.jobs.some(j=>['running','queued','cancelling'].includes(j.status))&&!project.workflow.layoutCheckpoint&&
    !checkpoint.jobs.layout&&!checkpoint.requests.layout&&!external.result?.visualId&&(!draft||draft.jobId!==jobId&&draft.id===baseline?.draftId)&&
    (!visual||visual.id===baseline?.visualId),
    '项目已有进行中的作业、下游成果或可续排稿件')
  assert(view?.jobId===jobId&&run?.projectId===project.id&&run.jobId===jobId&&['partial','blocked'].includes(run.status)&&view.status===run.status&&
    run.inputHash===audit.frozenInputHash&&view.inputHash===run.inputHash&&run.outlineVersion===project.outline.version&&
    run.policyRevision===job.policyRevision&&Number.isInteger(job.policyRevision)&&hash.test(run.planHash),'原作业的逐节编排或冻结输入不匹配')
  const p=job.payload
  assert(project.outline.status==='confirmed'&&p.inputFingerprint===workflowFingerprint(project.outline)&&p.outlineInputHash===project.outline.currentInputHash&&
    project.outline.inputHash===p.outlineInputHash&&body.outlineVersion===p.outlineVersion&&p.outlineVersion===project.outline.version&&
    body.baseRevision===project.revision&&p.baseRevision===body.baseRevision&&(body.text??'')===(p.text??'')&&
    p.researchMatrix===true&&p.deepReport===true&&p.sectionAgents===true&&!!p.sectionResearchOnly===readOnly&&!!p.generatePresentation===!readOnly&&
    hash.test(p.sectionContractHash),'原委托文字、确认目录、修复阶段或项目版本已变化')
  assert(audit.dossier?.projectId===project.id&&audit.dossier.jobId===jobId&&audit.dossier.snapshotHash===dossier.snapshot?.snapshotHash&&
    audit.dossier.dossierRevision===dossier.revision&&hash.test(audit.dossier.snapshotHash),'原逐节作业冻结的总档已变化或不能核验')
  let allowed=run.sourceJobId
  for(const ancestor of [...priorAudits].reverse()){
    assert(ancestor.job.id===allowed&&ancestor.job.projectId===project.id&&previous?.some(p=>p.jobId===allowed&&p.request.body.requestId===ancestor.job.requestId),
      '旧研究尝试不属于本轮项目的真实恢复链')
    allowed=ancestor.run?.sourceJobId
  }
  assert(!allowed,'原作业的恢复来源未完整核验')
  const eligible=recoverableSections(audit,priorAudits)
  assert(eligible.length,'没有预算内、已取得完成收执且可复核的研究或独立审核来源')
  const history=checkpoint.jobAttempts??={}
  const entries=history[step]??=[]
  entries.push({jobId,status:job.status,error:job.error,request:checkpoint.requests[step],at:new Date().toISOString(),
    recovery:'section-repair',contractHash:p.sectionContractHash,outlineVersion:p.outlineVersion,planHash:run.planHash,
    inputHash:run.inputHash,dossierHash:audit.dossier.snapshotHash,policyRevision:job.policyRevision,reservations:job.reservations,eligible})
  delete checkpoint.jobs[step]
  delete checkpoint.requests[step]
  return true
}

export function sectionRepairBody(run,step){
  const prior=run.jobAttempts?.[step]?.at(-1)
  if(prior?.recovery!=='section-repair')return null
  const {requestId,recoverSectionRunJobId,...frozen}=prior.request.body
  return {...frozen,recoverSectionRunJobId:prior.jobId}
}

export function verifySectionRepairPair(next,previous,eligible=[]){
  const p=next.job.payload,s=previous.job.payload,sourceId=previous.job.id,r=next.run,old=previous.run
  assert(r?.sourceJobId===sourceId&&r.projectId===old?.projectId&&r.jobId===next.job.id&&next.job.projectId===previous.job.projectId&&
    p.recoverSectionRunJobId===sourceId&&p.sectionRecovery?.jobId===sourceId&&p.sectionRecovery.contractHash===s.sectionContractHash&&
    next.job.id!==sourceId&&['failed','partial'].includes(previous.job.status)&&next.job.reservations===1&&previous.job.reservations===1,
    '显式逐节返修来源或父作业预约不匹配')
  assert(r.inputHash===next.frozenInputHash&&old.inputHash===previous.frozenInputHash&&old.inputHash===next.sourceContractInputHash&&
    next.researchPlanHash===previous.researchPlanHash&&hash.test(next.researchPlanHash)&&r.planHash===old.planHash&&r.outlineVersion===old.outlineVersion&&
    r.policyRevision===old.policyRevision&&r.policyRevision===next.job.policyRevision&&old.policyRevision===previous.job.policyRevision&&
    p.inputFingerprint===s.inputFingerprint&&p.outlineInputHash===s.outlineInputHash&&p.baseRevision===s.baseRevision&&
    (p.text??'')===(s.text??'')&&!!p.sectionResearchOnly===!!s.sectionResearchOnly&&!!p.generatePresentation===!!s.generatePresentation,
    '原合同与新合同不能在相同的确认范围、研究计划或模型策略下复核')
  const d=next.dossier,prior=previous.dossier
  assert(d&&prior&&d.projectId===next.job.projectId&&prior.projectId===next.job.projectId&&d.jobId===next.job.id&&prior.jobId===sourceId&&
    d.recoveryOfJobId===sourceId&&d.sourceTaskId===(prior.sourceTaskId??prior.taskId)&&d.sourceJobId===(prior.sourceJobId??sourceId)&&
    d.taskId!==prior.taskId&&d.snapshotHash===prior.snapshotHash&&d.packetHash===prior.packetHash&&hash.test(d.packetHash),
    '逐节返修没有复用原作业冻结的任务资料包')
  const reused=[]
  for(const before of previous.sections.filter(s=>s.status==='approved')){
    const after=next.sections.find(s=>s.taskId===before.taskId)
    assert(after?.status==='approved'&&before.candidateId&&before.reviewId&&after.candidateId===before.candidateId&&after.reviewId===before.reviewId&&
      !next.attempts.some(a=>a.jobId===next.job.id&&a.taskId===before.taskId),'已审节未按原候选和审核尝试复用')
    reused.push({taskId:before.taskId,researchAttemptId:before.candidateId,reviewAttemptId:before.reviewId})
  }
  for(const before of previous.sections.filter(s=>s.blockReason==='research_failed'||s.blockReason==='field_repair_failed')){
    const source=previous.attempts.filter(a=>a.role==='research'&&a.taskId===before.taskId&&a.revision===before.revision).at(-1)
    const recovered=next.attempts.filter(a=>a.jobId===next.job.id&&a.role==='research'&&a.taskId===before.taskId&&a.revision===before.revision)
    const ancestor=eligible.find(e=>e.taskId===before.taskId&&e.revision===before.revision&&e.localPreflights?.length)
    if(before.blockReason==='field_repair_failed'&&!ancestor){
      const charged=recovered.filter(a=>a.execution?.parent?.requests?.length||a.execution?.calls?.length)
      assert(charged.length<=1&&(!charged.length||before.researchCount<3&&before.reviewCount<3),
        '同一修订的后续付费专家调用超出一次或剩余预算')
    }
    for(const a of recovered){
      if(ancestor){
        if(a.status==='saved'){
          const trace=a.execution?.scope==='section-replay'?a.execution:a.execution?.fieldRepair??a.execution?.formatRetry
          assert(trace?.sourceAttemptId===ancestor.sourceAttemptId&&trace?.sourceJobId===ancestor.sourceJobId,'祖先恢复没有使用上一份可证的真实付费答复')
        }
      }else if(before.blockReason==='field_repair_failed'){
        if(a.status==='saved'){
          const trace=a.execution?.scope==='section-replay'?a.execution:a.execution?.semanticRepair??a.execution?.fieldChoiceCorrection
          assert(trace?.sourceAttemptId===before.repairAttemptId&&(trace?.replayedRepair??trace?.rejectedChoice)?.sourceAttemptId===source?.id,
            '同节恢复未携带双回放或独立专家资格决定的两份来源证明')
        }
      }else if(a.status==='saved'){
        const trace=a.execution?.scope==='section-replay'?a.execution:a.execution?.fieldRepair??a.execution?.formatRetry
        assert(trace?.sourceAttemptId===source?.id&&trace?.sourceJobId===previous.job.id,'候选恢复未引用来源作业的对应失败尝试')
      }
    }
  }
  return {sourceJobId:sourceId,jobId:next.job.id,sourceContract:s.sectionContractHash,currentContract:p.sectionContractHash,oldInputHash:old.inputHash,
    inputHash:r.inputHash,planHash:r.planHash,sourceTaskId:prior.taskId,taskId:d.taskId,dossierHash:d.snapshotHash,
    reusedApprovedSections:reused,sourceJobReservations:previous.job.reservations,jobReservations:next.job.reservations}
}

function sourceAttemptForRecovery(attempt,trace,attempts,projectId,policyRevision){
  const source=attempts.get(trace.sourceAttemptId),original=source?.execution,proof=trace.proof
  assert(attempt.role==='research'&&source&&source!==attempt&&source.jobId===trace.sourceJobId&&source.taskId===attempt.taskId&&source.revision===attempt.revision&&
    source.role==='research'&&source.status==='failed'&&source.failure?.uncertain===false&&original?.scope==='section-agent'&&original.role==='research'&&
    original.attemptId===source.id&&original.outcome==='completed'&&original.sessionId==='section-research-'+source.id&&original.requestedPolicyRevision===policyRevision&&
    original.parent?.requests?.length&&original.calls?.length,'逐节返修或回放并非来自本节同一修订的已完成失败研究尝试')
  assert(proof?.projectId===projectId&&proof.attemptId===source.id&&proof.role==='research'&&proof.sessionId===original.sessionId&&
    proof.policyRevision===policyRevision&&proof.eventCount===original.eventCount&&Number.isSafeInteger(proof.eventCount)&&proof.eventCount>0&&
    [proof.transcriptHash,proof.promptHash,proof.responseHash].every(h=>typeof h==='string'&&hash.test(h))&&
    (!source.failure.responseHash||proof.responseHash===source.failure.responseHash)&&(!source.failure.promptHash||proof.promptHash===source.failure.promptHash),
    '原逐节会话的身份、指令、最终回复、策略版本或事件数不一致')
  return source
}
function checkAppliedPatch(patch,attempt,sourceHash){
  const validIndexes=arr=>Array.isArray(arr)&&arr.length>0&&arr.length<=8&&new Set(arr).size===arr.length&&arr.every(i=>Number.isSafeInteger(i)&&i>=0&&i<40)
  assert(patch?.taskId===attempt.taskId&&patch.responseHash===sourceHash&&typeof patch.reason==='string'&&patch.reason.trim()&&
    Object.keys(patch).every(k=>['taskId','responseHash','reason','keepConclusions','assumptionTargets'].includes(k))&&
    (patch.keepConclusions||patch.assumptionTargets)&&(!Object.hasOwn(patch,'keepConclusions')||validIndexes(patch.keepConclusions)&&
      patch.keepConclusions.every((v,i,a)=>!i||a[i-1]<v))&&(!Object.hasOwn(patch,'assumptionTargets')||Array.isArray(patch.assumptionTargets)&&
      patch.assumptionTargets.length>0&&patch.assumptionTargets.length<=12&&patch.assumptionTargets.every(row=>validIndexes(row)&&row.every(v=>!patch.keepConclusions||patch.keepConclusions.includes(v)))),
    '付费返修补丁未绑定原回复或缺少已执行的字段选择')
}
function verifiedPaidReply(attempt,trace,source,attempts,projectId,policyRevision){
  const prior=trace.replayedRepair,paid=sourceAttemptForRecovery(attempt,prior,attempts,projectId,policyRevision)
  assert(paid.id!==source.id&&paid.execution.sessionId!==source.execution.sessionId,'双收执恢复须对应两个独立的原模型尝试')
  const saved=paid.execution.fieldRepair
  if(saved)assert(saved.sourceAttemptId===source.id&&saved.sourceJobId===source.jobId&&saved.patchResponseHash===prior.proof.responseHash,
    '原付费返修的来源或补丁回复哈希不同')
  if(saved?.proof)assert.deepEqual(saved.proof,trace.proof,'两份会话对原研究的取证结果不同')
  if(saved?.patch)assert.deepEqual(prior.patch,saved.patch,'提取的补丁与原有存档不同')
  checkAppliedPatch(prior.patch,attempt,trace.proof.responseHash)
  return paid
}

function verifyQualification(attempt,trace,policyRevision,projectId){
  const {basis,qualificationHash,decisions}=trace,t=attempt.semanticTranscript
  assert(basis?.schemaVersion==='pre-design.section-qualification.v1'&&basis.taskId===attempt.taskId&&
    basis.sourceResponseHash===trace.proof.responseHash&&basis.fieldResponseHash===trace.replayedRepair.proof.responseHash&&
    qualificationHash===digest(basis),'语义资格对象没有绑定两份原回复及其完整内容')
  const original=basis.candidate?.finding,indexes=basis.retainedOriginalIndexes
  assert(original?.taskId===attempt.taskId&&Array.isArray(indexes)&&indexes.length===original.conclusions.length&&
    indexes.every((v,i)=>Number.isSafeInteger(v)&&v>=0&&(!i||indexes[i-1]<v)),'语义决定的原始结论编号无效')
  if(trace.replayedRepair.patch.keepConclusions)assert.deepEqual(indexes,trace.replayedRepair.patch.keepConclusions,'语义资格的结论编号与既有字段选择不符')
  else assert.deepEqual(indexes,original.conclusions.map((_,i)=>i),'语义资格中未裁剪的原始编号不同')
  const eligible=original.conclusions.flatMap((c,i)=>c.kind==='fact'&&c.assumptions?.length?[indexes[i]]:[])
  assert(eligible.length,'缺少需要专家判定的事实和原有前提')
  assert.deepEqual(trace.originalIndexes,eligible,'语义选择越出原来带前提的事实范围')
  if(attempt.status!=='saved')return
  assert.deepEqual(t?.originalProof,trace.proof,'未能独立复核第一份研究会话证明')
  assert.deepEqual(t?.paidPatchProof,trace.replayedRepair.proof,'未能独立复核第二份字段会话证明')
  assert.equal(t?.reconstructedCandidateHash,digest(basis.candidate),'原研究与已付字段回复不能重现语义资格候选')
  assert(t?.proof?.attemptId===attempt.id&&t.proof.projectId===projectId&&t.proof.role==='research'&&t.proof.sessionId===attempt.execution.sessionId&&
    t.proof.policyRevision===policyRevision&&t.proof.eventCount===attempt.execution.eventCount&&
    [trace.decisionResponseHash,t.proof.transcriptHash,t.proof.promptHash].every(h=>hash.test(h))&&t.proof.responseHash===trace.decisionResponseHash,
    '缺少当前付费语义尝试的独立只读会话、请求与最终回复证明')
  assert.deepEqual(t.decision,{taskId:attempt.taskId,qualificationHash,decisions},'当前专家的真实回复与保存的语义决定不一致')
  const selection=attempt.candidate?.qualification
  assert(selection?.qualificationHash===qualificationHash&&t.request?.taskId===attempt.taskId&&t.request.qualificationHash===qualificationHash,
    '记录的研究卡或实际专家指令未绑定语义资格范围')
  assert.deepEqual(selection.decisions,decisions,'已保存研究卡未保留专家资格决定')
  assert.deepEqual(t.request.originalClaims,selection.originalClaims,'实际专家指令与候选保存的原结论或引文不符')
  assert.deepEqual(selection.originalClaims.map(({originalIndex,kind,text,assumptions,evidence})=>{
    assert(Array.isArray(evidence)&&evidence.length,'资格复核须逐项附有原结论依据')
    return {originalIndex,kind,text,assumptions}
  }),eligible.map(originalIndex=>{
    const {kind,text,assumptions}=original.conclusions[indexes.indexOf(originalIndex)]
    return {originalIndex,kind,text,assumptions}
  }),'语义资格的原句、前提或编号不同')
  assert(typeof sectionContracts.applySectionQualification==='function','当前平台缺少可复核的语义资格校验')
  const qualified=sectionContracts.applySectionQualification(basis,decisions)
  assert.equal(digest(qualified),trace.qualifiedInputHash,'按同一资格决定重算的候选哈希不符')
  const literal=f=>({taskId:f.taskId,answer:f.answer,status:f.status,skillIds:f.skillIds,
    conclusions:f.conclusions.map(({kind,text,assumptions})=>({kind,text,assumptions}))})
  assert.deepEqual(literal(attempt.candidate.finding),literal(qualified.finding),'保存候选的结论、条件、数值或范围不是本次资格决定的输出')
}

function newResearchProof(attempt,proof,policyRevision,projectId){
  assert(proof?.projectId===projectId&&proof.role==='research'&&proof.sessionId===attempt.execution.sessionId&&proof.attemptId===attempt.id&&
    proof.policyRevision===policyRevision&&proof.eventCount===attempt.execution.eventCount&&proof.eventCount>0&&
    [proof.promptHash,proof.responseHash,proof.transcriptHash].every(h=>typeof h==='string'&&hash.test(h)),'新研究专家缺少本次收费会话的完整转录')
}
function sameFinding(actual,frozen){
  const clean=s=>typeof s==='string'?s.trim():s
  const literal=f=>({taskId:f.taskId,answer:clean(f.answer),status:f.status==='blocked'?'insufficient':f.status,skillIds:f.skillIds,
    conclusions:f.conclusions.map(c=>({kind:c.kind,text:clean(c.text),assumptions:c.assumptions.map(clean)})),
    gaps:f.gaps.map(g=>typeof g==='string'?clean(g):clean(g.item)+'：'+clean(g.detail))})
  assert.deepEqual(literal(actual),literal(frozen),'新卡的实际结论、原值或前提与已取证的模型输出不同')
}
function verifyFieldChoice(attempt,trace,source,attempts,projectId,policyRevision){
  const rejected=trace.rejectedChoice,old=sourceAttemptForRecovery(attempt,rejected,attempts,projectId,policyRevision),fresh=attempt.fieldChoiceTranscript
  assert(old.id!==source.id&&old.execution.sessionId!==source.execution.sessionId&&attempt.execution.sessionId!==old.execution.sessionId&&
    trace.constraintsHash===digest(trace.fieldRepair)&&trace.fieldRepair.taskId===attempt.taskId&&trace.fieldRepair.responseHash===trace.proof.responseHash&&
    trace.rejectedResponseHash===rejected.proof.responseHash&&trace.violations?.length,'最后字段选择未绑定原始专业研究和矛盾的旧字段操作')
  if(old.execution.fieldRepair)assert(old.execution.fieldRepair.sourceAttemptId===source.id&&old.execution.fieldRepair.sourceJobId===source.jobId&&
    old.execution.fieldRepair.patchResponseHash===rejected.proof.responseHash,'被拒操作与已有字段会话不符')
  if(old.execution.fieldRepair?.proof)assert.deepEqual(old.execution.fieldRepair.proof,trace.proof,'被拒字段决定与本次真实原研究证明不同')
  assert.deepEqual(fresh?.sourceProof,trace.proof,'原研究转录未对应最后字段决定')
  assert.deepEqual(fresh.paidPatchProof,rejected.proof,'被拒字段回复缺少独立 DSH 转录')
  assert.deepEqual(fresh.fieldRepair,trace.fieldRepair,'原字段选择范围不同')
  assert.deepEqual(fresh.violations,trace.violations,'被拒字段选择与重算约束矛盾不同')
  newResearchProof(attempt,fresh.proof,policyRevision,projectId)
  assert.equal(fresh.proof.responseHash,trace.decisionResponseHash,'最后字段专家的回复哈希不符')
  if(trace.patch||attempt.status==='saved')assert.deepEqual(trace.patch,fresh.patch,'采用的最后字段决定与真实模型回复不一致')
  if(attempt.status==='saved'){
    assert(!trace.defer,'暂缓选择不能保存为通过的候选')
    checkAppliedPatch(trace.patch,attempt,trace.proof.responseHash)
    sameFinding(attempt.candidate.finding,fresh.qualifiedFinding)
  }else if(trace.defer)assert(trace.defer===trace.patch?.reason&&!trace.patch.keepConclusions&&!trace.patch.assumptionTargets,'专家暂缓理由与实际回复不同')
}
function verifyFormatRetry(attempt,trace,source,projectId,policyRevision){
  const fresh=attempt.formatTranscript
  const last=trace.reason==='grounding_final',grounding=trace.reason==='grounding'||last
  const validSource=grounding?
    /^(?:SECTION_INVALID|WORKFLOW_RESEARCH_INVALID|DOSSIER_)/u.test(source.failure?.code??'')&&fresh?.sourceConclusionCount===trace.originalCount&&
      Number.isSafeInteger(trace.originalCount)&&trace.originalCount>0:
    trace.reason==='invalid_json'&&source.failure?.code==='SECTION_INVALID'&&fresh?.sourceInvalidJson
  assert(validSource&&!source.execution.fieldRepair&&!source.execution.semanticRepair&&!source.execution.fieldChoiceCorrection,
    '整卡重交缺少可核对的原语法错误或完整原研究假设')

  assert.deepEqual(fresh.sourceProof,trace.proof,'原语法错误的会话证明不同')
  if(last){
    assert(hash.test(trace.evidenceTableHash??'')&&trace.previousGrounding?.proof,'最后核证缺少已经冻结的引用或上一份原生会话')
    assert.deepEqual(fresh.previousGroundingProof,trace.previousGrounding.proof,'最后核证的上一份原生会话不同')
  }
  newResearchProof(attempt,fresh.proof,policyRevision,projectId)
  assert(trace.requestHash===fresh.proof.promptHash&&trace.responseHash===fresh.proof.responseHash,'格式重交的新模型请求或回复哈希不同')
  assert.deepEqual(fresh.calculations,attempt.execution.calculations??[],'格式重交采用了其他研究会话的计算')
  if(attempt.status==='saved'){
    sameFinding(attempt.candidate.finding,fresh.finding)
    if(grounding)assert(attempt.candidate.finding.conclusions.length>=trace.originalCount,'逐项复核删去了原判断')
    assert.deepEqual(attempt.candidate.calculations??[],fresh.calculations,'重交的完整研究卡不能继承旧会话的计算')
  }
}
export function verifiedRecoveryTrace(attempt,attempts,projectId,policyRevision){
  const ex=attempt.execution,local=ex?.scope==='section-replay',semantic=ex?.semanticRepair,choice=ex?.fieldChoiceCorrection,format=ex?.formatRetry
  const trace=local?ex:choice??format??semantic??ex?.fieldRepair
  if(!trace)return null
  assert([local,semantic,choice,format,ex?.fieldRepair].filter(Boolean).length===1,'同一研究尝试存在冲突的恢复模式')
  const source=sourceAttemptForRecovery(attempt,trace,attempts,projectId,policyRevision),proof=trace.proof
  if(local){
    assert(attempt.status==='saved'&&ex.role==='research'&&!['attemptId','sessionId','parent','actualRoute','calls','fieldRepair','semanticRepair','calculations'].some(k=>Object.hasOwn(ex,k)),
      '纯回放收执含新增模型调用、路由或没有保存候选')
    if(ex.replayedRepair)verifiedPaidReply(attempt,trace,source,attempts,projectId,policyRevision)
  }else if(choice||format){
    assert(ex.scope==='section-agent'&&ex.sessionId!==source.execution.sessionId&&ex.parent?.requests?.length&&ex.calls?.length,'研究员重新决定必须有新的独立收费会话')
    if(choice)verifyFieldChoice(attempt,trace,source,attempts,projectId,policyRevision)
    else verifyFormatRetry(attempt,trace,source,projectId,policyRevision)
  }else if(semantic){
    assert(ex.scope==='section-agent'&&!ex.fieldRepair&&semantic.replayedRepair&&ex.sessionId!==source.execution.sessionId&&
      ex.sessionId!==semantic.replayedRepair.proof?.sessionId,'语义资格须使用独立模型会话并绑定两份原有收执')
    verifiedPaidReply(attempt,semantic,source,attempts,projectId,policyRevision)
    verifyQualification(attempt,semantic,policyRevision,projectId)
  }else{
    assert(ex.scope==='section-agent'&&ex.sessionId!==source.execution.sessionId&&hash.test(trace.patchResponseHash),'字段返修缺少独立模型会话或回复哈希')
    if(attempt.status==='saved')checkAppliedPatch(trace.patch,attempt,proof.responseHash)
  }
  return {kind:local?'section-replay':choice?'field-choice-correction':format?'format-retry':semantic?'semantic-repair':'field-repair',source,proof,trace}
}
