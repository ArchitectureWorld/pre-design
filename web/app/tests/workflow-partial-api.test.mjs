import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../src/server.mjs'
import {createWorkflowStore} from '../src/workflow-store.mjs'
import {createOutlineStore} from '../src/outline-store.mjs'
import {confirmedOutlineFixture,draft as outlineDraft} from './fixtures/outline.mjs'
import {createTestDb} from './support/dossier-db.mjs'

const approvedId='outline-03-1',deferredId='outline-03-2'
const assumption='以岸线具备向公众开放的条件为前提。',proposal='拟以慢行联系组织沿河公共服务。',gap='缺少可核对的岸线开放范围。'
const writing=()=>({reportTitle:'沿河公共服务方向',editorial:{subtitle:'慢行联系与服务组织',chapters:[{id:'03',heading:'沿河服务方向',lead:proposal}]},blocks:[
 {id:approvedId,heading:'慢行服务组织',sectionText:'沿河公共服务以步行联系为组织线索，成立条件取决于岸线能否向公众开放。',sectionEvidenceIndexes:[],internalNotes:[],items:[{
  title:'慢行联系组织公共服务',paragraphs:[proposal,assumption],points:[],evidenceIndexes:[],
  pageIntent:{relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'以连续段落说明方向和成立前提。'},
 }]},
 {id:deferredId,publication:'notes-only',items:[],internalNotes:['本节暂缓，具体缺口由平台保留。']},
]})

async function fixture(t){
 const env=await createTestDb();assert.equal(env.engine,'postgresql')
 const db=env.db,root=await mkdtemp(join(tmpdir(),'partial-delivery-')),trace={attempts:[],writing:[],qa:[]}
 const admin={id:'partial-admin',role:'admin',token:'a'.repeat(40)},owner={id:'partial-owner',role:'user',token:'b'.repeat(40)}
 let app,nextWriting=writing
 const workers={
  async call(project){return {project:{projectId:project.id,currentRevision:0},proposals:[],stateObjects:[]}},
  async runSectionAgent(_project,options){
   const {attemptId,policy,prompt,role}=options,line=prompt.trimEnd().split('\n').at(-1)
   assert(line.startsWith('任务数据：'))
   const payload=JSON.parse(line.slice('任务数据：'.length)),task=payload.task
   trace.attempts.push({role,taskId:task.id,gapContinuation:payload.gapContinuation})
   const sessionId='partial-'+role+'-'+attemptId,modelRole=role==='research'?'text':'vision',route=policy.routes[modelRole].primary,time=Date.now()
   const execution={scope:'section-agent',attemptId,role,sessionId,requestedRole:modelRole,requestedPolicyRevision:policy.revision,requestedRoute:route,actualRoute:route,outcome:'completed',turnOutcome:'completed',eventCount:4,
    parent:{status:'recorded',requests:[{sessionId,...route,time,seq:2,evidence:'request/header'}]},calls:[{sessionId,...route,time,seq:3,evidence:'llm/stream'}],turn:{start:{time,seq:1,turn:1,evidence:'turn/start'},end:{time,seq:4,turn:1,evidence:'turn/end'}}}
   const finding=task.id===approvedId?{taskId:task.id,skillIds:[task.skillIds[0]],status:'conditional',answer:proposal,conclusions:[{kind:'proposal',text:proposal,evidenceIndexes:[],assumptions:[assumption]}],gaps:[]}:
    {taskId:task.id,skillIds:[task.skillIds[0]],status:'insufficient',answer:'目前不能确定沿河服务承载规模。',conclusions:[],gaps:[gap]}
   const value=role==='review'?{taskId:task.id,candidateHash:payload.candidateHash,decision:'pass',issues:[]}:{finding,materials:[],policySources:[],externalSources:[]}
   return {response:JSON.stringify(value),execution,eventCount:4,webReads:[]}
  },
  async run(_project,prompt){trace.writing.push(prompt);return {response:JSON.stringify(nextWriting()),eventCount:1,webReads:[]}},
  async listArtifacts(){return []},async close(){},async closeAll(){},
 }
 t.after(async()=>{try{await app?.close()}finally{await env.close();await rm(root,{recursive:true,force:true})}})
 app=await createApp({db,workers,projectsRoot:root,users:[admin,owner],verifyLayoutPages:async(pages,options)=>{
  // Real renderer is used. Browser geometry is covered separately by the Chromium suite.
  trace.qa.push({pages,options});return {testOnly:true}
 }})
 const request=(method,url,payload,user=owner)=>app.inject({method,url,headers:{authorization:'Bearer '+user.token},...(payload?{payload}:{})})
 const policy=(await request('GET','/api/admin/models',null,admin)).json()
 const model=policy.models.find(m=>m.provider==='SenseNova'&&m.model==='sensenova-6.8-flash-lite')
 model.status='verified';model.capabilities.tools=true
 const configured=await request('PUT','/api/admin/models',{expectedRevision:policy.revision,policy},admin)
 assert.equal(configured.statusCode,200,configured.body)
 const created=await request('POST','/api/projects',{name:'沿河阶段成果验收',requestId:randomUUID()})
 assert.equal(created.statusCode,200,created.body)
 const p=created.json(),base='/api/projects/'+p.id
 const upload=await request('POST',base+'/materials',{filename:'沿河任务书.txt',content:Buffer.from('任务书提供项目所在地。').toString('base64'),requestId:randomUUID(),baseRevision:0})
 assert.equal(upload.statusCode,200,upload.body)
 await confirmedOutlineFixture(db,p.id)
 const outline=outlineDraft(upload.json().id);outline.questions=[]
 const chapter=outline.chapters.find(chapter=>chapter.id==='03')
 chapter.tasks=['慢行服务方向','服务承载规模'];chapter.readiness='ready';chapter.cannotDo=[];delete chapter.assessment
 await db.query('UPDATE outline_versions SET draft=$2,flow=$3 WHERE project_id=$1',[p.id,outline,JSON.stringify(['03'])])
 const state=async()=>{const reply=await request('GET',base+'/state');assert.equal(reply.statusCode,200,reply.body);return reply.json()}
 return {app,db,p,base,trace,request,state,setWriting:reply=>{nextWriting=reply}}
}

test('PostgreSQL API delivers approved subset, retains partial status through layout and writing-only revision, and rejects deferred promotion',{
 skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:45000,
},async t=>{
 const f=await fixture(t)
 const start={requestId:randomUUID(),baseRevision:0,outlineVersion:1,sectionAgents:true,researchMatrix:true,deepReport:true}
 const accepted=await f.request('POST',f.base+'/workflow/presentation',start)
 assert.equal(accepted.statusCode,200,accepted.body);await f.app.waitForJobs()
 const state=await f.state(),job=state.jobs.find(job=>job.id===accepted.json().id),saved=state.workflow.current,deck=state.workflow.visuals.current
 assert.equal(job.status,'partial',JSON.stringify(job))
 assert.equal(job.result.researchCompletion,'partial');assert.equal(job.result.approvedTaskCount,1);assert.equal(job.result.deferredTaskCount,1)
 assert.match(job.result.response,/阶段成果/)
 assert.equal(saved.research.researchContinuationVersion,1);assert.equal(saved.research.completion,'partial')
 assert.deepEqual(saved.research.findings.map(finding=>finding.taskId),[approvedId])
 assert.deepEqual(saved.research.deferredTasks.map(task=>[task.taskId,task.reason]),[[deferredId,'missing_input']])
 assert(saved.research.deferredTasks[0].gaps.includes(gap));assert.equal(saved.blocks[1].publication,'notes-only');assert.deepEqual(saved.blocks[1].items,[])
 assert.equal(saved.research.sourceVersions.length,1);assert.match(saved.research.sourceVersions[0].candidateHash,/^[a-f0-9]{64}$/)
 assert.equal(saved.approval,null,'independent research review is not user approval of a presentation')
 assert.equal(deck.draftId,saved.id);assert.equal(deck.pages.length,1);assert.equal(deck.researchScope.completion,'partial')
 assert.equal(f.trace.attempts.filter(a=>a.role==='research'&&a.taskId===deferredId).length,2,'one additional ordinary research slot')
 assert.equal(f.trace.attempts.filter(a=>a.role==='review'&&a.taskId===deferredId).length,1,'supplement still undergoes independent review')
 assert.equal(f.trace.writing.length,1,'a correct partial writing response must not loop on missing chapters')
 assert(f.trace.qa.length>0)
 const html=await f.request('GET',f.base+'/artifacts/workflow-visual-'+deck.id+'-html')
 assert.equal(html.statusCode,200,html.body.slice(0,240));assert.match(html.body,/阶段成果 · 1 项专题成果，1 项待深化/)
 assert.doesNotMatch(html.body,/缺少可核对|candidateHash|missing_input/)

 const oldAttempts=f.trace.attempts.length,oldResearch=structuredClone(saved.research),item={...saved.blocks[0].items[0],title:'慢行网络与沿河服务'}
 f.setWriting(()=>({blocks:[{id:approvedId,items:[item],internalNotes:[]}]}))
 const revision=await f.request('POST',f.base+'/workflow/draft',{requestId:randomUUID(),baseRevision:0,outlineVersion:1,baseDraftId:saved.id,blockId:approvedId,itemId:item.id,text:'调整页标题。'})
 assert.equal(revision.statusCode,200,revision.body);await f.app.waitForJobs()
 const revised=await f.state(),revisionJob=revised.jobs.find(job=>job.id===revision.json().id),next=revised.workflow.current
 assert.equal(revisionJob.status,'partial',JSON.stringify(revisionJob));assert.equal(f.trace.attempts.length,oldAttempts)
 assert.deepEqual(next.research,{...oldResearch,writingOnlyRevision:true})
 assert.deepEqual(next.blocks[1],saved.blocks[1]);assert.equal(next.blocks[0].items[0].title,item.title)

 const store=await createWorkflowStore(f.db),outline=await(await createOutlineStore(f.db)).current(f.p)
 const payload={outlineVersion:1,baseDraftId:next.id,blockId:deferredId,text:'补写规模结论。',...await store.prepare(f.p,outline,{outlineVersion:1,baseDraftId:next.id,blockId:deferredId,text:'补写规模结论。'})}
 const blocked={id:randomUUID(),payload}
 await f.db.query("INSERT INTO jobs(id,project_id,kind,status,payload,request_id,fingerprint) VALUES($1,$2,'workflow','running',$3,$4,'partial-fixture')",[blocked.id,f.p.id,payload,randomUUID()])
 await assert.rejects(store.save(f.p,outline,blocked,JSON.stringify({blocks:[{id:deferredId,items:[{...item,id:deferredId+'-item-1'}],internalNotes:[]}]}),[]),/暂缓研究任务/)
 assert.equal((await store.current(f.p,false)).current.id,next.id)

 // Updating method skills must not invalidate a writing-only edit of frozen reviewed cards.
 const preserved=await store.prepare(f.p,outline,{outlineVersion:1,baseDraftId:next.id,blockId:approvedId,itemId:item.id,text:'保留研究，仅改文字。'})
 preserved.researchPlan={...preserved.researchPlan,skillHash:'historical-method-hash'}
 preserved.inheritedResearch={...preserved.inheritedResearch,plan:preserved.researchPlan}
 const prompt=await store.prompt(f.p,outline,{id:randomUUID(),payload:{outlineVersion:1,blockId:approvedId,itemId:item.id,text:'保留研究，仅改文字。',...preserved}})
 assert.match(prompt,/阶段成果/)

 const resumed=await store.prepare(f.p,outline,{outlineVersion:1,researchMatrix:true,sectionAgents:true,resumeSectionRunJobId:job.id})
 assert.equal(resumed.researchContinuationVersion,1,'explicit resume inherits the original version')
 const {rows:[source]}=await f.db.query('SELECT payload FROM jobs WHERE id=$1',[job.id]),legacyPayload={...source.payload}
 delete legacyPayload.researchContinuationVersion
 const legacyId=randomUUID()
 await f.db.query("INSERT INTO jobs(id,project_id,kind,status,payload,request_id,fingerprint) VALUES($1,$2,'workflow','partial',$3,$4,'legacy-fixture')",[legacyId,f.p.id,legacyPayload,randomUUID()])
 const legacy=await store.prepare(f.p,outline,{outlineVersion:1,researchMatrix:true,sectionAgents:true,resumeSectionRunJobId:legacyId})
 assert.equal(Object.hasOwn(legacy,'researchContinuationVersion'),false,'resuming a historical job must not opt it into new behavior')
 await assert.rejects(store.prepare({...f.p,id:randomUUID()},outline,{outlineVersion:1,researchMatrix:true,sectionAgents:true,resumeSectionRunJobId:legacyId}),/本项目/)
})
