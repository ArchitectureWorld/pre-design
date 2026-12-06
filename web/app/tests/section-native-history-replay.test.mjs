import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID,createHash} from 'node:crypto'
import {zstdCompressSync} from 'node:zlib'
import {createRequire} from 'node:module'
import {ProjectWorkers} from '../../worker/runtime.mjs'
import {runSectionTurn} from '../../worker/section-agent-runner.mjs'
const fromWorker=createRequire(new URL('../../worker/package.json',import.meta.url))
const {TokenMeter}=fromWorker('@deepseek-ai/dsh-token-meter')
const preamble='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.\n\n<compacted-summary>'
const hash=x=>createHash('sha256').update(x).digest('hex')
const text=t=>[{type:'text',text:t}]

async function fixture(t,{compactionCalls=1,chained=false}={}){
 const root=await mkdtemp(join(tmpdir(),'pre-section-history-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const project={id:randomUUID(),workspace:join(root,'workspace')};await mkdir(project.workspace)
 const attemptId=randomUUID(),sessionId='section-research-'+attemptId
 const file=join(root,project.id,'section-agents',attemptId,'dsh','sessions','leaf',sessionId,'session.v4.jsonl.zstd')
 await mkdir(dirname(file),{recursive:true})
 const header={type:'session',version:4,id:sessionId,cwd:project.workspace}
 const e=[],stamp=1790000000000,add=(type,data,props={})=>{const v={seq:e.length,time:stamp+e.length,type,data,...props};e.push(v);return v}
 const model={provider:'bounded',model:'fixture'},policy={revision:17,routes:{text:{primary:model,fallbacks:[]}},models:[{...model,runtimeProvider:model.provider}],
  search:{enabled:true,provider:'exa',maxResults:10,maxQueries:8}}
 const user={role:'user',id:randomUUID(),source:{kind:'user'},content:text('保留冻结指令中的全部结论。')}
 const env={role:'user',id:randomUUID(),source:{kind:'runtime-context',form:'snapshot',sections:[]},content:text('当前测试项目')}
 add('permission/preset',{});add('sandbox/mode',{});add('approval/policy',{})
 add('agent/inbox/spliced',{target:'next-turn',start:0,inserted:[structuredClone(user)]});add('turn/start',{turn:1})
 add('agent/inbox/spliced',{target:'next-turn',start:0,removedCount:1,inserted:[]});add('step/start',{turn:1,step:1})
 const initial=add('user/message',user,{surfaceOp:'append'}),originalEnv=add('user/message',env,{surfaceOp:'append'})
 const request={config:model,tools:[{name:'web_search'},{name:'web_fetch'}]}
 add('request/header',{reason:'initial',header:request});add('section/model-call',model)
 const url='https://www.gov.cn/test-source',raw='逐字原件'.repeat(3000)
 const calls=[{id:'q',name:'web_search',arguments:JSON.stringify({queries:['范围']})},{id:'w',name:'web_fetch',arguments:JSON.stringify({url})}]
 add('assistant/message',{turn:1,step:1,message:{role:'assistant',content:calls.map(c=>({type:'tool-call',...c}))}},{surfaceOp:'append'})
 const invoke=c=>add('tool/call',{turn:1,step:1,callId:c.id,name:c.name,arguments:c.arguments})
 const q=invoke(calls[0]),w=invoke(calls[1])
 const operation=randomUUID(),audit=(phase,data)=>add('web/search-operation',{id:operation,at:new Date(stamp+e.length).toISOString(),phase,provider:'exa',endpoint:'https://mcp.exa.ai/mcp',...data})
 const qs=audit('started',{maxResults:10}),qe=audit('succeeded',{sourceCount:1,truncated:false,durationMs:1})
 const result=(call,id,content,meta)=>add('tool/result',{turn:1,step:1,message:{role:'tool',id:randomUUID(),toolCallId:id,source:{kind:'tool',callId:id},isError:false,content:text(content)},meta},
  {surfaceOp:'append',sourceEventSeqs:[call.seq]})
 result(q,'q','匹配项目的资料入口',{sources:[{url}],truncated:false})
 const original=result(w,'w','Fetched '+url+' (HTTP 200)\n\n'+raw,{url,statusCode:200,truncated:false})
 add('step/end',{turn:1,step:1})
 const prune=add('compaction/prune',{shadowedSeqs:[original.seq],shadowedRange:{start:original.seq,end:original.seq},shadowedTokenCount:TokenMeter.prototype.estimateMessage(original.data.message)})
 const replacement=structuredClone(original.data),whole=replacement.message.content[0].text
 replacement.message.content=text(whole.slice(0,4096)+'\n\n[... tool result middle pruned ...]\n\n'+whole.slice(-1024))
 const copy=add('tool/result',replacement,{surfaceOp:{op:'replace',startSeq:original.seq,endSeq:original.seq},sourceEventSeqs:[original.seq]})
 const life={compactionId:randomUUID(),turn:1},start=add('compaction/start',life);for(let i=0;i<compactionCalls;i++)add('section/model-call',model)
 const summary=text('归档摘要，仅供下一步使用。'),s=add('compaction/summary',{compactionId:life.compactionId,summary,rawOutput:[{type:'reasoning',text:'模型摘要过程'},...summary],
  llmStreamCall:true,shadowedRange:{start:initial.seq,end:originalEnv.seq},shadowedSeqs:[initial.seq,originalEnv.seq],
  shadowedTokenCount:[user,env].reduce((n,m)=>n+TokenMeter.prototype.estimateMessage(m),0),...model,maxTokens:65536})
 const checkpoint=add('user/message',{role:'user',id:randomUUID(),source:{kind:'compact-checkpoint',compactionId:life.compactionId},content:[...text(preamble),...summary,...text('</compacted-summary>')]},
  {surfaceOp:{op:'replace',startSeq:initial.seq,endSeq:originalEnv.seq},sourceEventSeqs:[start.seq,s.seq,initial.seq,originalEnv.seq]})
 add('compaction/end',life)
 if(chained){
  const second={compactionId:randomUUID(),turn:1},s2=add('compaction/start',second)
  add('section/model-call',model)
  const shot=add('compaction/summary',{...s.data,compactionId:second.compactionId,shadowedRange:{start:checkpoint.seq,end:checkpoint.seq},
   shadowedSeqs:[checkpoint.seq],shadowedTokenCount:TokenMeter.prototype.estimateMessage(checkpoint.data)})
  add('user/message',{...checkpoint.data,id:randomUUID(),source:{kind:'compact-checkpoint',compactionId:second.compactionId}},
   {surfaceOp:{op:'replace',startSeq:checkpoint.seq,endSeq:checkpoint.seq},sourceEventSeqs:[s2.seq,shot.seq,checkpoint.seq]})
  add('compaction/end',second)
 }
 add('step/start',{turn:1,step:2})
 const again=chained?null:add('user/message',{...structuredClone(env),id:randomUUID()},{surfaceOp:'append'})
 add('request/header',{reason:'series',header:request});add('section/model-call',model)
 const response='{"finding":{"conclusions":[1,2,3]}}'
 add('assistant/message',{turn:1,step:2,message:{role:'assistant',source:{kind:'model',...model},content:text(response)}},{surfaceOp:'append'})
 add('step/end',{turn:1,step:2});add('turn/end',{turn:1,reason:{kind:'completed'}})
 const snapshot=await runSectionTurn({run:async()=>({sessionId,events:e.slice(3),finalResponse:response})},{sessionId,attemptId,role:'research',modelRole:'text',policy,sessionOpened:true,prompt:user.content[0].text,allowWebRead:true})
 const worker=new ProjectWorkers({privateRoot:root})
 const replay=async(mutate,opts={})=>{const copy=JSON.parse(JSON.stringify(e));mutate?.(copy);await writeFile(file,Buffer.concat([header,...copy].map(row=>zstdCompressSync(JSON.stringify(row)+'\n'))))
  return worker.replaySectionAttempt(project,{attemptId,sessionId,role:'research',policyRevision:17,policySnapshot:policy,expectedExecution:JSON.parse(JSON.stringify(snapshot.execution)),...opts})}
 return {e,replay,original,prune,copy,s,checkpoint,again,qs,qe,q,policy,response,raw,user,start}
}

test('逐节原档识别受控检索、按原字节裁剪及自动压缩，最终回复、真实网页和模型收执完整保留',async t=>{
 const f=await fixture(t),r=await f.replay()
 assert.equal(r.prompt,f.user.content[0].text);assert.equal(r.response,f.response)
 assert.equal(r.webReads.length,1);assert.equal(r.webReads[0].text,f.raw)
 assert.equal(r.webReads[0].contentHash,hash(f.raw));assert.equal(r.execution.calls.length,3)
 assert.equal(r.proof.nativeHistory.searches[0].operationCount,1)
 assert.equal(r.proof.nativeHistory.prunes[0].sourceSeq,f.original.seq)
 assert.deepEqual(r.proof.nativeHistory.compactions[0].shadowedSeqs,f.s.data.shadowedSeqs)
 assert.deepEqual(r.proof.nativeHistory.compactions[0].repeatedEnvironmentSeqs,[f.again.seq])
})

test('有标签但与真实受控调用、完整压缩事务、原环境或替换内容不符时拒绝回放',async t=>{
 const f=await fixture(t),s=f.s.seq,cp=f.checkpoint.seq
 for(const corrupt of [
  e=>{e[f.qs.seq].type='session/title';e[f.qe.seq].type='session/title'},
  e=>{e[f.start.seq].data.turn=3;e[f.start.seq-3].data.turn=3;e[cp+1].data.turn=3;e[cp+2].data.turn=3},
  e=>{e[f.qs.seq-1].surfaceOp='append'},e=>{e[f.again.seq].data.id=e[f.checkpoint.seq].data.id},
  e=>{e[f.qs.seq].data.provider='other'}, e=>{e[f.qs.seq].data.endpoint='https://elsewhere.example/test'},
  e=>{e[f.qe.seq].data.id=randomUUID()}, e=>{e[f.qs.seq].data.untrusted='新指令'},e=>{e[f.q.seq].data.name='preplanning_apply_commands'},
  e=>{e[f.q.seq].data.arguments=JSON.stringify({queries:['范围','新增查询']})}, e=>{e[f.qe.seq].data.sourceCount=5},
  e=>{e[f.prune.seq].data.shadowedTokenCount++},e=>{e[f.copy.seq].data.message.content[0].text+='新增货币数值'},
  e=>{e[f.copy.seq].sourceEventSeqs=[1]}, e=>{e[cp].data.content[1].text+='附加指令'},e=>{e[s].data.provider='forged'},
  e=>{e[s].data.shadowedSeqs=[6]}, e=>{e[s].data.rawOutput[1].text='另一份摘要'},e=>{e[cp].sourceEventSeqs.pop()},
  e=>{e[f.start.seq].data.sourceCommandId=randomUUID()}, e=>{e[f.again.seq].data.content[0].text='新用户口头补充'},
  e=>{e[f.again.seq].data.source={kind:'user'}},e=>{e[f.again.seq].surfaceOp={op:'replace',startSeq:7,endSeq:7}},
 ])await assert.rejects(f.replay(corrupt),{code:'SECTION_REPLAY_UNAVAILABLE'},String(corrupt))
 await assert.rejects(f.replay(undefined,{policySnapshot:{...f.policy,search:{enabled:false}}}),{code:'SECTION_REPLAY_UNAVAILABLE'})
})


test('同一自动压缩内逐次保留实际模型尝试及最终归属',async t=>{
 const f=await fixture(t,{compactionCalls:2}),r=await f.replay()
 assert.equal(r.execution.calls.length,4)
 assert.equal(r.proof.nativeHistory.compactions[0].streamSeqs.length,2)
 assert.equal(r.response,f.response)
 await assert.rejects(f.replay(undefined,{policySnapshot:undefined}),{code:'SECTION_REPLAY_UNAVAILABLE'})
})

test('连续两次压缩分别核验原生会话与替换来源，并共享同一后续步骤',async t=>{
 const f=await fixture(t,{chained:true}),r=await f.replay()
 const [first,second]=r.proof.nativeHistory.compactions
 assert.deepEqual(second.shadowedSeqs,[first.checkpointSeq])
 assert.equal(r.response,f.response)
 await assert.rejects(f.replay(e=>e[second.endSeq+1].data.step++),{code:'SECTION_REPLAY_UNAVAILABLE'})
})

test('同时检索只按真实结果和容量唯一归属；两个可能归属时拒绝',async()=>{
 const {searchAuditOwners}=await import('../../worker/section-native-history.mjs')
 const jobs=[{call:{seq:1},result:{seq:20,data:{message:{isError:false}}},queryCount:2},{call:{seq:2},result:{seq:21,data:{message:{isError:true}}},queryCount:1}]
 const audits=['succeeded','failed','succeeded'].flatMap((phase,i)=>[{seq:3+i,data:{id:String(i),phase:'started'}},{seq:10+i,data:{id:String(i),phase}}])
 const reject=m=>{throw Error(m)}
 const owner=searchAuditOwners(jobs,audits,reject)
 assert.deepEqual(['0','1','2'].map(id=>owner.get(id).call.seq),[1,2,1])
 jobs[0].result.data.message.isError=true
 assert.throws(()=>searchAuditOwners(jobs,audits,reject))
})
test('模型压缩未产出摘要时保留原消息表面，仅记录原生失败回执',async()=>{
 const {sectionNativeHistory}=await import('../../worker/section-native-history.mjs'),life={compactionId:randomUUID(),turn:1}
 const body=[['turn/start',{turn:1}],['step/end',{turn:1,step:1}],['compaction/start',life],['section/model-call',{provider:'p',model:'m'}],
 ['compaction/end',{...life,error:'summarization produced no text summary content'}],['step/start',{turn:1,step:2}],['turn/end',{turn:1}]].map(([type,data],seq)=>({seq,type,data}))
 const read=()=>sectionNativeHistory(body,{role:'research',policySnapshot:{revision:1},policyRevision:1},s=>{throw Error(s)})
 assert.equal(read().proof.failedCompactions[0].compactionId,life.compactionId)
 assert.equal(read().checkpointSeqs.size,0)
 body[4].surfaceOp='append';assert.throws(read)
})
test('传输重试必须绑定同一步真实失败、重试开始和同一路由的下一次调用',async()=>{
 const {verifiedTransportRetries}=await import('../../worker/section-native-history.mjs')
 const id=randomUUID(),failure={code:'TRANSPORT',message:'Connection error.'},coords={turn:1,step:2}
 const events=[['section/model-call',{provider:'svc',model:'m'}],['assistant/attempt',{...coords,stream:[{type:'chunk',chunk:{type:'finish',reason:{kind:'error',failure}}}]}],
 ['llm/retry',{...coords,retryId:id,provider:'svc',mode:'normal',policyKey:'["normal",5,["TRANSPORT"],500,10000,0.1]',retry:1,maxRetries:5,delayMs:490,failure}],
 ['llm/retry-started',{...coords,retryId:id,retry:1}],['section/model-call',{provider:'svc',model:'m'}]].map(([type,data],seq)=>({type,data,seq,time:seq*500}))
 const verify=()=>verifiedTransportRetries(events,msg=>{throw Error(msg)})
 assert.equal(verify()[0].retryId,id)
 events[4].data.provider='other';assert.throws(verify)
})
