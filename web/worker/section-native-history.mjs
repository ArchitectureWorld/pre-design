import {isDeepStrictEqual as same} from 'node:util'
import {Context} from '@deepseek-ai/cordis'
import {ToolResultPruner} from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import {TokenMeter} from '@deepseek-ai/dsh-token-meter'
import {compactCheckpointSource,toolPairingBalancedBefore,toolPairingBalancedAfter} from '@deepseek-ai/dsh-compaction'
import {DDG_SEARCH_ENDPOINT} from './ddg-search.mjs'
import {BING_SEARCH_ENDPOINT} from './bing-search.mjs'
import {EXA_SEARCH_ENDPOINT} from './exa-search.mjs'
import {digest} from '../app/src/dossier/contract.mjs'

export const nativeHistoryTypes=['llm/retry','llm/retry-started','web/search-operation','compaction/prune','compaction/start','compaction/summary','compaction/end']
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const endpoints={exa:EXA_SEARCH_ENDPOINT,ddg:DDG_SEARCH_ENDPOINT,bing:BING_SEARCH_ENDPOINT}
const price=message=>TokenMeter.prototype.estimateMessage(message)
const message=e=>e?.data?.message??e?.data
const messageTypes=new Set(['system/message','user/message','assistant/message','tool/result'])
// The pinned DSH basic compactor's frameSummary wraps the model's text-only output in these two blocks.
const opening='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.\n\n<compacted-summary>'
const textBlock=text=>({type:'text',text})
const integer=n=>Number.isSafeInteger(n)&&n>=0
const keys=(obj,required,optional=[])=>obj&&Object.getPrototypeOf(obj)===Object.prototype&&required.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).every(k=>required.includes(k)||optional.includes(k))
const plainEvent=e=>e.surfaceOp===undefined&&e.sourceEventSeqs===undefined

export function verifiedTransportRetries(body,reject){
 const proofs=[],seen=new Map(),owned=new Set()
 for(const [i,e] of body.entries()){
  if(e.type!=='llm/retry')continue
  const d=e.data,attempt=body[i-1],before=body[i-2],started=body[i+1],after=body[i+2]
  let policy
  try{policy=JSON.parse(d.policyKey)}catch{reject('重试缺少可核验的原生策略。')}
  const reason=attempt?.data?.stream?.at(-1)?.chunk?.reason,previous=seen.get(d.retryId)
  if(!plainEvent(e)||!keys(d,['retryId','turn','step','provider','mode','policyKey','retry','maxRetries','delayMs','failure'])||
     !uuid.test(d.retryId)||!Array.isArray(policy)||policy.length!==6||d.mode!=='normal'||policy[0]!==d.mode||
     policy[1]!==d.maxRetries||!Number.isSafeInteger(d.retry)||d.retry<1||d.retry>d.maxRetries||!policy[2]?.includes(d.failure?.code)||
     !Number.isFinite(d.delayMs)||d.delayMs<0||d.delayMs>policy[4]||
     (previous?previous.retry+1!==d.retry||previous.turn!==d.turn||previous.step!==d.step||previous.provider!==d.provider:d.retry!==1)||
     before?.type!=='section/model-call'||before.data.provider!==d.provider||attempt?.type!=='assistant/attempt'||
     attempt.data.turn!==d.turn||attempt.data.step!==d.step||reason?.kind!=='error'||!same(reason.failure,d.failure)||
     started?.type!=='llm/retry-started'||!plainEvent(started)||!same(started.data,{retryId:d.retryId,turn:d.turn,step:d.step,retry:d.retry})||
     started.time<e.time||after?.type!=='section/model-call'||!same(after.data,before.data))reject('模型重试与原失败、路由或后续调用不一致。')
  seen.set(d.retryId,d);owned.add(started.seq)
  proofs.push({retryId:d.retryId,retry:d.retry,turn:d.turn,step:d.step,failedSeq:attempt.seq,retrySeq:e.seq,startedSeq:started.seq,nextCallSeq:after.seq})
 }
 if(body.some(e=>e.type==='llm/retry-started'&&!owned.has(e.seq)))reject('重试开始事件没有对应的原始失败。')
 return proofs
}
function declaredCall(body,call){
 const d=call?.data
 const assistant=call&&body.slice(0,call.seq).findLast(e=>e.type==='assistant/message'&&e.data?.turn===d.turn&&e.data?.step===d.step)
 const matching=assistant?.data.message?.content?.filter(b=>b.type==='tool-call'&&b.id===d.callId)
 return matching?.length===1&&matching[0].name===d.name&&same(matching[0].arguments,d.arguments)
}
function nativeResult(body,call,result){
 return call?.type==='tool/call'&&declaredCall(body,call)&&result?.type==='tool/result'&&call.seq<result.seq&&call.data.turn===result.data.turn&&call.data.step===result.data.step&&
  result.surfaceOp==='append'&&same(result.sourceEventSeqs,[call.seq])&&result.data.message?.role==='tool'&&result.data.message.toolCallId===call.data.callId&&
  same(result.data.message.source,{kind:'tool',callId:call.data.callId})
}
function expectedEndpoint(policy){
 if(Object.hasOwn(endpoints,policy?.provider))return endpoints[policy.provider]
 if(policy?.provider==='deepseek-search-api'&&typeof policy.baseURL==='string'){
  const url=new URL(policy.baseURL)
  if(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash)return url.href.replace(/\/+$/u,'')+'/search'
 }
 return null
}
export function searchAuditOwners(intervals,audits,reject){
 const pairs=new Map(),owners=new Map(),slots=new Map(intervals.map(job=>[job,job.queryCount]))
 for(const event of audits){
  const {id,phase}=event.data,op=pairs.get(id)
  if(phase==='started'&&!op)pairs.set(id,{start:event})
  else if(op&&!op.end&&['failed','succeeded'].includes(phase)&&op.start.seq<event.seq)op.end=event
  else reject('检索操作缺少唯一的起止记录。')
 }
 while(owners.size<pairs.size){
  let progress=false
  for(const [id,op] of pairs){
   if(owners.has(id))continue
   if(!op.end)reject('检索操作缺少终态。')
   const possible=intervals.filter(job=>slots.get(job)>0&&job.call.seq<op.start.seq&&op.end.seq<job.result.seq&&
    (op.end.data.phase!=='failed'||job.result.data.message.isError===true))
   if(!possible.length)reject('检索起止事件与实际工具结果、时间区间或批量数量冲突。')
   if(possible.length!==1)continue
   const [job]=possible
   owners.set(id,job);slots.set(job,slots.get(job)-1);progress=true
  }
  if(!progress)reject('并发检索日志缺少可唯一归属的操作标识。')
 }
 return owners
}
function searchProof(body,options,reject){
 const audits=body.filter(e=>e.type==='web/search-operation')
 const calls=body.filter(e=>e.type==='tool/call'&&e.data.name==='web_search')
 if(!audits.length&&!calls.length)return []
 const policy=options.policySnapshot?.search,endpoint=expectedEndpoint(policy)
 if(options.role!=='research'||!policy?.enabled||!endpoint)reject('检索审计缺少本次研究允许的冻结搜索策略。')
 const intervals=[]
 for(const call of calls){
  const result=body.find(e=>e.type==='tool/result'&&e.surfaceOp==='append'&&e.data.message?.toolCallId===call.data.callId)
  const step=body.slice(0,call.seq).findLast(e=>e.type==='step/start'||e.type==='step/end')
  if(!nativeResult(body,call,result)||step?.type!=='step/start'||step.data.turn!==call.data.turn||step.data.step!==call.data.step||
    body.slice(call.seq+1,result.seq).some(e=>e.type==='step/start'||e.type==='step/end'))reject('检索审计缺少同一模型步骤的请求和原生工具结果。')
  const header=body.slice(0,call.seq).findLast(e=>e.type==='request/header')
  if(!header?.data?.header?.tools?.some(t=>t.name==='web_search'))reject('实际模型请求未公布检索工具。')
  const args=typeof call.data.arguments==='string'?JSON.parse(call.data.arguments):call.data.arguments
  if(!keys(args,['queries'])||!Array.isArray(args.queries)||!args.queries.length||args.queries.length>(policy.maxQueries??4)||args.queries.some(q=>typeof q!=='string'||!q.trim()))reject('检索请求与冻结的查询边界不符。')
  intervals.push({call,result,queryCount:new Set(args.queries).size,operations:new Map()})
 }
 const assigned=searchAuditOwners(intervals,audits,reject),owners=new Map()
 for(const e of audits){
  const d=e.data,job=assigned.get(d.id),at=Date.parse(d?.at)
  if(!job||!plainEvent(e))reject('检索审计无法唯一归属某次原生 web_search。')
  if(!uuid.test(d?.id)||d.provider!==policy.provider||d.endpoint!==endpoint||!Number.isFinite(at)||at<job.call.time||at>e.time||e.time>job.result.time)reject('检索事件身份、时间或实际提供方不符。')
  const common=['id','at','phase','provider','endpoint']
  if(d.phase==='started'){
   if(!keys(d,[...common,'maxResults'])||d.maxResults!==(policy.maxResults??8)||owners.has(d.id))reject('检索开始事件或请求上限不符。')
   owners.set(d.id,job);job.operations.set(d.id,{start:e});continue
  }
  const op=job.operations.get(d.id)
  if(owners.get(d.id)!==job||!op||op.end||!integer(d.durationMs)||at<Date.parse(op.start.data.at)||d.durationMs>e.time-job.call.time)reject('检索终态缺少唯一对应的开始事件。')
  if(d.phase==='succeeded'){
   if(!keys(d,[...common,'durationMs','sourceCount','truncated'])||!integer(d.sourceCount)||d.sourceCount>op.start.data.maxResults||typeof d.truncated!=='boolean')reject('检索成功事件中的数量或完整性标记不符。')
  }else if(d.phase!=='failed'||!keys(d,[...common,'durationMs','code'])||!/^WEB_[A-Z_]{1,75}$/u.test(d.code))reject('未知检索终态。')
  op.end=e
 }
 return intervals.map(({call,result,queryCount,operations})=>{
  const pairs=[...operations.values()]
  if(pairs.length!==queryCount||pairs.some(op=>!op.end))reject('批量查询数量或检索终态不完整。')
  const failures=pairs.filter(op=>op.end.data.phase==='failed')
  if(failures.length){
   if(result.data.message.isError!==true||!failures.some(op=>op.end.data.code===result.data.error?.code))reject('检索失败与实际工具返回不符。')
  }else{
   const count=result.data.meta?.sources?.length,total=pairs.reduce((sum,op)=>sum+op.end.data.sourceCount,0)
   if(result.data.message.isError!==false||!integer(count)||count>(policy.maxResults??8)||count>total||queryCount===1&&count!==total)reject('检索成功记录与返回的来源数不符。')
  }
  return {callId:call.data.callId,requestSeq:call.seq,resultSeq:result.seq,operationCount:pairs.length,
   operations:pairs.map(op=>({id:op.start.data.id,startSeq:op.start.seq,endSeq:op.end.seq,phase:op.end.data.phase})),resultHash:digest(result.data)}
 })
}

function pruneRecord(body,index,surface,pruner,reject){
 const e=body[index],d=e.data,replacement=body[index+1],seq=d?.shadowedSeqs?.[0],original=body[seq]
 if(!plainEvent(e)||!keys(d,['shadowedSeqs','shadowedTokenCount','shadowedRange'])||!integer(seq)||seq>=index||!surface.includes(seq)||
  !same(d.shadowedSeqs,[seq])||!same(d.shadowedRange,{start:seq,end:seq})||!nativeResult(body,body[original?.sourceEventSeqs?.[0]],original)||
  price(original.data.message)!==d.shadowedTokenCount||replacement?.type!=='tool/result'||!same(replacement.surfaceOp,{op:'replace',startSeq:seq,endSeq:seq})||
  !same(replacement.sourceEventSeqs,[seq]))reject('裁剪记录未绑定当前表面上的原生工具结果。')
 const content=pruner.pruneContent(original.data.message.content)
 if(!content||!same(replacement.data,{...original.data,message:{...original.data.message,content}}))reject('裁剪后的工具结果不等于 DSH 对原结果的确定性裁剪。')
 return {sourceSeq:seq,replacementSeq:replacement.seq,callId:original.data.message.toolCallId,sourceHash:digest(original.data),replacementHash:digest(replacement.data)}
}
function compactionRecord(body,index,surface,ids,prunedSeqs,previous,reject){
 const open=body[index],streams=[]
 let offset=index+1
 while(body[offset]?.type==='section/model-call')streams.push(body[offset++])
 const call=streams.at(-1),summary=body[offset],checkpoint=body[offset+1],end=body[offset+2],d=summary?.data
 let preceding=index-1
 while(prunedSeqs.has(preceding)&&body[preceding-1]?.type==='compaction/prune')preceding-=2
 if(previous?.endSeq===preceding)preceding=previous.stepEndSeq
 const stepEnd=body[preceding],nextStep=body[offset+3],life=open.data,turn=life?.turn
 if(summary?.type==='compaction/end'){
  const after=body[offset+1]
  if(!plainEvent(open)||!keys(life,['compactionId','turn'])||!uuid.test(life.compactionId)||ids.has(life.compactionId)||
   stepEnd?.type!=='step/end'||stepEnd.data.turn!==turn||!streams.length||streams.some(e=>!plainEvent(e)||!keys(e.data,['provider','model'])||!e.data.provider||!e.data.model)||
   !plainEvent(summary)||!same(summary.data,{...life,error:'summarization produced no text summary content'})||
   after?.type!=='step/start'||after.data.turn!==turn||after.data.step!==stepEnd.data.step+1)reject('未产出摘要的压缩回执或后续步骤不符。')
  ids.add(life.compactionId)
  return {failed:true,compactionId:life.compactionId,startSeq:open.seq,endSeq:summary.seq,streamSeqs:streams.map(e=>e.seq)}
 }
 if(!plainEvent(open)||!keys(life,['compactionId','turn'])||!uuid.test(life.compactionId)||ids.has(life.compactionId)||!Number.isSafeInteger(turn)||turn<1||
  stepEnd?.type!=='step/end'||stepEnd.data.turn!==turn||(!call||streams.some(e=>!plainEvent(e)||!keys(e.data,['provider','model'])||typeof e.data.provider!=='string'||typeof e.data.model!=='string'))||summary?.type!=='compaction/summary'||!plainEvent(summary)||
  !keys(d,['compactionId','summary','rawOutput','llmStreamCall','shadowedRange','shadowedSeqs','shadowedTokenCount','provider','model'],['maxTokens','usage'])||
  d.compactionId!==life.compactionId||d.llmStreamCall!==true||typeof d.provider!=='string'||!d.provider||typeof d.model!=='string'||!d.model||
  !same(call.data,{provider:d.provider,model:d.model})||end?.type!=='compaction/end'||!plainEvent(end)||!same(end.data,life)||
  nextStep?.data?.turn!==turn||!(nextStep.type==='compaction/start'||nextStep.type==='step/start'&&nextStep.data.step===stepEnd.data.step+1))reject('压缩事务与当前回合、真实模型调用或续接步骤不一致。')
 ids.add(life.compactionId)
 if(d.maxTokens!==undefined&&(!integer(d.maxTokens)||d.maxTokens===0)||d.usage!==undefined&&(!keys(d.usage,[],['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens'])||
   Object.values(d.usage).some(n=>!integer(n))))reject('压缩提供方用量或输出上限不合法。')
 if(!Array.isArray(d.rawOutput)||!d.rawOutput.length||!d.rawOutput.every(b=>keys(b,['type','text'])&&['text','reasoning'].includes(b.type)&&typeof b.text==='string')||
  !Array.isArray(d.summary)||!d.summary.some(b=>b.text?.trim())||!same(d.summary,d.rawOutput.filter(b=>b.type==='text')))reject('压缩摘要与原模型实际文字输出不同。')
 const span=d.shadowedRange,seqs=d.shadowedSeqs,first=surface.indexOf(span?.start),last=surface.indexOf(span?.end)
 const selected=first>=0&&last>=first?surface.slice(first,last+1):[]
 if(!keys(span,['start','end'])||!selected.length||!same(selected,seqs)||seqs.some(n=>!messageTypes.has(body[n].type))||
  selected.reduce((sum,n)=>sum+price(message(body[n])),0)!==d.shadowedTokenCount)reject('摘要所替换的原消息列表或原 token 计量不符。')
 const session={surface:{nodes:surface,replaceGeneration:0},eventAt:n=>body[n]}
 if(!toolPairingBalancedBefore(session,span.start)||!toolPairingBalancedAfter(session,span.end))reject('压缩截断了原工具调用及结果的一对消息。')
 if(checkpoint?.type!=='user/message'||!same(checkpoint.surfaceOp,{op:'replace',startSeq:span.start,endSeq:span.end})||
  !same(checkpoint.sourceEventSeqs,[open.seq,summary.seq,...selected])||!keys(checkpoint.data,['id','role','source','content'])||
  !uuid.test(checkpoint.data.id)||checkpoint.data.role!=='user'||!same(checkpoint.data.source,compactCheckpointSource(life.compactionId))||
  !same(checkpoint.data.content,[textBlock(opening),...d.summary,textBlock('</compacted-summary>')]))reject('派生上下文与压缩产物、来源序号或固定原生封装不匹配。')
 return {compactionId:life.compactionId,stepEndSeq:stepEnd.seq,startSeq:open.seq,streamSeq:call.seq,streamSeqs:streams.map(s=>s.seq),summarySeq:summary.seq,checkpointSeq:checkpoint.seq,endSeq:end.seq,
  shadowedSeqs:selected,sourceHash:digest(selected.map(n=>message(body[n]))),summaryHash:digest(d.summary),rawOutputHash:digest(d.rawOutput),
  checkpointHash:digest(checkpoint.data),actualRoute:{provider:d.provider,model:d.model},repeatedEnvironmentSeqs:[]}
}

export function sectionNativeHistory(body,options,reject){
 const checkpointSeqs=new Set(),contextSeqs=new Set(),prunedSeqs=new Set(),proof={searches:[],prunes:[],compactions:[]}
 if(!body.some(e=>nativeHistoryTypes.includes(e.type))){
  if(body.some(e=>e.surfaceOp!==undefined&&e.surfaceOp!=='append'))reject('会话中出现未绑定原生事务的消息替换。')
  return {checkpointSeqs,contextSeqs,prunedSeqs,proof:null}
 }
 const openTurn=body.find(e=>e.type==='turn/start'),endTurn=body.at(-1)
 if(!openTurn||endTurn?.type!=='turn/end'||options.policySnapshot?.revision!==options.policyRevision||
  body.some(e=>(nativeHistoryTypes.includes(e.type)&&(e.seq<=openTurn.seq||e.seq>=endTurn.seq))||
    e.data?.turn!==undefined&&e.data.turn!==openTurn.data.turn))reject('扩展事件没有绑定本次已冻结的策略和独立回合。')
 const inputIds=body.filter(e=>e.type==='user/message').map(e=>e.data?.id)
 if(inputIds.some(id=>!uuid.test(id))||new Set(inputIds).size!==inputIds.length)reject('派生消息使用未知或重复的消息标识。')
 const retries=verifiedTransportRetries(body,reject)
 if(retries.length)proof.modelRetries=retries
 proof.searches=searchProof(body,options,reject)
 const surface=[],changes=new Map(),consumed=new Set(),ids=new Set()
 let pruner
 for(const [i,e] of body.entries()){
  if(e.type==='compaction/prune'){
   pruner??=new ToolResultPruner(new Context(),{})
   const row=pruneRecord(body,i,surface,pruner,reject)
   proof.prunes.push(row);prunedSeqs.add(row.replacementSeq);changes.set(row.replacementSeq,[row.sourceSeq]);consumed.add(i)
  }else if(e.type==='compaction/start'){
   const row=compactionRecord(body,i,surface,ids,prunedSeqs,proof.compactions.at(-1),reject)
   if(row.failed){
    (proof.failedCompactions??=[]).push(row)
    consumed.add(i);consumed.add(row.endSeq)
    continue
   }
   proof.compactions.push(row);checkpointSeqs.add(row.checkpointSeq);changes.set(row.checkpointSeq,row.shadowedSeqs)
   for(const n of [i,row.summarySeq,row.endSeq])consumed.add(n)
   const remaining=new Set(row.shadowedSeqs.filter(n=>['agent-instructions','runtime-context'].includes(body[n].data?.source?.kind)))
   // DSH may re-install an environment message after its prior copy was shadowed. The generated id alone changes.
   for(let n=row.endSeq+2;body[row.endSeq+1]?.type==='step/start'&&body[n]?.type==='user/message';n++){
    const later=body[n],{id,...content}=later.data
    const matches=[...remaining].filter(old=>{const {id:priorId,...prior}=body[old].data;return priorId!==id&&same(prior,content)})
    if(matches.length!==1||!uuid.test(id)||later.surfaceOp!=='append'||later.sourceEventSeqs!==undefined)reject('压缩后出现与原环境不匹配的输入。')
    remaining.delete(matches[0]);contextSeqs.add(n);row.repeatedEnvironmentSeqs.push(n)
   }
  }
  if(e.type.startsWith('compaction/')&&!consumed.has(i))reject('压缩日志存在游离或未识别的事务事件。')
  if(e.surfaceOp==='append'){
   if(!messageTypes.has(e.type))reject('非消息事件尝试改变模型可见内容。')
   surface.push(i)
  }
  else if(e.surfaceOp!==undefined){
   const old=changes.get(i),at=old?surface.indexOf(old[0]):-1
   if(!old||at<0||!same(surface.slice(at,at+old.length),old))reject('消息表面出现未核实的变更。')
   surface.splice(at,old.length,i)
  }
 }
 return {checkpointSeqs,contextSeqs,prunedSeqs,proof}
}
