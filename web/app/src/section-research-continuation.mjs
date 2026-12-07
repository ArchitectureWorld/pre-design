import {z} from 'zod'
import {methodChapter} from './section-agent-roles.mjs'

export const researchContinuationVersion=1
export const deferredResearchReasons=['missing_input','dependency','explicit_pause','review_rejected','retry_limit','execution_failure']
const taskId=z.string().trim().min(1).max(100)
const text=z.string().trim().min(1).max(1600)
const hash=z.string().regex(/^[a-f0-9]{64}$/u)
export const deferredResearchTaskSchema=z.object({
 taskId,title:text,reason:z.enum(deferredResearchReasons),gaps:z.array(text).min(1),dependsOn:z.array(taskId).max(132),
}).strict()
const continuationSchema=z.object({
 researchContinuationVersion:z.literal(researchContinuationVersion),completion:z.enum(['completed','partial']),
 deferredTasks:z.array(deferredResearchTaskSchema).max(132),
 sourceVersions:z.array(z.object({taskId,candidateHash:hash}).strict()).min(1).max(132),
}).passthrough()
const fail=message=>{throw Object.assign(new Error(message),{code:'SECTION_HANDOFF_INVALID',statusCode:409})}
export const researchContinuationEnabled=payload=>payload?.researchContinuationVersion===researchContinuationVersion

// Both the producer and the writer check the same partition. Deferred records are
// execution metadata; they never become independently approved research cards.
export function validateResearchContinuationHandoff(handoff,tasks){
 const parsed=continuationSchema.safeParse(handoff)
 if(!parsed.success||!Array.isArray(handoff.findings)||!handoff.findings.length)fail('阶段研究交接缺少有效版本、已审成果或暂缓记录。')
 const {deferredTasks,sourceVersions,completion}=parsed.data
 const taskIds=new Set(tasks.map(task=>task.id)),approvedIds=new Set(),deferredIds=new Set()
 if(taskIds.size!==tasks.length)fail('阶段研究交接的冻结任务重复。')
 for(const finding of handoff.findings){
  if(!taskIds.has(finding.taskId)||approvedIds.has(finding.taskId)||!['supported','conditional'].includes(finding.status))fail('阶段研究交接只能包含唯一的已审可用成果。')
  approvedIds.add(finding.taskId)
 }
 for(const item of deferredTasks){
  const task=tasks.find(task=>task.id===item.taskId)
  if(!task||item.title!==task.title||approvedIds.has(item.taskId)||deferredIds.has(item.taskId)||
   new Set(item.dependsOn).size!==item.dependsOn.length||item.dependsOn.some(id=>id===item.taskId||!taskIds.has(id)))fail('暂缓记录与本轮冻结任务不一致。')
  deferredIds.add(item.taskId)
 }
 if(approvedIds.size+deferredIds.size!==taskIds.size||completion!==(deferredIds.size?'partial':'completed'))fail('已审成果和暂缓记录须完整覆盖本轮任务。')
 const versions=new Map(sourceVersions.map(source=>[source.taskId,source.candidateHash]))
 if(versions.size!==sourceVersions.length||versions.size!==approvedIds.size||[...versions.keys()].some(id=>!approvedIds.has(id)))fail('已审成果版本须与交接研究卡逐项对应。')
 const byTask=new Map(handoff.findings.map(finding=>[finding.taskId,finding]))
 for(const finding of handoff.findings)for(const conclusion of finding.conclusions??[]){
  const ref=conclusion.upstreamRef
  if(ref&&(ref.taskId===finding.taskId||versions.get(ref.taskId)!==ref.candidateHash||
   !Number.isSafeInteger(ref.conclusionIndex)||ref.conclusionIndex<0||!byTask.get(ref.taskId)?.conclusions?.[ref.conclusionIndex]))fail('交接成果引用了未采用或已换版的上游结论。')
 }
 return {approvedTasks:tasks.filter(task=>approvedIds.has(task.id)),deferredTasks,sourceVersions}
}

const reasonNotes={
 missing_input:'本节所需资料尚不完整，暂不采用研究结论。',
 dependency:'前置研究成果尚未审核通过，本节暂缓。',
 explicit_pause:'本节属于已确认暂缓的研究范围。',
 review_rejected:'本节未通过独立审核，候选结论未进入交接。',
 retry_limit:'本节已达到本轮返修限制，尚无可交接的已审结论。',
 execution_failure:'本节执行或来源核验未完成，不能作为已审研究成果。',
}
export function deferredResearchTasks(tasks,approvedIds,sections){
 const summaries=new Map(sections.map(section=>[section.taskId,section]))
 return tasks.filter(task=>!approvedIds.has(task.id)).map(task=>{
  const section=summaries.get(task.id)
  if(!section||section.status!=='blocked')fail('仍有研究正在执行，不能提前形成阶段交接。')
  const code=section.blockReason
  const reason=task.depth==='blocked'?'explicit_pause':code==='dependency'?'dependency':
   code==='insufficient_gate'?'missing_input':
   ['retry_limit','repeated_feedback'].includes(code)?'retry_limit':
   ['review','scope_declined'].includes(code)?'review_rejected':'execution_failure'
  const note=code==='scope_conflict'&&reason==='execution_failure'?
   '独立审核已通过，但研究卡仍标为资料不足，本节可采用范围尚未完成一致确认。':reasonNotes[reason]
  const details=reason==='explicit_pause'?[...(task.scope?.cannotDo??[]),...(task.scope?.knownGaps??[])]:
   code==='scope_conflict'?[...(section.issues??[]),...(section.platformGate?.gaps??[]),...(section.scopeReview?.remainingGaps??[])]:
   reason==='missing_input'?section.platformGate?.gaps??section.scopeReview?.remainingGaps??[]:section.issues??[]
  // Review messages can exceed a research gap's field size. Preserve complete
  // text as consecutive bounded entries instead of silently dropping the tail.
  const gaps=[...new Set([note,...details].filter(value=>typeof value==='string'&&value.trim()))]
   .flatMap(value=>{const result=[];for(let i=0;i<value.length;i+=1600)result.push(value.slice(i,i+1600));return result})
  return deferredResearchTaskSchema.parse({taskId:task.id,title:task.title,reason,gaps,dependsOn:[...(task.dependsOn??[])]})
 })
}

const proposalChapters=new Set(['03','07','08','09','10'])
// This is a second ordinary research attempt, not another recovery budget.
// Only a valid first insufficient card may enter it, before any reviewer has
// rejected a claim. Explicit pauses and source/format failures never enter here.
export function researchGapContinuation({payload,task,candidate,researchCount,reviewCount,maxAttempts}){
 if(!researchContinuationEnabled(payload)||researchCount!==1||reviewCount!==0||!(maxAttempts>researchCount)||
  payload.sectionRecovery||payload.scopedResearch?.[task.id]||task.publishedSection||task.depth==='blocked'||
  candidate?.finding?.status!=='insufficient'||!candidate.finding.gaps?.length||!hash.safeParse(candidate.candidateHash).success)return null
 const roles=task.sectionBinding?.roles
 if(roles&&!roles.owner.length)return null
 const allowConditionalProposals=!payload.projectSourceOnly&&proposalChapters.has(methodChapter(task))&&
  (!roles||roles.owner.some(id=>id!=='D09'))
 const allowWebRead=!payload.projectSourceOnly&&!!(payload.publicResearch||payload.policyResearch)&&task.skillIds.length>0
 const canReadOriginal=(task.materialIds??[]).length>0||(candidate.evidence??[]).some(entry=>entry.kind==='content')
 if(!canReadOriginal&&!allowWebRead&&!allowConditionalProposals)return null
 return {version:researchContinuationVersion,sourceCandidateHash:candidate.candidateHash,
  mode:canReadOriginal||allowWebRead?'supplement_sources':'conditional_options',allowWebRead,allowConditionalProposals}
}

export function researchGapContinuationInstruction(plan){
 if(!plan)return ''
 return '这是本节预算内唯一一次资料缺口处理，previousCandidate 是尚未独立审核的原研究卡，只作待核内容，不能当成已审结论。仅针对原 gaps 中影响本节答案的事项补读已授权材料；'+
  (plan.allowWebRead?'可沿用本轮已授权的公开检索与原文读取，真实补充来源后再作判断。':'不得新增联网检索权限。')+
  (plan.allowConditionalProposals?'本节可在原确认主题内形成有实质前提的定性备选方案；用 proposal、conditional 和明确 assumptions，缺口保留，不把设想写成事实或已落实条件。':'本节仍按原任务提供有据结论，不能把缺失事实改写为新方案以求通过。')+
  '保留仍成立的有据部分；scope.cannotDo 和明确暂停的事项不变，不编造数值、来源、审批或项目现状，不扩大情景计算权限。若补读后仍不能回答本节主问题，继续如实标 insufficient 并列明缺口，不反复重试。提交完整研究卡，随后仍须独立审核。'
}
