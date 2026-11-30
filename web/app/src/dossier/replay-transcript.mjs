import {join} from 'node:path'
import {readSessionArchive} from '../../../worker/task-transcript.mjs'
import {modelRequestReceipts} from '../../../worker/execution-trace.mjs'
import {materialReadReceipts} from '../../../worker/material-read-receipts.mjs'
import {digest,problem} from './contract.mjs'

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const allowedTools=new Set(['preplanning_get_context','preplanning_read_material'])
const auditEvents=new Set(['permission/preset','sandbox/mode','approval/policy','agent/inbox/spliced','session/title','turn/start','turn/end',
  'step/start','step/end','system/message','user/message','request/header','request/context','assistant/attempt','assistant/message','tool/call','tool/result'])
const reject=message=>{throw problem('REPLAY_UNAVAILABLE',message)}
export async function readDossierReplay({privateRoot,project,jobId,sessionId,expectedPromptHash,signal,terminalResponse}){
  signal?.throwIfAborted()
  if(!uuid.test(project.id)||!uuid.test(jobId)||project.session_id!=='web-'+project.id||sessionId!==project.session_id+'-outline-'+jobId
    ||!/^[0-9a-f]{64}$/.test(expectedPromptHash))reject('原作业缺少项目、会话或冻结指令的身份。')
  let saved
  try{saved=await readSessionArchive(join(privateRoot,project.id,'dsh','sessions'),sessionId,signal,reject)}
  catch(error){signal?.throwIfAborted();if(error.code==='DOSSIER_REPLAY_UNAVAILABLE')throw error;reject('无法完整读取原作业会话。')}
  const {events,transcriptHash}=saved,header=events[0],body=events.slice(1)
  if(header?.type!=='session'||header.version!==4||header.id!==sessionId||header.cwd!==project.workspace
    ||header.isSeeded===true||Number(header.delegationDepth??0)!==0||header.origin==='subagent')
    reject('原作业会话不属于当前项目工作目录。')
  const starts=body.filter(e=>e.type==='turn/start'),ends=body.filter(e=>e.type==='turn/end'),end=ends[0]
  if(starts.length!==1||ends.length!==1||end!==body.at(-1)||end.data?.reason?.kind!=='completed'||starts[0].data?.turn!==end.data?.turn
    ||body.some((e,index)=>e.seq!==index||!auditEvents.has(e.type)))reject('原作业缺少唯一且完整的已完成只读回合。')
  const messages=body.filter(e=>e.type==='user/message')
  if(messages.some(e=>e.data?.role!=='user'||!['user','agent-instructions','runtime-context'].includes(e.data?.source?.kind)))reject('原作业包含未核定的额外指令。')
  const user=messages.filter(e=>e.data.source.kind==='user')
  const content=user[0]?.data?.content
  if(user.length!==1||user[0].seq<=starts[0].seq||!Array.isArray(content)||!content.every(b=>b.type==='text'&&typeof b.text==='string')
    ||digest(content.map(b=>b.text).join(''))!==expectedPromptHash)reject('原会话指令与当前冻结来源及版本不一致。')
  const seen=new Set(),pending=new Set()
  for(const e of body){
    const data=e.data
    if(e.type==='assistant/message'&&data?.message?.content?.some(b=>b.type==='tool-call'&&!allowedTools.has(b.name)))
      reject('原模型申请了总档只读范围之外的工具。')
    if(e.type==='tool/call'){
      if(!allowedTools.has(data?.name)||!data.callId||seen.has(data.callId))reject('原作业含有无法核实的工具操作。')
      seen.add(data.callId);pending.add(data.callId)
    }
    if(e.type==='tool/result'&&(data?.message?.role!=='tool'||!pending.delete(data.message.toolCallId)))reject('原作业工具收执与调用不匹配。')
  }
  if(pending.size)reject('原作业存在未返回的工具调用。')
  const last=body.findLast(e=>e.type==='assistant/message'),blocks=last?.data?.message?.content
  if(last?.data?.turn!==end.data.turn||last?.data?.message?.role!=='assistant'||!Array.isArray(blocks)||blocks.at(-1)?.type!=='text'
    ||!blocks.every(b=>b.type==='reasoning'||b.type==='text'&&typeof b.text==='string')
    ||body.some(e=>e.seq>last.seq&&['tool/call','tool/result','request/header','user/message'].includes(e.type)))reject('原作业缺少可辨认的完整最终回复。')
  const requests=modelRequestReceipts(body,sessionId).map(r=>({...r,turn:r.turn??null,step:r.step??null}))
  if(!requests.length||requests.some(r=>r.seq<=user[0].seq||r.seq>=last.seq))reject('原作业缺少对应回合的模型请求收执。')
  const attribution=last.data.message.source,route=requests.at(-1)
  if(attribution&&(attribution.kind!=='model'||attribution.provider!==route.provider||attribution.model!==route.model))reject('最终回复的模型与原请求收执不同。')
  const actualRoute=attribution?{provider:attribution.provider,model:attribution.model}:null
  const finalResponse=blocks.filter(b=>b.type==='text').map(b=>b.text).join('')
  const response=terminalResponse({events:body,finalResponse})
  if(!response.trim())reject('原作业最终回复为空。')
  return {response,materialReads:materialReadReceipts(body),replayedFromJobId:jobId,
    proof:{sourceJobId:jobId,sourceSessionId:sessionId,transcriptHash,responseHash:digest(response),promptHash:expectedPromptHash,eventCount:events.length,requests,...(actualRoute?{actualRoute}:{})}}
}
