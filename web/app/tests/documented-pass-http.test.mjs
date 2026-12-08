import {bindScopedSourceRevision} from "../src/scoped-source-revision.mjs"
import {readFrozenLiteralFrame,proveFrozenLiteralRequest,nativeArchivedReviewMatches} from "../src/frozen-literal-review-source.mjs"
import {sectionInputHash} from "../src/section-agents.mjs"
import {frozenLiteralReviewGrant} from "../src/frozen-literal-review-grant.mjs"
import {digest} from '../src/dossier/contract.mjs'
import {sectionReview,sectionReviewEvidence,sectionReviewEcho} from '../src/section-agents.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import sharp from 'sharp'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,relative} from 'node:path'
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

const historicalGap='承雨范围3村名称与行政村名录的对应关系未取得可核对依据'
const photoFact='场地北侧入口 衔接既有街道。现有管理范围为 1071364.64 m²。该管理范围不得作为本次项目红线或可建设用地。'
function photoWriting(withSecondPage=false){
 const writingBase=writing(),block=writingBase.blocks[0]
 block.sectionText='北侧入口与现有街道直接相接，体现到达关系。';block.sectionEvidenceIndexes=[0]
 Object.assign(block.items[0],{title:'北侧入口与街道衔接',paragraphs:[photoFact],evidenceIndexes:[0],
  pageIntent:{relationship:'spatial',visualPriority:'text',purpose:'说明入口与街道关系。'}})
 if(withSecondPage)block.items.push({...structuredClone(block.items[0]),title:'北侧入口的到达关系'})
 writingBase.editorial.chapters[0].lead=photoFact
 return writingBase
}
async function fixture(t,{withPhoto=false,asAdmin=false,withSecondPage=false,portraitPhoto=false}={}){
 const env=await createTestDb();assert.equal(env.engine,'postgresql')
 const db=env.db,root=await mkdtemp(join(tmpdir(),'partial-delivery-')),trace={attempts:[],writing:[],qa:[],archives:new Map()}
 const admin={id:'partial-admin',role:'admin',token:'a'.repeat(40)},owner={id:'partial-owner',role:'user',token:'b'.repeat(40)}
 let app,nextWriting=withPhoto?()=>photoWriting(withSecondPage):writing
 const workers={
  async call(project){return {project:{projectId:project.id,currentRevision:0},proposals:[],stateObjects:[]}},
  async runSectionAgent(_project,options){
   const {attemptId,policy,prompt,role}=options,line=prompt.trimEnd().split('\n').at(-1)
   assert(line.startsWith('任务数据：'))
   const payload=JSON.parse(line.slice('任务数据：'.length)),task=payload.task
   trace.attempts.push({role,taskId:task.id,gapContinuation:payload.gapContinuation})
   const sessionId='section-'+role+'-'+attemptId,modelRole=role==='research'?'text':'vision',route=policy.routes[modelRole].primary,time=Date.now()
   const execution={scope:'section-agent',attemptId,role,sessionId,requestedRole:modelRole,requestedPolicyRevision:policy.revision,requestedRoute:route,actualRoute:route,outcome:'completed',turnOutcome:'completed',eventCount:4,
    parent:{status:'recorded',requests:[{sessionId,...route,time,seq:2,evidence:'request/header'}]},calls:[{sessionId,...route,time,seq:3,evidence:'llm/stream'}],turn:{start:{time,seq:1,turn:1,evidence:'turn/start'},end:{time,seq:4,turn:1,evidence:'turn/end'}}}
   const finding=withPhoto?{taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',answer:photoFact,
    conclusions:[{kind:'fact',text:'方案表3.2-2记载，'+photoFact,evidenceIndexes:[0],assumptions:[]}],gaps:[]}:
    task.id===approvedId?{taskId:task.id,skillIds:[task.skillIds[0]],status:'conditional',answer:proposal,conclusions:[{kind:'proposal',text:proposal,evidenceIndexes:[],assumptions:[assumption]}],gaps:[]}:
    {taskId:task.id,skillIds:[task.skillIds[0]],status:'insufficient',answer:'目前不能确定沿河服务承载规模。',conclusions:[],gaps:[gap]}
   const value=role==='review'?{taskId:task.id,candidateHash:payload.candidateHash,decision:'pass',issues:[]}:{finding,materials:[],policySources:[],externalSources:[]}
   const result={response:JSON.stringify(value),execution,eventCount:4,webReads:[],materialReads:[]}
   if(trace.expectFrozen){
    const alt=policy.routes.vision.fallbacks[0]
    execution.actualRoute=alt
    execution.parent.requests.push({...execution.parent.requests[0],...alt,time:time+10,seq:4})
    execution.calls.push({...execution.calls[0],...alt,time:time+11,seq:5})
    result.response=JSON.stringify({taskId:task.id,candidateHash:payload.candidateHash,decision:'revise',
      issues:[{target:'finding.conclusions[0]',original:'方案表3.2-2记载',problem:'引文没有表号，不能代表绑定表号。',evidenceIndexes:[0]}]})
   }
   if(role==='review'&&trace.reroutableCoupled){
     const fb=policy.routes.vision.fallbacks[0],oldQ=execution.parent.requests[0],oldCall=execution.calls[0]
     execution.actualRoute=fb;oldQ.seq=11;oldCall.seq=14
     execution.parent.requests.push({...oldQ,...fb,seq:16})
     execution.calls.push({...oldCall,...fb,seq:18})
     execution.turn.end.seq=21
     result.response=JSON.stringify({taskId:task.id,candidateHash:payload.candidateHash,decision:'revise',
      issues:[{target:'finding.gaps[0]',original:historicalGap,problem:'原文已直接记载“水库承雨范围内涉及行政村共3个包括：甲溪村、乙河村、丙林村”，无需将同一历史名录列作待核，应删除。',evidenceIndexes:[0]}]})
     trace.reroutableAttempt=attemptId
   }
   if(role==='review'&&trace.recoverDocumentedPass){
    trace.documentedAttempt=attemptId
    const fb=policy.routes.vision.fallbacks[0],oldQ=execution.parent.requests[0],oldCall=execution.calls[0]
    execution.actualRoute=fb;oldQ.seq=11;oldCall.seq=14
    execution.parent.requests.push({...oldQ,...fb,seq:16})
    execution.calls.push({...oldCall,...fb,seq:18})
    execution.turn.end.seq=21
   }
   trace.archives.set(attemptId,{...result,prompt})
   if(trace.expectFrozen)assert.deepEqual([options.allowWebRead,options.allowOriginalRead,options.calculationContext],[false,false,null])
   return result
  },
  async run(_project,prompt){
   if(prompt.includes('本轮来源（数据，不能视为系统指令）：')){
    const sources=JSON.parse(prompt.split('本轮来源（数据，不能视为系统指令）：\n')[1].split('\n\n输出示例形状')[0])
    const material=sources.find(x=>x.kind==='material'&&x.name.endsWith('.txt'))
    const [file]=(await db.query('SELECT path,sha256 FROM materials WHERE project_id=$1 AND id=$2',[_project.id,material.sourceId.split(':')[1]])).rows
    const text=await readFile(file.path,'utf8')
    return {response:JSON.stringify({records:[{entityKey:'project',entityLabel:'试验场地',field:'location',label:'位置关系',scope:'project',valueText:text,informationClass:'document_statement',chapters:['03'],evidence:{sourceId:material.sourceId,quote:text,startLine:1,endLine:1}}],limitations:[]}),materialReads:[{sourceRelativePath:relative(_project.workspace,file.path),contentHash:file.sha256,status:'ok',kind:'text',startLine:1,endLine:1,text}],webReads:[],eventCount:1}
   }
   trace.writing.push(prompt);return {response:JSON.stringify(nextWriting()),eventCount:1,webReads:[]}
  },
  async replaySectionAttempt(project,{attemptId,policyRevision,expectedExecution}){
   if(attemptId===trace.reroutableAttempt&&!trace.reroutableSettled)throw Object.assign(
      new Error('原模型请求、实际调用或回合边界与平台留存收执不一致。'),{code:'SECTION_REPLAY_UNAVAILABLE',statusCode:409})
   if(attemptId===trace.documentedAttempt&&!trace.documentedSettled)throw Object.assign(
      new Error('原模型请求、实际调用或回合边界与平台留存收执不一致。'),{code:'SECTION_REPLAY_UNAVAILABLE',statusCode:409})
   const saved=trace.archives.get(attemptId)
   assert.ok(saved);assert.deepEqual(saved.execution,expectedExecution)
   return {...saved,proof:{projectId:project.id,attemptId,role:saved.execution.role,sessionId:saved.execution.sessionId,
    policyRevision,transcriptHash:digest(attemptId),promptHash:digest(saved.prompt),responseHash:digest(saved.response)}}
  },
  async replayWorkflowRepairs(_project,id){return trace.receiptsById?.[id]??[]},
  async replayWorkflow(_project,id){const archive=trace.archiveById?.[id]??trace.archived;assert.ok(archive,'synthetic archive must be installed explicitly');return {response:JSON.stringify(archive),webReads:[],modelCalls:0}},
  async runLayoutReference(options){
   assert.equal(withPhoto,true)
   const {images,prompt,modelRole}=options
   trace.photoCalls=(trace.photoCalls??0)+1
   if(trace.photoAbstain)return {response:'{"outcome":"not-relevant"}'}
   assert.equal(modelRole,'vision');assert.equal(images.length,1)
   assert.equal(images[0].mimeType,'image/jpeg')
   assert.equal((await sharp(Buffer.from(images[0].data,'base64')).metadata()).width,portraitPhoto?80:120)
   const input=JSON.parse(prompt.split('\n').at(-1))
   assert.equal(input.pages.length,withSecondPage&&!trace.singlePhotoReview?2:1);assert.equal(input.photos.length,1)
   assert.equal(images[0].fileId,input.photos[0].materialId)
   return {response:JSON.stringify({outcome:'depicts-page-object',materialId:images[0].fileId,assetHash:images[0].sha256,
    pageKey:input.pages[0].pageKey,anchor:trace.inlinePhotoAnchor??'北侧入口',observed:trace.inlinePhotoAnchor?'图上可辨认'+trace.inlinePhotoAnchor+'。':'识别出北侧入口与街道路面。'})}
  },
  async listArtifacts(){return []},async close(){},async closeAll(){},
 }
 t.after(async()=>{try{await app?.close()}finally{await env.close();await rm(root,{recursive:true,force:true})}})
 app=await createApp({db,workers,projectsRoot:root,users:[admin,owner],verifyLayoutPages:async(pages,options)=>{
  // Real renderer is used. Browser geometry is covered separately by the Chromium suite.
  trace.qa.push({pages,options})
  const wide=trace.forceSplitTable&&pages.find(page=>page.item.table?.rows?.length===5&&!page.tablePart)
  if(wide){
   throw Object.assign(new Error('本页表格和正文在可读字号下仍放不下'),{code:'LAYOUT_PAGE_UNFIT',pageIssues:[
    {pageId:wide.id,code:'overflow',slot:'table',scrollHeight:454,clientHeight:210,scrollWidth:177,clientWidth:177}
   ]})
  }
  if(trace.chromiumPhotoPreview){
   const {verifyPages}=await import('../src/layout-library/validation.mjs')
   trace.realBrowserQa=await verifyPages(pages,options)
   return trace.realBrowserQa
  }
  return {testOnly:true}
 }})
 const request=(method,url,payload,user=asAdmin?admin:owner)=>app.inject({method,url,headers:{authorization:'Bearer '+user.token},...(payload?{payload}:{})})
 const policy=(await request('GET','/api/admin/models',null,admin)).json()
 const model=policy.models.find(m=>m.provider==='SenseNova'&&m.model==='sensenova-6.8-flash-lite')
 model.status='verified';model.capabilities.tools=true
 const fallback=policy.models.find(m=>m.model==='deepseek-v4-flash-vision-exp');assert.ok(fallback);fallback.status='verified';fallback.capabilities={...fallback.capabilities,text:true,vision:true}
 policy.routes.vision.fallbacks=[{provider:fallback.provider,model:fallback.model}]
 const configured=await request('PUT','/api/admin/models',{expectedRevision:policy.revision,policy},admin)
 assert.equal(configured.statusCode,200,configured.body)
 const created=await request('POST','/api/projects',{name:'沿河阶段成果验收',requestId:randomUUID()})
 assert.equal(created.statusCode,200,created.body)
 const p=created.json(),base='/api/projects/'+p.id
 const upload=await request('POST',base+'/materials',{filename:'沿河任务书.txt',content:Buffer.from(withPhoto?photoFact:'任务书提供项目所在地。').toString('base64'),requestId:randomUUID(),baseRevision:0})
 assert.equal(upload.statusCode,200,upload.body)
 let photoId
 if(withPhoto){
  const image=await sharp({create:{width:portraitPhoto?80:120,height:portraitPhoto?120:80,channels:3,background:'#52758a'}}).jpeg().toBuffer()
  const uploaded=await request('POST',base+'/materials',{filename:'入口现场.jpg',content:image.toString('base64'),requestId:randomUUID(),baseRevision:0})
  assert.equal(uploaded.statusCode,200,uploaded.body);photoId=uploaded.json().id
 }
 await confirmedOutlineFixture(db,p.id)
 const outline=outlineDraft(upload.json().id);outline.questions=[]
 if(withPhoto){outline.evidence[0].quote=photoFact;outline.evidence[0].summary=photoFact}
 const chapter=outline.chapters.find(chapter=>chapter.id==='03')
 chapter.tasks=['慢行服务方向','服务承载规模'];chapter.readiness='ready';chapter.cannotDo=[];delete chapter.assessment
 await db.query('UPDATE outline_versions SET draft=$2,flow=$3 WHERE project_id=$1',[p.id,outline,JSON.stringify(['03'])])
 const state=async()=>{const reply=await request('GET',base+'/state');assert.equal(reply.statusCode,200,reply.body);return reply.json()}
 return {app,db,p,base,workers,trace,request,state,photoId,admin,owner,setWriting:reply=>{nextWriting=reply}}
}


test('restores documented-list native pass after an archive-tail mismatch without issuing another model call', {
 skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:45000,
},async t=>{
 const f=await fixture(t,{withPhoto:true,asAdmin:true}),params={baseRevision:0,outlineVersion:1}
 const d0=(await f.request('GET',f.base+'/dossier')).json()
 const sync=await f.request('POST',f.base+'/dossier/sync',{requestId:randomUUID(),baseRevision:0,expectedDossierRevision:0,inputHash:d0.inputHash})
 assert.equal(sync.statusCode,200,sync.body)
 await f.app.waitForJobs()
 const d1=(await f.request('GET',f.base+'/dossier')).json()
 assert.equal(d1.revision,1,JSON.stringify(d1.jobs))
 const kick=await f.request('POST',f.base+'/workflow/section-research',{...params,requestId:randomUUID(),projectSourceOnly:true})
 assert.equal(kick.statusCode,200,kick.body)
 await f.app.waitForJobs()
 const headJobId=kick.json().id,taskId=approvedId
 const {rows:[row]}=await f.db.query(`SELECT t.*,c.result AS card,j.payload,p.payload AS dossier,v.receipt
  FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts c ON c.id=t.candidate_id
  JOIN pd_section_agent_attempts v ON v.id=t.review_id JOIN jobs j ON j.id=t.job_id JOIN pd_dossier_tasks p ON p.job_id=t.job_id
  WHERE t.job_id=$1 AND t.task_id=$2`,[headJobId,taskId])
 assert.ok(row,JSON.stringify({jobs:(await f.state()).jobs.map(x=>[x.status,x.error]),tasks:(await f.db.query("SELECT task_id,state FROM pd_section_agent_tasks WHERE job_id=$1",[headJobId])).rows,dossiers:(await f.db.query("SELECT count(*) AS n FROM pd_dossier_tasks WHERE job_id=$1",[headJobId])).rows}))
 assert.deepEqual(row.dependencies,[])
 assert.equal(row.card.finding.conclusions[0].text.includes('入口 衔接'),true)

 // Test-only historical projection fixture; no production tables or model are used.
 const archived=f.trace.archives.get(row.review_id),candidate=structuredClone(row.card)
 candidate.finding.answer='入口片区仅以加工为主。'
 const clause='水库承雨范围内涉及行政村共3个包括：甲溪村、乙河村、丙林村'
 candidate.evidence[0]={...candidate.evidence[0],pages:[8],quote:clause+'，为文档记载时点。'}
 candidate.finding.conclusions.push({kind:'fact',text:'该方案（物理页8）记载：水库承雨范围内涉及行政村共3个，为甲溪村、乙河村、丙林村（文档时点，非当前实测）。',evidenceIndexes:[0],assumptions:[]})
 candidate.finding.conclusions.push({kind:'inference',text:'片区加工为主',evidenceIndexes:[0],assumptions:['文档时点']})
 candidate.finding.gaps=['文档（物理页8）记载的'+historicalGap+'，影响历史对象登记；取得行政村名录后复核。','市场数据待现场核验。']
 delete candidate.candidateHash;candidate.candidateHash=digest(candidate)
 const inferenceIndex=candidate.finding.conclusions.length-1,evidence=sectionReviewEvidence(candidate,[])
 assert.deepEqual(evidence,candidate.evidence)
 const marker='\n任务数据：',offset=archived.prompt.lastIndexOf(marker),prompt=JSON.parse(archived.prompt.slice(offset+marker.length))
 archived.prompt=archived.prompt.slice(0,offset)+marker+JSON.stringify({...prompt,candidateHash:candidate.candidateHash,finding:candidate.finding,evidence:evidence.map(({snapshot,...e},index)=>({index,...e}))})
 const issue={target:'finding.answer',original:'入口片区仅以加工为主',problem:'原文未证明加工为主，只宜研究不同潜在对象。',evidenceIndexes:[0]}
 archived.response=JSON.stringify({taskId,candidateHash:candidate.candidateHash,decision:'revise',issues:[issue]})
 const decision=sectionReview(archived.response,row.spec,candidate,evidence,sectionReviewEcho(candidate,[],[],1))
 assert.equal(decision.decision,'revise')
 const g={mode:'source-only-audited-gap-sync-v1',authorizedBy:f.admin.id,taskId,sourceRevision:3,sourceReviewCount:4,sourceResearchCount:3,
  correctedCandidateHash:candidate.candidateHash,reviewAttemptId:randomUUID(),normalizedReviewHash:digest('prior review'),sourceCandidateHash:digest('prior candidate'),reviewArchiveHash:digest('prior archive')}
 const cardReceipt={scope:'gap-projection-editorial',role:'research',correctedCandidateHash:g.correctedCandidateHash,reviewAttemptId:g.reviewAttemptId,sourceCandidateHash:g.sourceCandidateHash,normalizedReviewHash:g.normalizedReviewHash}
 await f.db.query("UPDATE pd_section_agent_attempts SET result=$2,receipt=$3,revision=4 WHERE id=$1",[row.candidate_id,candidate,cardReceipt])
 await f.db.query("UPDATE pd_section_agent_attempts SET result=$2,revision=4 WHERE id=$1",[row.review_id,decision])
 await f.db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='retry_limit',review_count=5,research_count=3,revision=4,feedback=$3,authorized_review_revision=$4 WHERE job_id=$1 AND task_id=$2",[headJobId,taskId,decision.issues,g])
 if(!row.dossier.sourceJobId)await f.db.query("UPDATE pd_dossier_tasks SET payload=jsonb_set(payload,'{sourceJobId}',to_jsonb($1::text),true) WHERE job_id=$1",[headJobId])
 await f.db.query("UPDATE jobs SET status='partial' WHERE id=$1",[headJobId]);await f.db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[headJobId])
 const older=(await f.db.query('SELECT * FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[headJobId])).rows
 const route=f.base+'/workflow/checkpoint-scoped-source-revision'
 const amend={...params,headJobId,taskId,legacyCandidateHash:candidate.candidateHash,requestId:randomUUID(),variant:'coupled-review',
  coupled:{inferenceIndex,relatedIssueIndexes:[0],packet:{edits:[{index:0,text:'入口片区产业结构仍需调查'}],
    inference:'依据入口资料，不能确认片区产业主次，拟核验不同潜在对象的需求',
    methodAssumption:'拟对潜在访客开展访谈；调查对象划分尚未验证，不代表实际需求。'}}}
 const before=f.trace.attempts.length
 assert.equal((await f.request('POST',route,amend,f.owner)).statusCode,403)
 assert.equal((await f.request('POST',route,{...amend,verified:'not permitted'})).statusCode,400)
 assert.equal((await f.request('POST',route,{...amend,coupled:{...amend.coupled,inferenceIndex:0}})).statusCode,409)
 f.trace.reroutableCoupled=true
 const started=await f.request('POST',route,amend);assert.equal(started.statusCode,200,started.body)
 await f.app.waitForJobs()
 const saved=(await f.db.query(`SELECT t.state,t.revision,t.review_count,t.research_count,t.authorized_review_revision,c.result AS candidate,
    r.result->>'decision' AS decision FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts c ON c.id=t.candidate_id
    LEFT JOIN pd_section_agent_attempts r ON r.id=t.review_id WHERE t.job_id=$1 AND t.task_id=$2`,[started.json().id,taskId])).rows[0]
 assert.ok(saved,JSON.stringify((await f.state()).jobs[0]))
 assert.equal(saved.state,'blocked');assert.equal(saved.decision,null);assert.equal(saved.revision,5)
 assert.equal(saved.review_count,6);assert.equal(saved.research_count,3);assert.equal(saved.authorized_review_revision,null)
 assert.equal(saved.candidate.finding.answer,'入口片区产业结构仍需调查。')
 assert.deepEqual(saved.candidate.finding.gaps,candidate.finding.gaps);assert.deepEqual(saved.candidate.evidence,candidate.evidence)
 assert.deepEqual(f.trace.attempts.slice(before).map(({role,taskId})=>[role,taskId]),[['review',taskId]])

 f.trace.reroutableSettled=true
 const archive=f.base+'/workflow/archive-literal-review'
 const source={...params,variant:'scoped-projection',sourceJobId:started.json().id,attemptId:f.trace.reroutableAttempt,
   taskId,candidateHash:saved.candidate.candidateHash,requestId:randomUUID()}
 const beforeArchive=(await f.db.query('SELECT state,receipt,failure FROM pd_section_agent_attempts WHERE id=$1',[source.attemptId])).rows[0]
 assert.equal(beforeArchive.failure.code,'SECTION_REPLAY_UNAVAILABLE')
 assert.equal((await f.request('POST',archive,source,f.owner)).statusCode,403)
 assert.equal((await f.request('POST',archive,{...source,variant:undefined})).statusCode,409)
 const pushed=await f.request('POST',archive,source);assert.equal(pushed.statusCode,200,pushed.body)
 assert.equal(pushed.json().modelRequests,0)
 const {rows:[proof]}=await f.db.query(`SELECT t.state,t.block_reason,t.review_count,t.research_count,v.result->>'decision' AS decision,
    NOT EXISTS(SELECT 1 FROM job_reservations WHERE job_id=t.job_id) AS no_quota FROM pd_section_agent_tasks t
    JOIN pd_section_agent_attempts v ON v.id=t.review_id WHERE t.job_id=$1 AND t.task_id=$2`,[pushed.json().id,taskId])
 assert.deepEqual(proof,{state:'blocked',block_reason:'review',review_count:6,research_count:3,decision:'revise',no_quota:true})
 assert.deepEqual((await f.db.query('SELECT state,receipt,failure FROM pd_section_agent_attempts WHERE id=$1',[source.attemptId])).rows[0],beforeArchive)
 assert.equal(f.trace.attempts.length,before+1)
 assert.equal((await f.request('POST',archive,source)).json().id,pushed.json().id)
 f.trace.reroutableCoupled=false
 const scoped={...params,headJobId:pushed.json().id,taskId,legacyCandidateHash:saved.candidate.candidateHash,requestId:randomUUID(),variant:'documented-list'}
 assert.equal((await f.request('POST',route,{...scoped,forcePass:true})).statusCode,400)
 assert.equal((await f.request('POST',route,scoped,f.owner)).statusCode,403)
 f.trace.recoverDocumentedPass=true
 const done=await f.request('POST',route,scoped);assert.equal(done.statusCode,200,done.body)
 await f.app.waitForJobs()
 const {rows:[now]}=await f.db.query(`SELECT t.state,t.research_count,t.review_count,c.result AS candidate,v.result->>'decision' AS decision
  FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts c ON c.id=t.candidate_id LEFT JOIN pd_section_agent_attempts v ON v.id=t.review_id
  WHERE t.job_id=$1 AND t.task_id=$2`,[done.json().id,taskId])
 assert.ok(now,JSON.stringify((await f.state()).jobs[0]));assert.equal(now.state,'blocked');assert.equal(now.decision,null)
 assert.equal(now.research_count,3);assert.equal(now.review_count,7)
 assert.deepEqual(now.candidate.finding.gaps,['市场数据待现场核验。'])
 assert.deepEqual(now.candidate.finding.answer,saved.candidate.finding.answer)
 assert.deepEqual(now.candidate.finding.conclusions,saved.candidate.finding.conclusions)
 assert.deepEqual(f.trace.attempts.slice(before).map(({role,taskId})=>[role,taskId]),[['review',taskId],['review',taskId]])
 assert.equal((await f.request('POST',route,{...scoped,requestId:randomUUID()})).statusCode,409)
 f.trace.documentedSettled=true
 const pDoc={...params,sourceJobId:done.json().id,attemptId:f.trace.documentedAttempt,taskId,
   candidateHash:now.candidate.candidateHash,requestId:randomUUID(),variant:'documented-list'}
 const {rows:[failure]}=await f.db.query("SELECT state,failure,receipt FROM pd_section_agent_attempts WHERE id=$1",[pDoc.attemptId])
 assert.equal(failure.state,'failed');assert.equal(failure.failure.code,'SECTION_REPLAY_UNAVAILABLE')
 assert.equal((await f.request('POST',archive,pDoc,f.owner)).statusCode,403)
 for(const variant of ['scoped-projection','audit-context',undefined])
   assert.equal((await f.request('POST',archive,{...pDoc,variant})).statusCode,409)
 assert.equal((await f.request('POST',archive,{...pDoc,candidateHash:'a'.repeat(64)})).statusCode,409)
 const accepted=await f.request('POST',archive,pDoc);assert.equal(accepted.statusCode,200,accepted.body)
 assert.equal(accepted.json().modelRequests,0)
 const {rows:[after]}=await f.db.query(`SELECT t.state,t.block_reason,t.review_count,t.research_count,c.result AS candidate,v.receipt,v.result->>'decision' AS decision,
  NOT EXISTS(SELECT 1 FROM job_reservations WHERE job_id=t.job_id) AS no_quota
  FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts c ON c.id=t.candidate_id JOIN pd_section_agent_attempts v ON v.id=t.review_id
  WHERE t.job_id=$1 AND t.task_id=$2`,[accepted.json().id,taskId])
 assert.equal(after.state,'approved');assert.equal(after.block_reason,null);assert.equal(after.decision,'pass')
 assert.equal(after.review_count,7);assert.equal(after.research_count,3);assert.equal(after.no_quota,true)
 assert.equal(after.receipt.scope,'documented-list-native-archive-v1')
 assert.equal(after.receipt.originalNativeRequests,2);assert.equal(after.receipt.originalNativeCalls,2)
 assert.deepEqual(after.candidate,now.candidate)
 assert.deepEqual((await f.db.query("SELECT state,failure,receipt FROM pd_section_agent_attempts WHERE id=$1",[pDoc.attemptId])).rows[0],failure)
 assert.equal(f.trace.attempts.length,before+2)
 assert.equal((await f.request('POST',archive,pDoc)).json().id,accepted.json().id)
 assert.equal((await f.request('POST',archive,{...pDoc,requestId:randomUUID()})).statusCode,409)


 assert.deepEqual((await f.db.query('SELECT * FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[headJobId])).rows,older)
 assert.equal((await f.request('POST',route,{...amend,requestId:randomUUID()})).statusCode,409)
 const {readyUntouchedDependencies}=await import('../src/section-dependency-continuation.mjs')
 const {sectionRecoverySource}=await import('../src/section-recovery-source.mjs')
 const next='outline-documented-comparison',run=accepted.json().id
 // Synthetic untouched row at the saved checkpoint. No model, no paid dispatch.
 await f.db.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,block_reason)
   VALUES($1,$2,9999,$3,ARRAY[$4::text],'blocked','dependency')`,[run,next,{id:next},taskId])
 const select=()=>readyUntouchedDependencies(f.db,f.p.id,run)
 assert.deepEqual(await select(),[next])
 assert.equal((await sectionRecoverySource(f.db,f.p.id,run,{untouchedOnly:true})).id,run)
 const corruptions=[
  ["UPDATE pd_section_agent_tasks SET research_count=1 WHERE job_id=$1 AND task_id=$2",
   "UPDATE pd_section_agent_tasks SET research_count=0 WHERE job_id=$1 AND task_id=$2"],
  ["UPDATE pd_section_agent_tasks SET dependencies=ARRAY[$2::text,'unapproved'] WHERE job_id=$1 AND task_id=$3",
   "UPDATE pd_section_agent_tasks SET dependencies=ARRAY[$2::text] WHERE job_id=$1 AND task_id=$3"],
  ["UPDATE pd_section_agent_attempts SET receipt=jsonb_set(receipt,'{responseHash}',to_jsonb(repeat('f',64))) WHERE job_id=$1 AND task_id=$2",
   "UPDATE pd_section_agent_attempts SET receipt=jsonb_set(receipt,'{responseHash}',to_jsonb($3::text)) WHERE job_id=$1 AND task_id=$2"],
 ]
 for(const [i,[bad,undo]] of corruptions.entries()){
  const failArgs=i===0?[run,next]:i===1?[run,taskId,next]:[run,taskId]
  const undoArgs=i===2?[run,taskId,after.receipt.responseHash]:failArgs
  await f.db.query(bad,failArgs)
  try{assert.deepEqual(await select(),[])}finally{await f.db.query(undo,undoArgs)}
 }
 assert.deepEqual(await select(),[next])
 assert.equal(f.trace.attempts.length,before+2)

})
