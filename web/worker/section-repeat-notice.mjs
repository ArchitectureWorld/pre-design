import {createRequire} from 'node:module'
import {isDeepStrictEqual} from 'node:util'
import {digest} from '../app/src/dossier/contract.mjs'

const require=createRequire(import.meta.url)
const plugin='@deepseek-ai/dsh-repeat-tool-reminder'
const noticeKind='repeat-tool-reminder'
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
function parsedArguments(value){
 if(typeof value!=='string')return value
 try{return JSON.parse(value)}catch{return value}
}

// Feed native post-execute observations to the installed DSH producer. Its exact
// thresholds, argument canonicalization and model-facing text are part of the check.
async function expectedNotices(body){
 const {apply,Config}=await import(plugin),handlers=new Map(),agent={}
 apply({on:(event,fn)=>handlers.set(event,fn)},Config({}))
 const post=handlers.get('tools/post-execute')
 const requested=new Map(),declared=new Map(),notices=new Map()
 let chain=[],lastKey
 for(const e of body){
  const d=e.data
  if(e.type==='assistant/message'){
   for(const b of d.message?.content??[])if(b.type==='tool-call')declared.set(b.id,{block:b,seq:e.seq,step:d.step,turn:d.turn})
  }
  if(e.type==='tool/call')requested.set(d.callId,e)
  if(e.type!=='tool/result')continue
  const call=requested.get(d.message?.toolCallId)
  if(!call)continue
  requested.delete(d.message.toolCallId)
  const {name,callId}=call.data,args=parsedArguments(call.data.arguments),decl=declared.get(callId)
  const key=digest({name,arguments:args})
  if(key!==lastKey)chain=[]
  lastKey=key
  const proven=decl&&decl.block.name===name&&isDeepStrictEqual(parsedArguments(decl.block.arguments),args)
   &&decl.turn===call.data.turn&&decl.step===call.data.step&&decl.seq<call.seq&&call.seq<e.seq&&d.step===call.data.step&&d.turn===call.data.turn
  chain.push({callId,resultSeq:e.seq,proven:!!proven})
  const observed=await post({agent,name,arguments:args},undefined,async()=>({kind:'allow'}))
  const note=observed.additionalContexts?.[0]
  if(note&&chain.every(s=>s.proven))notices.set(e.seq,{note,chain:[...chain],name,args,turn:d.turn,step:d.step})
 }
 return notices
}

export async function verifiedSectionNotices(body,user,inbox,reject){
 const messages=body.filter(e=>e.type==='user/message'&&e.data?.source?.kind===noticeKind)
 const accepted=new Map([[user.data.id,inbox.seq]]),proof=[]
 if(messages.length){
  const expected=await expectedNotices(body)
  const version=require(plugin+'/package.json').version
  for(const delivered of messages){
   const message=delivered.data,pos=delivered.seq
   const queue=body[pos-4],end=body[pos-3],consume=body[pos-2],start=body[pos-1],trigger=body[pos-5]
   const match=expected.get(trigger?.seq)
   if(!match||!uuid.test(message.id)||accepted.has(message.id)||Object.keys(message).some(k=>!['id','role','source','content'].includes(k))
    ||message.role!=='user'||!isDeepStrictEqual(message.source,match.note.source)||!isDeepStrictEqual(message.content,match.note.content)
    ||queue?.type!=='agent/inbox/spliced'||queue.data.target!=='next-step'||queue.data.start!==0||(queue.data.removedCount??0)!==0
    ||queue.data.inserted?.length!==1||!isDeepStrictEqual(queue.data.inserted[0],message)
    ||end?.type!=='step/end'||end.data.turn!==match.turn||end.data.step!==match.step
    ||consume?.type!=='agent/inbox/spliced'||consume.data.target!=='next-step'||consume.data.start!==0||consume.data.removedCount!==1||consume.data.inserted?.length!==0
    ||start?.type!=='step/start'||start.data.turn!==match.turn||start.data.step!==match.step+1)
    reject('原逐节提醒与真实工具重复调用、原生提示或同回合交接边界不一致。')
   accepted.set(message.id,queue.seq)
   proof.push({kind:noticeKind,producer:plugin,verifiedWithVersion:version,messageId:message.id,messageHash:digest(message),turn:match.turn,step:start.data.step,
    tool:match.name,count:match.chain.length,argumentsHash:digest(match.args),callIds:match.chain.map(s=>s.callId),
    resultSeqs:match.chain.map(s=>s.resultSeq),triggerCallId:match.chain.at(-1).callId,triggerResultSeq:trigger.seq,queuedSeq:queue.seq,deliveredSeq:pos})
  }
 }
 const queuedIds=new Set()
 for(const e of body.filter(e=>e.type==='agent/inbox/spliced')){
  for(const inserted of e.data?.inserted??[]){
   if(queuedIds.has(inserted.id)||accepted.get(inserted.id)!==e.seq||inserted.id===user.data.id&&!isDeepStrictEqual(inserted,user.data))
    reject('原逐节会话的收件箱有额外输入，无法绑定到原用户请求或已核实的原生提醒。')
   queuedIds.add(inserted.id)
  }
 }
 return proof
}
