import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {createProjectAgentCapacity} from '../src/project-agent-capacity.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'

const pgTest=(name,fn)=>test(name,{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},fn)
async function fixture(t){
 const {db,close}=await createTestDb()
 t.after(close)
 await createBaseTables(db)
 const store=await createSectionAgentStore(db), projectId=randomUUID(), jobId=randomUUID()
 await db.query("INSERT INTO projects(id,name) VALUES($1,'动态测试')",[projectId])
 await db.query("INSERT INTO jobs(id,project_id,status) VALUES($1,$2,'running')",[jobId,projectId])
 const capacity=createProjectAgentCapacity(db,async()=>({maxConcurrentSectionAgents:4}))
 return {db,projectId,jobId,store,capacity}
}

pgTest('逐节与普通槽共用实例池，重领同一节沿用实例，审阅结论来自已存结果',async t=>{
 const {readAgentActivity}=await import('../src/agent-activity.mjs')
 const {db,projectId,jobId,store,capacity}=await fixture(t)
 const spec={id:'outline-01-1',chapterId:'01',title:'节标题',depth:'inventory',skillIds:['C01.01']}
 await store.open({jobId,projectId,ownerId:'test',outlineVersion:8,inputHash:'a',policyRevision:0,tasks:[spec]})
 const ready=Promise.withResolvers(), done=Promise.withResolvers()
 const other=capacity.run(projectId,'research',async()=>{ready.resolve();await done.promise},{jobId,taskId:'other'})
 await ready.promise
 try{
  const first=await store.claim(jobId)
  const {active}=await readAgentActivity(db,projectId)
  const row=active.find(a=>a.taskId===spec.id)
  assert.equal(active.length,2)
  assert.equal(row.ordinal,2)
  assert.equal(row.attemptId,first.attemptId)
  assert.notEqual(row.attemptId,row.instanceId)
  assert.equal((await db.query('SELECT instance_id FROM pd_section_agent_attempts WHERE id=$1',[first.attemptId])).rows[0].instance_id,row.instanceId)
  assert.deepEqual(row.target,{kind:'section',id:spec.id,version:8,title:spec.title})
  await store.reportActivity(jobId,first.attemptId,{stage:'reading_material',prompt:'private'})
  assert.equal((await readAgentActivity(db,projectId)).active.find(a=>a.instanceId===row.instanceId).stage,'reading_material')
  await store.saveResearch(jobId,first.attemptId,{finding:{answer:'private'}},{})
  const review=await store.claim(jobId)
  await store.saveReview(jobId,review.attemptId,{decision:'revise',issues:['private reviewer text']},{})
  done.resolve();await other
  const retry=await store.claim(jobId)
  await store.reportActivity(jobId,retry.attemptId,{stage:'replaying_section'})
  const next=await readAgentActivity(db,projectId)
  assert.equal(next.active[0].instanceId,row.instanceId)
  assert.equal(next.active[0].stage,'replaying_section')
  assert.notEqual(retry.attemptId,row.attemptId)
  assert.ok(next.recent.find(a=>a.role==='review').detail.includes('返修'))
  await store.stop(jobId,'cancelled')
  await store.reportActivity(jobId,retry.attemptId,{stage:'generating'})
  const stopped=await readAgentActivity(db,projectId)
  assert.equal(stopped.active.length,0)
  assert.equal(stopped.recent.find(a=>a.attemptId===retry.attemptId).status,'cancelled')
  assert.doesNotMatch(JSON.stringify(stopped),/private/)
 }finally{done.resolve();await other}
})

pgTest('普通槽可上报等待和目标，异常、重启及迟到事件正确归档，项目隔离',async t=>{
 const {readAgentActivity,recoverAgentActivity}=await import('../src/agent-activity.mjs')
 const {db,projectId,jobId,capacity}=await fixture(t)
 const target={kind:'image',id:'page-3#media-figure-1',mediaId:'figure-1',pageId:'page-3',version:randomUUID(),title:'页面配图',prompt:'private'}
 let late,first
 await assert.rejects(capacity.run(projectId,'image',async report=>{
  late=report
  await report({stage:'waiting_for_image',target,detail:'private'})
  const state=await readAgentActivity(db,projectId)
  first=state.active[0]
  assert.equal(first.status,'waiting')
  assert.deepEqual(first.target,{kind:'image',id:'page-3#media-figure-1',mediaId:'figure-1',pageId:'page-3',version:target.version,title:'页面配图'})
  assert.equal(first.target.prompt,undefined)
  assert.equal(first.jobId,jobId)
  throw Error('private failure text')
 },{taskId:'image-task',jobId}),/private failure/)
 await late({stage:'response_received'})
 const failed=(await readAgentActivity(db,projectId)).recent[0]
 assert.equal(failed.status,'failed')
 const running=Promise.withResolvers(), done=Promise.withResolvers()
 const work=capacity.run(projectId,'image',async()=>{running.resolve();await done.promise},{jobId,taskId:'image-task'})
 await running.promise
 try{
  await recoverAgentActivity(db)
  const after=await readAgentActivity(db,projectId)
  assert.deepEqual(after.active,[])
  assert.equal(after.recent[0].instanceId,first.instanceId)
  assert.equal(after.recent[0].status,'interrupted')
  assert.deepEqual((await readAgentActivity(db,randomUUID())).recent,[])
  assert.doesNotMatch(JSON.stringify(after),/private/)
 }finally{done.resolve();await work}
 assert.equal((await readAgentActivity(db,projectId)).recent[0].status,'interrupted')
})

pgTest('旧运行只从已保存尝试提供文字历史，同步作业和关服中断保留真实阶段',async t=>{
 const {readAgentActivity}=await import('../src/agent-activity.mjs')
 const {db,projectId,jobId,store,capacity}=await fixture(t)
 const spec={id:'a',chapterId:'08',title:'场地 /home/private/file',depth:'inventory',skillIds:['C08.01']}
 await store.open({jobId,projectId,ownerId:'test',outlineVersion:3,inputHash:'a',policyRevision:0,tasks:[spec]})
 const legacy=randomUUID()
 await db.query("INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,finished_at) VALUES($1,$2,'a','research',0,'saved',now())",[legacy,jobId])
 const old=(await readAgentActivity(db,projectId)).recent[0]
 assert.equal(old.attemptId,legacy)
 assert.equal(old.instanceId,null)
 assert.equal(old.ordinal,null)
 assert.equal(old.role,'design')
 assert.doesNotMatch(old.target.title,/private/)
 await capacity.run(projectId,'layout',()=>{}, {stage:'layout_preview',taskId:'layout'})
 const page=(await readAgentActivity(db,projectId)).recent[0]
 assert.equal(page.jobId,null)
 assert.match(page.detail,/版式预览/)
 const stop=new AbortController()
 await assert.rejects(capacity.run(projectId,'review',()=>{stop.abort(Object.assign(Error('关闭'),{code:'SERVICE_RESTART'}));stop.signal.throwIfAborted()},
  {stage:'checking_image',signal:stop.signal}),/关闭/)
 assert.equal((await readAgentActivity(db,projectId)).recent[0].status,'interrupted')
})

pgTest('存在超过五十名并行执行者时快照保留全量活跃实例，最近记录有界',async t=>{
 const {readAgentActivity}=await import('../src/agent-activity.mjs')
 const {db,projectId}=await fixture(t)
 const capacity=createProjectAgentCapacity(db,async()=>({maxConcurrentSectionAgents:64}))
 const gate=Promise.withResolvers(),allClaimed=Promise.withResolvers(),version=randomUUID()
 let claimed=0
 const actions=Array.from({length:54},(_,index)=>capacity.run(projectId,'design',async()=>{
  if(++claimed===54)allClaimed.resolve()
  await gate.promise
 },{taskId:'point-observation-'+index,target:{kind:'point',id:'point-'+index,version,title:'研究点位'}}))
 try{
  await allClaimed.promise
  const {active}=await readAgentActivity(db,projectId)
  assert.equal(active.length,54)
  assert.equal(new Set(active.map(a=>a.instanceId)).size,54)
  assert.equal(new Set(active.map(a=>a.ordinal)).size,54)
  assert.ok(active.every(a=>a.target.kind==='point'&&a.target.version===version))
 }finally{gate.resolve();await Promise.all(actions)}
 assert.equal((await readAgentActivity(db,projectId)).recent.length,50)
})

pgTest('等待名额和前置节均提供真实等待记录，未领取的工作没有实例头像',async t=>{
 const {readAgentActivity}=await import('../src/agent-activity.mjs')
 const {db,projectId,jobId,store}=await fixture(t)
 const spec={id:'a',chapterId:'01',title:'研究',depth:'inventory',skillIds:['C01.01']}
 await store.open({jobId,projectId,ownerId:'test',outlineVersion:4,inputHash:'a',policyRevision:0,tasks:[spec,{...spec,id:'b',dependsOn:['a']}]})
 const first=await store.claim(jobId)
 const one=createProjectAgentCapacity(db,async()=>({maxConcurrentSectionAgents:1}))
 const wait=Promise.withResolvers(),abort=new AbortController()
 const work=one.run(projectId,'research',()=>assert.fail(),{taskId:'another',jobId,signal:abort.signal,onWait:wait.resolve})
 const rejected=assert.rejects(work,{name:'AbortError'})
 await wait.promise
 try{
  const {active,waitingTasks}=await readAgentActivity(db,projectId)
  assert.equal(active.length,1)
  assert.deepEqual(new Map(waitingTasks.map(w=>[w.taskId,w.stage])),new Map([['b','waiting_for_dependency'],['another','waiting_for_section_agent']]))
  assert.ok(waitingTasks.every(w=>w.instanceId===null&&w.attemptId===null))
 }finally{abort.abort();await rejected}
 assert.equal((await readAgentActivity(db,projectId)).waitingTasks.length,1)
 await store.saveResearch(jobId,first.attemptId,{finding:{}},{})
 assert.ok((await readAgentActivity(db,projectId)).waitingTasks.some(w=>w.role==='review'&&w.stage==='waiting_for_dispatch'))
})

test('高频相同回报和重复的临时阶段不会积压写库，最终阶段可等待后读取',async()=>{
 const {createInstanceReporter}=await import('../src/agent-activity.mjs')
 const started=Promise.withResolvers(),gate=Promise.withResolvers(),written=[]
 const r=createInstanceReporter(async v=>{written.push(v.stage);started.resolve();await gate.promise})
 r.report({stage:'generating'})
 await started.promise
 for(let i=0;i<100;i++){r.report({stage:'tool_result'});r.report({stage:'generating'})}
 r.report({stage:'response_received'})
 gate.resolve();await r.close()
 assert.deepEqual(written,['generating','response_received'])
})
