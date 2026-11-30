import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {join} from 'node:path'
import pg from 'pg'
import sharp from 'sharp'
import {createApp} from '../src/server.mjs'
import {createProjectAgentCapacity} from '../src/project-agent-capacity.mjs'
import {confirmedOutlineFixture,draft} from './fixtures/outline.mjs'
import {readInputs} from '../src/dossier/store.mjs'
import {digest,nextSnapshot} from '../src/dossier/contract.mjs'
import {matchingSectionInstructionRetry} from '../src/section-recovery-source.mjs'

const users=[
 {id:'section-admin',role:'admin',token:'a'.repeat(40)},
 {id:'section-owner',role:'user',token:'b'.repeat(40)},
 {id:'section-neighbour',role:'user',token:'c'.repeat(40)}
]
const [admin,owner,neighbour]=users
const rows=[
 {id:'outline-02-1',title:'东侧步行入口',anchor:'东面支路',assumption:'东面支路在白天开放。',
  answer:'东面支路开放时，街区的人行入口宜设在东侧。',point:'入口与街口斑马线顺接，减少行人绕行。'},
 {id:'outline-02-2',title:'南侧公交接驳',anchor:'南侧公交站',assumption:'南侧公交站保留原址。',
  answer:'南侧公交站保留时，街区的人行主线可接入候车区。',point:'站点与街区之间留出连续的步行空间。'}
]

function writingResponse(chapter,rows){
 return {
  reportTitle:'东岸街区的步行联系',
  editorial:{subtitle:'街区入口与公交接驳',chapters:[{id:chapter,heading:'步行入口与接驳方向',lead:rows[0].answer}]},
  blocks:rows.map((row,index)=>({
   id:row.id,heading:row.title,sectionText:row.answer,sectionEvidenceIndexes:[],
   items:[{id:row.id+'-item-1',title:row.title,paragraphs:[row.answer],points:[row.point],evidenceIndexes:[],
    presentation:{layout:'image-left',note:'用街道剖面示意步行联系。',visualAnchor:row.anchor,icon:'site'},
    illustrations:[{id:'street-'+index,kind:'example',caption:row.anchor+'与步行联系',textAnchor:row.anchor,prompt:row.anchor+'附近的街道与人行通道方案示意图。'}]}],
   internalNotes:[row.assumption]
  }))
 }
}

function sectionReply(project,options,trace,rows){
 const {attemptId,policy,prompt,role}=options
 const line=prompt.trimEnd().split('\n').at(-1)
 assert.ok(line.startsWith('任务数据：'),'逐节模型收到冻结任务数据')
 const payload=JSON.parse(line.slice('任务数据：'.length)),row=rows.find(item=>item.id===payload.task.id)
 assert.ok(row,'只能处理已确认目录中的任务')
 const sessionId='section-'+role+'-'+attemptId,modelRole=role==='research'?'text':'vision'
 const route=policy.routes[modelRole].primary,time=Date.now()
 const request={sessionId,...route,time,seq:2,evidence:'request/header'}
 const execution={
  scope:'section-agent',attemptId,role,sessionId,requestedRole:modelRole,requestedPolicyRevision:policy.revision,
  requestedRoute:route,actualRoute:route,outcome:'completed',turnOutcome:'completed',eventCount:4,
  parent:{status:'recorded',requests:[request]},calls:[{sessionId,...route,time,seq:3,evidence:'llm/stream'}],
  turn:{start:{time,seq:1,turn:1,evidence:'turn/start'},end:{time,seq:4,turn:1,evidence:'turn/end'}}
 }
 trace.attempts.push({projectId:project.id,role,attemptId,taskId:row.id,sessionId})
 if(role==='review'){
  assert.equal(typeof payload.candidateHash,'string')
  assert.ok(payload.candidateHash.length>0)
  return {response:JSON.stringify({taskId:row.id,candidateHash:payload.candidateHash,decision:'pass',issues:[]}),execution,eventCount:4,webReads:[]}
 }
 assert.equal(role,'research')
 const finding={taskId:row.id,skillIds:[payload.task.skillIds[0]],status:'conditional',answer:row.answer,
  conclusions:[{kind:'proposal',text:row.point,evidenceIndexes:[],assumptions:[row.assumption]}],gaps:[]}
 return {response:JSON.stringify({finding,materials:[],policySources:[],externalSources:[]}),execution,eventCount:4,webReads:[]}
}

async function fixture(t,{verifyLayoutPages,chapter='02'}={}){
 const projectRows=rows.map(row=>({...row,id:row.id.replace('outline-02-','outline-'+chapter+'-')}))
 const config=process.env.PRE_DOSSIER_TEST_DATABASE?JSON.parse(process.env.PRE_DOSSIER_TEST_DATABASE):
  {host:'/tmp/pre-design-pg-1000',port:55439,database:'pre_design_web',user:'zetta'}
 const pool=new pg.Pool(config),schema='section_api_'+randomUUID().replaceAll('-','')
 await pool.query('CREATE SCHEMA '+schema)
 const db=new pg.Pool({...config,options:`-c search_path=${schema}`})
 const root=await mkdtemp(join(tmpdir(),'section-api-')),trace={attempts:[],writing:[],images:[]}
 let app
 t.after(async()=>{try{await app?.close()}finally{await db.end();await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();await rm(root,{recursive:true,force:true})}})
 const image=await sharp({create:{width:96,height:64,channels:3,background:'#508197'}}).png().toBuffer()
 const workers={
  async call(project){return {project:{projectId:project.id,currentRevision:0},proposals:[],stateObjects:[]}},
  async runSectionAgent(project,options){return sectionReply(project,options,trace,projectRows)},
  async run(project,prompt){trace.writing.push({projectId:project.id,prompt});return {response:JSON.stringify(writingResponse(chapter,projectRows)),eventCount:1,webReads:[]}},
  async workflowImageClient(){return {probe:async()=>({ready:true}),submit:async()=>({promptId:randomUUID()}),
   wait:async id=>{trace.images.push(id);return {images:[{data:image,format:'png'}]}}}},
  async listArtifacts(){return []},async close(){},async closeAll(){}
 }
 app=await createApp({db,workers,projectsRoot:root,users,verifyLayoutPages})
 const request=(method,url,payload,user=owner)=>app.inject({method,url,headers:{authorization:'Bearer '+user.token},...(payload?{payload}:{})})
 const policy=(await request('GET','/api/admin/models',null,admin)).json()
 const model=policy.models.find(m=>m.provider==='SenseNova'&&m.model==='sensenova-6.8-flash-lite')
 model.status='verified';model.capabilities.tools=true
 const configured=await request('PUT','/api/admin/models',{expectedRevision:policy.revision,policy},admin)
 assert.equal(configured.statusCode,200,configured.body)
 const state=async project=>{const response=await request('GET','/api/projects/'+project.id+'/state');assert.equal(response.statusCode,200,response.body);return response.json()}
 async function createProject(name,user=owner){
  const created=await request('POST','/api/projects',{name,requestId:randomUUID()},user)
  assert.equal(created.statusCode,200,created.body)
  const project=created.json(),path='/api/projects/'+project.id
  const uploaded=await request('POST',path+'/materials',{filename:'街区任务书.txt',content:Buffer.from('任务书提供项目所在地。').toString('base64'),requestId:randomUUID(),baseRevision:0},user)
  assert.equal(uploaded.statusCode,200,uploaded.body)
  await confirmedOutlineFixture(db,project.id)
  const outline=draft(uploaded.json().id);outline.questions=[]
  outline.chapters.find(row=>row.id===chapter).tasks=projectRows.map(row=>row.title)
  await db.query('UPDATE outline_versions SET draft=$2,flow=$3 WHERE project_id=$1',[project.id,outline,JSON.stringify([chapter])])
  return project
 }
 return {app,db,trace,state,request,createProject,workers}
}

test('普通用户在项目内独立研究、审核并复用本轮成果发布整套图文',{timeout:45000},async t=>{
 const f=await fixture(t),a=await f.createProject('东岸街区步行研究'),b=await f.createProject('西岸街区独立研究')
 const base='/api/projects/'+a.id
 const start={requestId:randomUUID(),baseRevision:0,outlineVersion:1}
 const accepted=await f.request('POST',base+'/workflow/section-research',start)
 assert.equal(accepted.statusCode,200,accepted.body)
 await f.app.waitForJobs()
 const afterResearch=await f.state(a),research=afterResearch.workflow.agentRun
 assert.equal(afterResearch.name,'东岸街区步行研究')
 assert.equal(afterResearch.jobs.find(job=>job.id===accepted.json().id)?.status,'completed',JSON.stringify(afterResearch.jobs))
 assert.equal(research?.jobId,accepted.json().id)
 assert.equal(research.status,'completed')
 assert.deepEqual(research.counts,{total:2,approved:2,blocked:0,active:0})
 assert.deepEqual(research.sections.map(s=>[s.taskId,s.status,s.finding.answer]),rows.map(row=>[row.id,'approved',row.answer]))
 assert.deepEqual(f.trace.attempts.map(c=>c.role+'/'+c.taskId).sort(),rows.flatMap(row=>['research/'+row.id,'review/'+row.id]).sort())
 assert.equal(new Set(f.trace.attempts.map(c=>c.sessionId)).size,4)
 assert.ok(f.trace.attempts.every(c=>c.projectId===a.id))
 assert.equal(afterResearch.workflow.current,null)
 assert.equal(afterResearch.workflow.visuals.current,null)
 assert.deepEqual(f.trace.writing,[]);assert.deepEqual(f.trace.images,[])
 const same=await f.request('POST',base+'/workflow/section-research',start)
 assert.equal(same.statusCode,200,same.body);assert.equal(same.json().id,accepted.json().id)

 const foreign=await f.request('GET',base+'/state',null,neighbour)
 assert.equal(foreign.statusCode,404)
 assert.equal((await f.request('POST',base+'/workflow/section-research',{...start,requestId:randomUUID()},neighbour)).statusCode,404)
 const separate=await f.state(b)
 assert.equal(separate.name,'西岸街区独立研究')
 assert.equal(separate.workflow.agentRun,null)
 assert.equal(separate.jobs.length,0)
 assert.ok(!JSON.stringify(separate).includes(rows[0].answer))

 const presentation=await f.request('POST',base+'/workflow/presentation',{...start,requestId:randomUUID(),sectionAgents:true,researchMatrix:true,deepReport:true})
 assert.equal(presentation.statusCode,200,presentation.body)
 await f.app.waitForJobs()
 const finished=await f.state(a),job=finished.jobs.find(v=>v.id===presentation.json().id)
 assert.equal(f.trace.attempts.length,4,'同一冻结输入的已审卡应直接复用')
 assert.ok(f.trace.writing.length>0,JSON.stringify(job))
 const firstWriting=f.trace.writing[0]
 assert.equal(firstWriting.projectId,a.id)
 assert.ok(firstWriting.prompt.includes(afterResearch.name))
 for(const section of research.sections)assert.ok(firstWriting.prompt.includes(section.finding.answer),'整套写作应使用审核通过的本节结论')
 assert.ok(!firstWriting.prompt.includes(separate.name))
 assert.equal(job.status,'completed',job.error)
 const draft=finished.workflow.current,deck=finished.workflow.visuals.current
 assert.equal(draft.projectName,afterResearch.name)
 assert.deepEqual(draft.research.findings.map(v=>v.answer),rows.map(row=>row.answer))
 assert.equal(deck.draftId,draft.id);assert.equal(deck.pages.length,2)
 assert.ok(f.trace.images.length>0)
 const artifact='/artifacts/workflow-visual-'+deck.id+'-html'
 const html=await f.request('GET',base+artifact)
 assert.equal(html.statusCode,200,html.body.slice(0,240))
 assert.match(html.body,/东岸街区的步行联系/)
 assert.equal((await f.request('GET',base+artifact,null,neighbour)).statusCode,404)
 assert.equal((await f.request('GET','/api/projects/'+b.id+artifact)).statusCode,404)
})

test('排版验收失败后从已保存的稿和图继续，原研究版本及模型配额均保持一致',{timeout:45000},async t=>{
 const {verifyPages}=await import('../src/layout-library/validation.mjs')
 let firstPublication=true
 const f=await fixture(t,{verifyLayoutPages:async(pages,options)=>{
  if(firstPublication){
   throw Object.assign(new Error('测试测量器检测到图文超过画幅。'),{
    code:'LAYOUT_PAGE_UNFIT',statusCode:409,pageIssues:[{pageId:pages[0].id,slot:'chart',code:'overflow'}]})
  }
  return verifyPages(pages,options)
 }})
 const a=await f.createProject('隔离联调项目'),base='/api/projects/'+a.id
 const start={baseRevision:0,outlineVersion:1}
 const submitted=await f.request('POST',base+'/workflow/presentation',{...start,requestId:randomUUID(),researchMatrix:true,sectionAgents:true,deepReport:true})
 assert.equal(submitted.statusCode,200,submitted.body);await f.app.waitForJobs()
 const before=await f.state(a),sourceJobId=submitted.json().id
 assert.equal(before.jobs.find(j=>j.id===sourceJobId).status,'failed')
 const checkpoint=before.workflow.layoutCheckpoint;assert.ok(checkpoint?.draftId)
 assert.equal(checkpoint.sourceJobId,sourceJobId)
 assert.equal(before.workflow.current,null)
 const counts=()=>[f.trace.attempts.length,f.trace.writing.length,f.trace.images.length]
 const spent=counts();assert.ok(spent.every(n=>n>0))
 const retry={...start,sourceJobId,requestId:randomUUID()},endpoint=base+'/workflow/presentation/continue-layout'
 assert.equal((await f.request('POST',endpoint,{...retry,sourceJobId:randomUUID()})).statusCode,409)
 assert.equal((await f.request('POST',endpoint,retry,neighbour)).statusCode,404)
 firstPublication=false
 const resumed=await f.request('POST',endpoint,retry);assert.equal(resumed.statusCode,200,resumed.body)
 await f.app.waitForJobs()
 const after=await f.state(a),job=after.jobs.find(j=>j.id===resumed.json().id)
 assert.equal(job.status,'completed',job.error)
 assert.equal(job.result.resumedFromJobId,sourceJobId)
 assert.equal(after.workflow.current.id,checkpoint.draftId)
 assert.equal(after.workflow.visuals.current.draftId,checkpoint.draftId)
 assert.ok(after.workflow.visuals.current.pages.length)
 assert.equal((await f.request('POST',endpoint,retry)).json().id,job.id)
 assert.equal((await f.request('POST',endpoint,{...retry,requestId:randomUUID()})).statusCode,409)
 assert.ok(!after.workflow.layoutCheckpoint)
 assert.deepEqual(counts(),spent)
 assert.equal((await f.db.query('SELECT count(*)::int AS n FROM job_reservations WHERE job_id=$1',[job.id])).rows[0].n,0)
})

test('显式逐节返修只接受本项目有模型完整回执的失败研究源，不能用未知ID另起一轮',async t=>{
 const f=await fixture(t),a=await f.createProject('新项目的返修边界')
 const payload={requestId:randomUUID(),baseRevision:0,outlineVersion:1,recoverSectionRunJobId:randomUUID()}
 const endpoint='/api/projects/'+a.id+'/workflow/section-research'
 assert.equal((await f.request('POST',endpoint,payload,neighbour)).statusCode,404)
 const denied=await f.request('POST',endpoint,payload)
 assert.equal(denied.statusCode,409,denied.body)
 assert.equal((await f.state(a)).jobs.length,0)
 const authorized={...payload,deepReport:true,researchMatrix:true,sectionAgents:true,authorizeReviewRevision:'outline-01-1'}
 const report='/api/projects/'+a.id+'/workflow/presentation'
 assert.equal((await f.request('POST',report,authorized,owner)).statusCode,403)
 assert.equal((await f.request('POST',report,{...authorized,recoverSectionRunJobId:undefined},admin)).statusCode,400)
 assert.equal((await f.request('POST','/api/projects/'+a.id+'/workflow/draft',authorized,admin)).statusCode,400)
 assert.equal((await f.request('POST',report,authorized,admin)).statusCode,404)
 const own=await f.createProject('管理员的本项目',admin)
 assert.equal((await f.request('POST','/api/projects/'+own.id+'/workflow/presentation',{...authorized,requestId:randomUUID()},admin)).statusCode,409)
 assert.equal((await f.state(a)).jobs.length,0)
})

test('普通整套入口只在原任务自己的同文指令待归档时复用冻结总档、原作业与逐节预算', {timeout:45000},async t=>{
 const f=await fixture(t),p=await f.createProject('旧作业冻结范围'),endpoint='/api/projects/'+p.id+'/workflow/presentation'
 const {rows:[project]}=await f.db.query('SELECT id,name,metadata,workspace FROM projects WHERE id=$1',[p.id])
 const inputs=await readInputs(f.db,project)
 const snapshot=nextSnapshot(null,{projectId:p.id,inputHash:inputs.inputHash,sources:inputs.sources})
 await f.db.query('INSERT INTO pd_dossier_versions(project_id,revision,input_hash,snapshot_hash,payload) VALUES($1,1,$2,$3,$4)',[p.id,snapshot.inputHash,snapshot.snapshotHash,snapshot])
 const originalWorker=f.workers.runSectionAgent.bind(f.workers),transcripts=new Map()
 f.workers.runSectionAgent=async(project,options)=>{
  const result=await originalWorker(project,options)
  const data=JSON.parse(options.prompt.split('任务数据：').at(-1))
  if(options.role==='research'&&data.task.id===rows[0].id)result.response='{"finding":{"unrecognized":"需专业修订"}}'
  transcripts.set(options.attemptId,{...result,prompt:options.prompt})
  return result
 }
 const request={baseRevision:0,outlineVersion:1,sectionAgents:true,researchMatrix:true,deepReport:true,text:'按确认的本轮范围形成完整图文。'}
 const submit=(extra={})=>f.request('POST',endpoint,{...request,requestId:randomUUID(),...extra})
 const first=await submit();assert.equal(first.statusCode,200,first.body);await f.app.waitForJobs()
 const old=first.json().id,source=(await f.db.query('SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,old])).rows[0].payload
 const frozen=(await f.db.query('SELECT payload,policy_snapshot FROM jobs WHERE id=$1',[old])).rows[0]
 for(const bad of [{text:request.text+'。'},{outlineVersion:2},{inputFingerprint:'different'},{publicResearch:!frozen.payload.publicResearch},{allowAssumptions:true},
   {generatePresentation:false,sectionResearchOnly:true},{researchPlan:{...frozen.payload.researchPlan,tasks:[]}}]){
  assert.equal(await matchingSectionInstructionRetry(f.db,p.id,{...frozen.payload,...bad},frozen.policy_snapshot),null)
 }
 assert.equal(await matchingSectionInstructionRetry(f.db,p.id,frozen.payload,{...frozen.policy_snapshot,revision:frozen.policy_snapshot.revision+1}),null)
 const {rows:oldSections}=await f.db.query('SELECT task_id,state,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[old])
 assert.deepEqual(oldSections.map(s=>s.state),['blocked','approved'])
 const before=(await f.state(p)).jobs.length
 const reject=async(extra)=>{const denied=await submit(extra);assert.equal(denied.statusCode,409,denied.body);assert.equal((await f.state(p)).jobs.length,before)}
 await reject({text:'按另外的业务要求重新研究。'})
 const interaction=randomUUID()
 await f.db.query("INSERT INTO pd_dossier_interactions(id,project_id,request_id,fingerprint,intent,text,actor_id) VALUES($1,$2,$3,$4,'requirement',$5,$6)",[interaction,p.id,randomUUID(),digest(request.text),request.text,owner.id])
 await reject({})
 await f.db.query('DELETE FROM pd_dossier_interactions WHERE id=$1',[interaction])
 const replays=[]
 f.workers.replaySectionAttempt=async(project,options)=>{
  const result=transcripts.get(options.attemptId);assert.ok(result);replays.push(options.attemptId)
  return {...result,proof:{attemptId:options.attemptId,sessionId:options.sessionId,projectId:project.id,role:options.role,policyRevision:options.policyRevision,
   transcriptHash:'f'.repeat(64),responseHash:digest(result.response),promptHash:digest(result.prompt)}}
 }
 const second=await submit();assert.equal(second.statusCode,200,second.body);await f.app.waitForJobs()
 const job=second.json().id
 const {rows:[record]}=await f.db.query('SELECT j.payload,r.resume_from,d.payload AS dossier FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id JOIN pd_dossier_tasks d ON d.job_id=j.id WHERE j.id=$1',[job])
 assert.equal(record.payload.sectionRecovery.jobId,old)
 assert.equal(record.resume_from,old);assert.equal(record.dossier.sourceJobId,old);assert.equal(record.dossier.sourceTaskId,source.taskId)
 for(const k of ['snapshotHash','inputHash','records','coverage','pendingSources','taskInstructionSourceId'])assert.deepEqual(record.dossier[k],source[k])
 const {rows:currentSections}=await f.db.query('SELECT task_id,state,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[job])
 assert.deepEqual(currentSections[1],oldSections[1])
 assert.equal(replays.length,1)
 assert.deepEqual((await f.db.query('SELECT payload FROM pd_dossier_tasks WHERE job_id=$1',[old])).rows[0].payload,source)
 assert.equal((await f.db.query('SELECT COUNT(*)::int AS n FROM pd_dossier_versions WHERE project_id=$1',[p.id])).rows[0].n,1)
})


test('普通工作台首次收到结构化审核，按原意见返工或暂停并展示完整来源',async t=>{
 const f=await fixture(t),p=await f.createProject('审核回复兼容回归'),baseline=f.workers.runSectionAgent.bind(f.workers)
 const revised={type:'unsupported_claim',severity:'minor',original:'测试原提法',location:'finding.answer',source:'项目原文第1行',problem:'来源须复核',action:'revise'}
 const blocked={type:'blocked',conclusion:'此项需取得原证',problem:'缺原文对应段落',suggestion:'待补件后恢复'}
 let returned=false,received=false
 f.workers.runSectionAgent=async(project,options)=>{
  const result=await baseline(project,options),data=JSON.parse(options.prompt.split('任务数据：').at(-1))
  if(data.task.id===rows[0].id&&options.role==='research'&&data.feedback?.length)received=data.feedback[0].includes(revised.source)&&data.feedback[0].includes(revised.original)
  if(options.role==='review'&&(data.task.id===rows[1].id||data.task.id===rows[0].id&&!returned)){
   const first=data.task.id===rows[0].id
   if(first)returned=true
   return {...result,response:JSON.stringify({taskId:data.task.id,candidateHash:data.candidateHash,decision:first?'revise':'blocked',issues:[first?revised:blocked]})}
  }
  return result
 }
 const accepted=await f.request('POST','/api/projects/'+p.id+'/workflow/section-research',{requestId:randomUUID(),baseRevision:0,outlineVersion:1})
 assert.equal(accepted.statusCode,200,accepted.body);await f.app.waitForJobs()
 const run=(await f.state(p)).workflow.agentRun
 assert.equal(run.sections.find(s=>s.taskId===rows[0].id).status,'approved');assert.equal(received,true)
 const stopped=run.sections.find(s=>s.taskId===rows[1].id)
 assert.equal(stopped.status,'blocked');assert.equal(stopped.modelDecision,'blocked');assert.deepEqual(stopped.issueDetails,[blocked])
 const results=(await f.db.query("SELECT result,receipt FROM pd_section_agent_attempts WHERE job_id=$1 AND role='review'",[accepted.json().id])).rows
 assert.ok(results.some(r=>r.result?.decision==='revise'&&r.result?.issueDetails?.[0]?.source===revised.source))
 assert.ok(results.every(r=>r.receipt.scope==='section-agent'))
})


test('两个项目各享实例上限，调高后各自补位并完成审核',{timeout:20000},async t=>{
 const f=await fixture(t)
 const endpoint='/api/admin/permissions'
 async function capacity(value){
  const current=(await f.request('GET',endpoint,null,admin)).json()
  const result=await f.request('PUT',endpoint,{expectedRevision:current.revision,limits:{...current.limits,maxConcurrentSectionAgents:1,sectionAgentInstanceLimits:{research:value}}},admin)
  assert.equal(result.statusCode,200,result.body)
 }
 const first=await f.createProject('第一个项目',admin),second=await f.createProject('第二个项目')
 await capacity(1)
 const original=f.workers.runSectionAgent
 const started=[],released=Promise.withResolvers()
 f.workers.runSectionAgent=async(project,options)=>{
  started.push(project.id)
  if(options.role==='research')await released.promise
  return original(project,options)
 }
 async function submit(project,user){
  const result=await f.request('POST','/api/projects/'+project.id+'/workflow/section-research',
   {requestId:randomUUID(),baseRevision:0,outlineVersion:1},user)
  assert.equal(result.statusCode,200,result.body)
 }
 async function waitFor(condition){
  for(let tries=0;tries<100;tries++){
   if(await condition())return
   await delay(50)
  }
  assert.fail('没有观察到预期的专业实例调度状态')
 }
 try{
  await submit(first,admin)
  await waitFor(()=>started.length===1)
  await submit(second,owner)
  await waitFor(()=>started.includes(second.id))
  const activeIn=project=>started.filter(id=>id===project.id).length
  assert.equal(activeIn(first),1)
  assert.equal(activeIn(second),1)
  await capacity(2)
  await waitFor(()=>activeIn(first)===2&&activeIn(second)===2)
 }finally{released.resolve()}
 await f.app.waitForJobs()
 const {rows:jobs}=await f.db.query("SELECT status FROM jobs WHERE kind='workflow'")
 assert.deepEqual(jobs.map(j=>j.status),['completed','completed'])
 assert.equal(f.trace.attempts.filter(a=>a.role==='review').length,4)
})


for(const role of ['project','research','design','report','image','layout','review']){
 test(role+' 名额约束实际平台入口，与其他项目各自调度',{timeout:30000},async t=>{
  const f=await fixture(t,{chapter:role==='design'?'08':'02'})
  const a=await f.createProject('等待名额'),b=await f.createProject('正常派发')
  const endpoint='/api/admin/permissions'
  const current=(await f.request('GET',endpoint,null,admin)).json()
  const limits={...current.limits,sectionAgentInstanceLimits:{[role]:1}}
  const edited=await f.request('PUT',endpoint,{expectedRevision:current.revision,limits},admin)
  assert.equal(edited.statusCode,200,edited.body)
  const capacity=createProjectAgentCapacity(f.db,async()=>limits)
  const release=Promise.withResolvers(),ready=Promise.withResolvers()
  const occupied=capacity.run(a.id,role,async()=>{ready.resolve();await release.promise})
  const sectionOnly=['research','design','review'].includes(role)
  const route=role==='project'?'/chat':sectionOnly?'/workflow/section-research':'/workflow/presentation'
  const request=p=>f.request('POST','/api/projects/'+p.id+route,{
   requestId:randomUUID(),baseRevision:0,...(role==='project'?{text:'核对项目中已登记的工作任务'}:
     sectionOnly?{outlineVersion:1}:{outlineVersion:1,sectionAgents:true,researchMatrix:true,deepReport:true})
  })
  async function status(id){
   return (await f.db.query('select status,progress,error from jobs where id=$1',[id])).rows[0]
  }
  async function waitFor(check){
   for(let i=0;i<180;i++){if(await check())return;await delay(50)}
   assert.fail('未观察到 '+role+' 的预期派单状态')
  }
  let jobA,jobB
  try{
   await ready.promise
   const first=await request(a),second=await request(b)
   assert.equal(first.statusCode,200,first.body)
   assert.equal(second.statusCode,200,second.body)
   jobA=first.json().id;jobB=second.json().id
   await waitFor(async()=> (await status(jobA)).progress?.stage==='waiting_for_section_agent')
   await waitFor(async()=> (await status(jobB)).status==='completed')
   assert.equal((await status(jobA)).status,'running')
   if(['project','report'].includes(role))assert.ok(!f.trace.writing.some(call=>call.projectId===a.id))
  }finally{release.resolve();await occupied}
  await f.app.waitForJobs()
  const first=await status(jobA)
  assert.equal(first.status,'completed',first.error)
  if(sectionOnly){
   assert.equal((await f.state(a)).workflow.agentRun.counts.approved,2)
   assert.equal((await f.state(b)).workflow.agentRun.counts.approved,2)
  }else if(role!=='project'){
   assert.ok((await f.state(a)).workflow.visuals.current?.pages?.length)
   assert.ok((await f.state(b)).workflow.visuals.current?.pages?.length)
  }
  assert.equal((await f.db.query('select count(*)::int as n from pd_project_agent_slots')).rows[0].n,0)
 })
}
