import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,mkdir,writeFile,rename,symlink,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {zstdCompressSync} from 'node:zlib'
import {ProjectWorkers} from '../../worker/runtime.mjs'
import {runSectionTurn} from '../../worker/section-agent-runner.mjs'

const hash=v=>createHash('sha256').update(v).digest('hex')
const route={provider:'recorded-provider',model:'frozen-model'}
const actual={provider:'runtime-provider',model:'frozen-model'}
async function fixture(t,role='research'){
 const privateRoot=await mkdtemp(join(tmpdir(),'section-replay-'));t.after(()=>rm(privateRoot,{recursive:true,force:true}))
 const project={id:randomUUID(),workspace:join(privateRoot,'project-files')},attemptId=randomUUID(),policyRevision=12
 const folder=join(privateRoot,project.id,'section-agents',attemptId),sessionId='section-'+role+'-'+attemptId
 await mkdir(project.workspace)
 const cwd=role==='research'?project.workspace:folder,prompt='本节冻结的原问题和资料包',raw='{"finding":"原模型回复"}',input='材料中的原句',url='https://www.gov.cn/replay-test'
 const user={source:{kind:'user'},role:'user',id:randomUUID(),content:[{type:'text',text:prompt}]}
 const original={status:'ok',kind:'text',path:'原始资料/委托.txt',text:input,startLine:1,endLine:1,contentHash:hash(input)}
 const events=[]
 function add(type,data){events.push({type,data,seq:events.length,time:1000+events.length})}
 add('permission/preset',{});add('sandbox/mode',{});add('approval/policy',{})
 add('agent/inbox/spliced',{inserted:[structuredClone(user)]});add('turn/start',{turn:1});add('user/message',user)
 add('request/header',{header:{config:actual,tools:(role==='research'?['preplanning_read_material','web_fetch']:[]).map(name=>({name}))}})
 add('section/model-call',actual)
 if(role==='research'){
  for(const [callId,name,args,text] of [['a','preplanning_read_material',{path:original.path},JSON.stringify(original)],['b','web_fetch',{url},'Fetched '+url+' (HTTP 200)\n\n已经取得的公开证据']]){
   add('tool/call',{turn:1,callId,name,arguments:JSON.stringify(args)})
   add('tool/result',{turn:1,message:{role:'tool',toolCallId:callId,isError:false,content:[{type:'text',text}]}})
  }
  add('section/model-call',actual)
 }
 add('assistant/message',{turn:1,message:{role:'assistant',source:{kind:'model',...actual},content:[{type:'text',text:raw}]}})
 add('turn/end',{turn:1,reason:{kind:'completed'}})
 const file=join(folder,'dsh','sessions','sdk-leaf',sessionId,'session.v4.jsonl.zstd')
 await mkdir(join(folder,'dsh','sessions','sdk-leaf',sessionId),{recursive:true})
 const header={type:'session',version:4,id:sessionId,cwd}
 const save=async(records=[header,...events])=>writeFile(file,Buffer.concat(records.map(e=>zstdCompressSync(JSON.stringify(e)+'\n'))))
 await save()
 const modelRole=role==='research'?'text':'vision'
 const policy={revision:policyRevision,routes:{[modelRole]:{primary:route,fallbacks:[]}},models:[{...route,runtimeProvider:actual.provider}]}
 const originalResult=await runSectionTurn({run:async()=>({sessionId,events:events.slice(3),finalResponse:raw})},
   {sessionId,role,modelRole,attemptId,policy,sessionOpened:true,prompt,allowWebRead:role==='research'})
 const opts={role,attemptId,sessionId,policyRevision,expectedExecution:JSON.parse(JSON.stringify(originalResult.execution))}
 const worker=new ProjectWorkers({privateRoot})
 const replay=(overrides={},p=project)=>worker.replaySectionAttempt(p,{...opts,...overrides})
 return {privateRoot,folder,project,worker,replay,save,events,header,opts,originalResult,original,prompt,raw,file,url}
}
test('从研究尝试的独立压缩帧取回原提示、回复和原生资料收执，模型不再次执行',async t=>{
 const f=await fixture(t)
 assert.equal(typeof f.worker.replaySectionAttempt,'function')
 const result=await f.replay()
 assert.equal(result.prompt,f.prompt);assert.equal(result.response,f.raw)
 assert.deepEqual(result.execution,f.opts.expectedExecution)
 const fetch=result.execution.webFetches?.[0]
 assert.equal(fetch?.callId,'b')
 assert.equal(fetch.sessionId,f.opts.sessionId)
 assert.equal(fetch.contentHash,hash('已经取得的公开证据'))
 assert.equal(fetch.retrievedAt,result.webReads[0].retrievedAt)
 const old=structuredClone(f.opts.expectedExecution);delete old.webFetches
 assert.equal((await f.replay({expectedExecution:old})).execution.webFetches,undefined)
 const incorrect={...actual,model:'not-allowed'}
 await assert.rejects(f.replay({policySnapshot:{revision:12,routes:{text:{primary:route,fallbacks:[]}},models:[{...route,runtimeProvider:incorrect.model}]}}))

 assert.equal(result.materialReads[0].contentHash,f.original.contentHash)
 assert.equal(result.materialReads[0].text,'材料中的原句')
 assert.equal(result.webReads[0].url,f.url)
 assert.equal(result.webReads[0].retrievedAt,new Date(f.events.find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='b').time).toISOString())
 assert.deepEqual(result.proof.projectId,f.project.id)
 assert.equal(result.proof.promptHash,hash(f.prompt));assert.equal(result.proof.responseHash,hash(f.raw))
 assert.match(result.proof.transcriptHash,/^[a-z0-9]{64}$/)
})
test('审核尝试只读取本尝试私有 cwd 并匹配原收执，拒绝角色错配、外项目和符号链接',async t=>{
 const f=await fixture(t,'review')
 assert.equal(typeof f.worker.replaySectionAttempt,'function')
 const result=await f.replay()
 assert.deepEqual(result.materialReads,[]);assert.deepEqual(result.webReads,[])
 await assert.rejects(f.replay({role:'research'}))
 await assert.rejects(f.replay({attemptId:randomUUID()}))
 await assert.rejects(f.replay({policyRevision:99}))
 await assert.rejects(f.replay({expectedExecution:undefined}))
 await assert.rejects(f.replay({},{...f.project,id:randomUUID()}))
 await f.save([{...f.header,cwd:f.project.workspace},...f.events]);await assert.rejects(f.replay())
 await f.save()
 const moved=f.folder+'-moved';await rename(f.folder,moved);await symlink(moved,f.folder);await assert.rejects(f.replay())
})
test('不确定终态、漏帧、原生路由或读取工具不匹配时，不回放推断出的收执',async t=>{
 const f=await fixture(t)
 assert.equal(typeof f.worker.replaySectionAttempt,'function')
 const wrong=structuredClone(f.opts.expectedExecution);wrong.parent.requests[0].model='other'
 await assert.rejects(f.replay({expectedExecution:wrong}))
 for(const change of [
  rows=>rows.at(-1).data.reason.kind='max-tokens',
  rows=>rows.splice(rows.findIndex(e=>e.type==='tool/result'),1),
  rows=>rows.find(e=>e.type==='tool/call').data.name='preplanning_apply_commands',
  rows=>rows.find(e=>e.type==='section/model-call').data.provider='unregistered',
  rows=>rows.find(e=>e.type==='request/header').data.header.config.model='unregistered',
  rows=>rows.find(e=>e.type==='user/message').data.content[0].text='另一个输入',
  rows=>rows.splice(-1,0,{...rows.at(-1),seq:50}),
 ]){
  const rows=structuredClone([f.header,...f.events]);change(rows);await f.save(rows)
  await assert.rejects(f.replay(),{code:'SECTION_REPLAY_UNAVAILABLE'})
 }
})

test('仅恢复由真实同参工具调用触发且在同回合下一步实际入箱的 DSH 提醒，拒绝伪装与外部补充',async t=>{
 const f=await fixture(t),events=structuredClone(f.events.slice(0,-2)),noticeId=randomUUID()
 const text='You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.'
 const notice={id:noticeId,role:'user',source:{kind:'repeat-tool-reminder',form:'notice',summary:'preplanning_get_context × 3'},content:[{type:'text',text}]}
 const add=(type,data)=>events.push({type,data,seq:events.length,time:2000+events.length})
 for(const step of [2,3,4]){
  const id='context-'+step,tool={name:'preplanning_get_context',arguments:'{}'}
  add('step/start',{turn:1,step});add('section/model-call',actual)
  add('assistant/message',{turn:1,step,message:{role:'assistant',content:[{type:'tool-call',id,...tool}]}})
  add('tool/call',{turn:1,step,callId:id,...tool})
  add('tool/result',{turn:1,step,message:{role:'tool',toolCallId:id,isError:false,content:[{type:'text',text:'{}'}]}})
  if(step===4)add('agent/inbox/spliced',{target:'next-step',start:0,inserted:[structuredClone(notice)]})
  add('step/end',{turn:1,step})
 }
 add('agent/inbox/spliced',{target:'next-step',start:0,removedCount:1,inserted:[]})
 add('step/start',{turn:1,step:5})
 add('user/message',structuredClone(notice));add('section/model-call',actual)
 add('assistant/message',{turn:1,step:5,message:{role:'assistant',source:{kind:'model',...actual},content:[{type:'text',text:f.raw}]}})
 add('step/end',{turn:1,step:5});add('turn/end',{turn:1,reason:{kind:'completed'}})
 const {sessionId,attemptId,policyRevision}=f.opts
 const policy={revision:policyRevision,routes:{text:{primary:route,fallbacks:[]}},models:[{...route,runtimeProvider:actual.provider}]}
 const {execution}=await runSectionTurn({run:async()=>({sessionId,events:events.slice(3),finalResponse:f.raw})},
  {sessionId,role:'research',modelRole:'text',attemptId,policy,sessionOpened:true,prompt:f.prompt,allowWebRead:true})
 const replay=()=>f.replay({expectedExecution:JSON.parse(JSON.stringify(execution)),policySnapshot:policy})
 const original=[f.header,...events],queue=a=>a.find(e=>e.type==='agent/inbox/spliced'&&e.data.inserted?.[0]?.id===noticeId)
 const printed=a=>a.find(e=>e.type==='user/message'&&e.data.id===noticeId)
 await f.save(original)
 const accepted=await replay()
 assert.equal(accepted.prompt,f.prompt)
 assert.equal(accepted.proof.nativeNotices.length,1)
 const n=accepted.proof.nativeNotices[0]
 assert.equal(n.kind,'repeat-tool-reminder');assert.equal(n.messageId,noticeId);assert.equal(n.count,3)
 assert.equal(n.triggerCallId,'context-4');assert.equal(n.deliveredSeq,printed(original).seq);assert.equal(n.queuedSeq,queue(original).seq)
 assert.match(n.messageHash,/^[0-9a-f]{64}$/);assert.match(n.argumentsHash,/^[0-9a-f]{64}$/)
 for(const mutate of [
  a=>{for(const n of [queue(a).data.inserted[0],printed(a).data])n.content[0].text+=' Extra instruction.'},
  a=>{for(const n of [queue(a).data.inserted[0],printed(a).data])n.source.kind='user'},
  a=>{for(const n of [queue(a).data.inserted[0],printed(a).data])n.source.summary='preplanning_get_context × 5'},
  a=>{const first=a.find(e=>e.type==='agent/inbox/spliced'&&e.data.inserted.length);first.data.inserted.push({...first.data.inserted[0],content:[{type:'text',text:'同标识的额外用户要求'}]})},
  a=>{for(const n of [queue(a).data.inserted[0],printed(a).data])n.source.kind='compaction'},
  a=>{queue(a).data.target='next-turn'},a=>{queue(a).data.inserted[0].id=randomUUID()},
  a=>{for(const e of a){if(e.type==='tool/call'&&e.data.callId==='context-3')e.data.arguments='{"different":true}'
    if(e.type==='assistant/message'&&e.data.step===3)e.data.message.content[0].arguments='{"different":true}'}},
  a=>{a.find(e=>e.type==='step/start'&&e.data.step===5).data.turn=2},
  a=>{queue(a).data.inserted.push({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text:'另一条实际用户要求'}]})},
  a=>{a.find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='context-4').data.message.toolCallId='different-call'},
  a=>{for(const n of [queue(a).data.inserted[0],printed(a).data])n.source.kind='runtime-context'},
 ]){
  const altered=structuredClone(original);mutate(altered);await f.save(altered)
  await assert.rejects(replay(),{code:'SECTION_REPLAY_UNAVAILABLE'})
 }
})
