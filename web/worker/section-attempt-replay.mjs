import {proveAbortedReview} from './aborted-review-proof.mjs'
import {strictFallbackProof} from './frozen-review-fallback-proof.mjs'
import {realpath} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {digest} from '../app/src/dossier/contract.mjs'
import {publicBusinessData,researchError} from '../app/src/research-contract.mjs'
import {modelRequestReceipts} from './execution-trace.mjs'
import {sectionWebFetches} from './section-web-fetches.mjs'
import {materialReadReceipts,calculationReceipts} from './material-read-receipts.mjs'
import {readSessionArchive} from './task-transcript.mjs'
import {verifiedSectionNotices} from './section-repeat-notice.mjs'
import {sectionNativeHistory,nativeHistoryTypes} from './section-native-history.mjs'

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const allowedEvents=new Set([...nativeHistoryTypes,'permission/preset','sandbox/mode','approval/policy','agent/inbox/spliced','session/title','turn/start','turn/end','step/start','step/end',
  'system/message','user/message','request/header','request/context','assistant/attempt','assistant/message','tool/call','tool/result','section/model-call'])
const researchTools=new Set(['preplanning_get_context','preplanning_read_material','preplanning_calculate','web_search','web_fetch'])
const reject=message=>{throw researchError('SECTION_REPLAY_UNAVAILABLE',message,409)}
const jsonValue=value=>JSON.parse(JSON.stringify(value))
const boundary=e=>({seq:e.seq,time:e.time,turn:e.data.turn,evidence:e.type})
const textParts=blocks=>Array.isArray(blocks)&&blocks.length&&blocks.every(b=>b?.type==='text'&&typeof b.text==='string')
  ?blocks.map(b=>b.text).join(''):null

function submittedTurn(events,sessionId,cwd,options){
 const [header,...body]=events
 if(header?.type!=='session'||header.version!==4||header.id!==sessionId||header.cwd!==cwd||header.isSeeded===true
   ||Number(header.delegationDepth??0)!==0||header.origin==='subagent')reject('逐节会话与原尝试及其工作目录不匹配。')
 if(body.some((e,i)=>e.seq!==i||!Number.isSafeInteger(e.time)||!allowedEvents.has(e.type)))reject('逐节会话事件不完整或含未知操作。')
 const starts=body.filter(e=>e.type==='turn/start'),ends=body.filter(e=>e.type==='turn/end'),start=starts[0],end=ends[0]
 if(starts.length!==1||ends.length!==1||end!==body.at(-1)||end.data?.reason?.kind!=='completed'||start.data?.turn!==end.data?.turn)
  reject('原逐节尝试缺少唯一的完整完成回合。')
 const native=sectionNativeHistory(body,options,reject)
 const users=body.filter(e=>e.type==='user/message'&&!native.checkpointSeqs.has(e.seq))
 if(users.some(e=>e.data?.role!=='user'||!['user','agent-instructions','runtime-context','repeat-tool-reminder'].includes(e.data?.source?.kind)))reject('逐节会话含未经核定的额外指令。')
 const submitted=users.filter(e=>e.data.source.kind==='user'),user=submitted[0],prompt=textParts(user?.data?.content)
 if(submitted.length!==1||!user.data.id||!prompt?.trim()||user.seq<=start.seq)reject('未找到明确的原逐节指令。')
 const firstHeader=body.find(e=>e.type==='request/header')
 for(const e of users){
  const source=e.data.source
  if(['agent-instructions','runtime-context'].includes(source.kind)&&!native.contextSeqs.has(e.seq)&&(e.seq<=user.seq||e.seq>=firstHeader?.seq||
    (source.kind==='agent-instructions'?source.form!=='instructions'||source.baseline!==true:source.form!=='snapshot')))
   reject('原逐节会话的环境说明超出初始化边界。')
 }
 // The DSH SDK starts its returned event array at the inbox insertion for this exact message id.
 const receipts=body.filter(e=>e.type==='agent/inbox/spliced'&&e.data?.inserted?.some(m=>m.id===user.data.id))
 const inbox=receipts[0],inserted=inbox?.data.inserted.find(m=>m.id===user.data.id)
 if(receipts.length!==1||inbox.seq>start.seq||inserted?.role!=='user'||inserted.source?.kind!=='user'||textParts(inserted.content)!==prompt)
  reject('原指令与 DSH 实际接收的消息不一致。')
 const sdkEvents=body.slice(inbox.seq)
 const last=sdkEvents.findLast(e=>e.type==='assistant/message'),blocks=last?.data?.message?.content
 if(!Array.isArray(blocks)||last.data.turn!==end.data.turn||last.data.message.role!=='assistant'||blocks.at(-1)?.type!=='text'
  ||!blocks.every(b=>b?.type==='reasoning'||b?.type==='text'&&typeof b.text==='string')
  ||sdkEvents.some(e=>e.seq>last.seq&&['tool/call','tool/result','request/header','user/message','section/model-call'].includes(e.type)))
  reject('原会话没有可独立识别的最终回复。')
 return {body,inbox,sdkEvents,start,end,user,last,prompt,native,finalResponse:blocks.filter(b=>b.type==='text').map(b=>b.text).join('')}
}

function confirmedExecution(turn,options){
 const {expectedExecution:expected,attemptId,role,sessionId,policyRevision,policySnapshot}=options
 const modelRole=role==='research'?'text':'vision'
 if(!expected||expected.scope!=='section-agent'||expected.attemptId!==attemptId||expected.sessionId!==sessionId||expected.role!==role
  ||expected.requestedRole!==modelRole||expected.requestedPolicyRevision!==policyRevision||expected.outcome!=='completed'||expected.turnOutcome!=='completed'
  ||!expected.requestedRoute?.provider||!expected.requestedRoute.model)reject('原平台收执与逐节尝试、角色或冻结策略不符。')
 const requests=jsonValue(modelRequestReceipts(turn.sdkEvents,sessionId))
 const calls=turn.sdkEvents.filter(e=>e.type==='section/model-call').map(e=>({sessionId,seq:e.seq,time:e.time,provider:e.data?.provider,model:e.data?.model,evidence:'llm/stream'}))
 if(!requests.length||!calls.length||requests.some(r=>r.seq<=turn.user.seq||r.seq>=turn.last.seq)||calls.some(c=>!c.provider||!c.model||c.seq<requests[0].seq||c.seq>=turn.last.seq)
  ||expected.parent?.status!=='recorded'||!isDeepStrictEqual(requests,expected.parent.requests)||!isDeepStrictEqual(calls,expected.calls)
  ||expected.eventCount!==turn.sdkEvents.length||!isDeepStrictEqual(expected.turn?.start,boundary(turn.start))||!isDeepStrictEqual(expected.turn?.end,boundary(turn.end)))
  reject('原模型请求、实际调用或回合边界与平台留存收执不一致。')
 const endCall=calls.at(-1),route={provider:endCall.provider,model:endCall.model},attribution=turn.last.data.message.source
 if(!isDeepStrictEqual(expected.actualRoute,route)||requests.at(-1).provider!==route.provider||requests.at(-1).model!==route.model
  ||attribution&&(attribution.kind!=='model'||attribution.model!==route.model||attribution.provider!==route.provider))reject('原最终回复归属的实际模型不一致。')
 if(policySnapshot){
  const config=policySnapshot.routes?.[modelRole]
  if(policySnapshot.revision!==policyRevision||!isDeepStrictEqual(config?.primary,expected.requestedRoute)||!Array.isArray(config?.fallbacks)||!Array.isArray(policySnapshot.models))
   reject('原父作业策略与角色请求不符。')
  const allowed=[config.primary,...config.fallbacks].map(ref=>policySnapshot.models.find(m=>m.provider===ref.provider&&m.model===ref.model))
  if([...calls,...requests].some(r=>!allowed.some(m=>m?.runtimeProvider===r.provider&&m.model===r.model)))reject('逐节实际模型不在原策略允许的路由中。')
 }
 const calculations=calculationReceipts(turn.sdkEvents)
 if(!isDeepStrictEqual(expected.calculations??[],calculations))reject('原生复算结果与平台留存收执不匹配。')
 return jsonValue(expected)
}

function readTools(turn,role){
 const pending=new Map(),seen=new Set(),materialReads=[]
 for(const e of turn.sdkEvents){
  const d=e.data
  if(e.type==='assistant/message'&&d?.message?.content?.some(b=>b.type==='tool-call'&&(role!=='research'||!researchTools.has(b.name))))reject('原模型请求了本角色范围以外的工具。')
  if(e.type==='tool/call'){
   if(role!=='research'||!researchTools.has(d?.name)||typeof d.callId!=='string'||!d.callId||seen.has(d.callId))reject('原尝试含未知或重复的工具调用。')
   seen.add(d.callId);pending.set(d.callId,e)
  }
  if(e.type!=='tool/result'||turn.native.prunedSeqs.has(e.seq))continue
  const result=d?.message,call=pending.get(result?.toolCallId)
  if(result?.role!=='tool'||!call)reject('工具结果没有对应的本尝试原生调用。')
  pending.delete(result.toolCallId)
  const pair=[call,e]
  if(call.data.name==='preplanning_read_material'){
   const reads=materialReadReceipts(pair)
   if(reads.length){
    let args;try{args=typeof call.data.arguments==='string'?JSON.parse(call.data.arguments):call.data.arguments}catch{reject('原件读取请求缺少可核验路径。')}
    if(typeof args?.path!=='string'||!args.path.startsWith('原始资料/')||args.path.includes('\\')||args.path.split('/').some(p=>!p||p==='.'||p==='..')
      ||reads.some(r=>r.sourceRelativePath!==args.path))reject('原件工具回执与本次请求的项目内路径不符。')
    materialReads.push(...reads)
   }
  }
 }
 if(pending.size)reject('原尝试有未闭合的工具调用。')
 return materialReads
}

export async function replaySectionAttempt(privateRoot,project,options,terminalResponse){
 const {attemptId,sessionId,role,policyRevision,signal}=options??{}
 signal?.throwIfAborted()
 if(!uuid.test(project?.id)||!uuid.test(attemptId)||!['research','review'].includes(role)||sessionId!=='section-'+role+'-'+attemptId
   ||!Number.isSafeInteger(policyRevision)||policyRevision<0||!options?.expectedExecution)reject('缺少有效的项目、逐节尝试及冻结收执。')
 try{
  const root=await realpath(privateRoot),folder=join(root,project.id,'section-agents',attemptId.toLowerCase()),sessions=join(folder,'dsh','sessions')
  if(await realpath(sessions)!==sessions)reject('逐节尝试存储路径已变化。')
  const cwd=role==='review'?folder:await realpath(project.workspace)
  if(role==='research'&&cwd!==resolve(project.workspace))reject('项目原件目录的归属无法核验。')
  const saved=await readSessionArchive(sessions,sessionId,signal,reject)
  const turn=submittedTurn(saved.events,sessionId,cwd,options),execution=confirmedExecution(turn,options)
  const materialReads=readTools(turn,role),web=sectionWebFetches(turn.sdkEvents,attemptId,sessionId)
  const nativeNotices=await verifiedSectionNotices(turn.body,turn.user,turn.inbox,reject)
  if(execution.webFetches!==undefined&&!isDeepStrictEqual(execution.webFetches,web.receipts))reject('逐节网页读取与原尝试保存的工具收执不同。')
  const response=publicBusinessData(terminalResponse({events:turn.sdkEvents,finalResponse:turn.finalResponse}),[cwd,privateRoot])
  if(!response.trim())reject('原模型最终回复为空。')
  signal?.throwIfAborted()
  const archive={response,prompt:turn.prompt,materialReads,webReads:web.reads,execution,proof:{projectId:project.id,attemptId,role,sessionId,policyRevision,
   transcriptHash:saved.transcriptHash,promptHash:digest(turn.prompt),responseHash:digest(response),eventCount:execution.eventCount,...(turn.native.proof?{nativeHistory:turn.native.proof}:{}),...(nativeNotices.length?{nativeNotices}:{})}}
  const frozen=options.frozenReview
  if(frozen&&execution.parent.requests.length!==1){
   const result=strictFallbackProof({archive,native:{transcriptHash:saved.transcriptHash,
     events:turn.sdkEvents.filter(e=>e.seq>=execution.parent.requests[0].seq)},
     oldPolicy:options.policySnapshot,currentPolicy:frozen.currentPolicy,projectId:project.id,attemptId,
     taskId:frozen.taskId,candidateHash:frozen.candidateHash})
   if(!result)reject('逐节原审核的回退链或冻结原文不满足技术补审条件。')
   archive.frozenFallback=result
  }
  return archive
 }catch(error){signal?.throwIfAborted();if(error.code==='SECTION_REPLAY_UNAVAILABLE')throw error;reject('无法完整读取本项目指定尝试的原会话。')}
}

export async function stoppedReviewProof(privateRoot, project, expected, policy){
 const {attemptId,taskId,candidateHash}=expected??{}
 if(!uuid.test(project?.id)||!uuid.test(attemptId))reject('中止审核记录的归属无效。')
 const root=await realpath(privateRoot),sessions=join(root,project.id,'section-agents',attemptId,'dsh','sessions')
 if(await realpath(sessions)!==sessions)reject('中止审核记录路径已变更。')
 const route=policy?.routes?.vision
 if(!route?.primary||!Array.isArray(route.fallbacks)||!Array.isArray(policy.models))reject('原审核模型路由不可核验。')
 const policyRoutes=[route.primary,...route.fallbacks].map(ref=>policy.models.find(m=>m.provider===ref.provider&&m.model===ref.model))
 if(policyRoutes.some(m=>!m))reject('原审核模型路由不可核验。')
 const {events,transcriptHash}=await readSessionArchive(sessions,'section-review-'+attemptId,undefined,reject)
 const raw=Buffer.from(events.map(e=>JSON.stringify(e)).join('\n'))
 const proof=proveAbortedReview({raw,privateRoot:root,projectId:project.id,attemptId,taskId,candidateHash,policyRoutes})
 if(!proof)reject('找不到同一候选的已中止独立审核，或存在未核验的回复。')
 return {...proof,archiveHash:transcriptHash}
}

export async function stoppedSectionProof(privateRoot,project,attemptId){
 if(!uuid.test(project?.id)||!uuid.test(attemptId))reject('中止记录的归属无效。')
 const folder=join(await realpath(privateRoot),project.id,'section-agents',attemptId,'dsh','sessions')
 if(await realpath(folder)!==folder)reject('中止记录路径已变更。')
 const sessionId='section-research-'+attemptId
 const {events,transcriptHash}=await readSessionArchive(folder,sessionId,undefined,reject)
 const [head,...body]=events,turn=body.filter(e=>e.type==='turn/end')
 if(head?.type!=='session'||head.id!==sessionId||head.cwd!==await realpath(project.workspace)||
    body.some((e,i)=>e.seq!==i)||body.filter(e=>e.type==='turn/start').length!==1||turn.length!==1||
    turn[0]!==body.at(-1)||turn[0].data?.reason?.kind!=='aborted')reject('原研究没有唯一的已中止终态。')
 return {attemptId,sessionId,transcriptHash,reason:'aborted',requests:body.filter(e=>e.type==='section/model-call').length}
}
