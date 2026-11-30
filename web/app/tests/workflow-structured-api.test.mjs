import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../src/server.mjs'
import {confirmedOutlineFixture,draft} from './fixtures/outline.mjs'
const connection={host:'/tmp/pre-design-pg-1000',port:55439,database:'pre_design_web',user:'zetta'}
const item=(id,title)=>({id,title,paragraphs:['水库位于新洲区。'],points:['项目名称：少潭河水库','项目区位：湖北省武汉市新洲区'],presentation:{layout:'focus',note:'先呈现项目名称，再列地区。'},evidenceIndexes:[0]})
const content=()=>({reportTitle:'少潭河水库初步研判',blocks:[
 ['outline-01-1','项目情况',['项目概况','新洲区水库位置']],['outline-01-2','项目区位',['行政区位']],
 ['outline-03-1','管理沿革',['历史管理主题']],['outline-03-2','服务方向',['服务对象']]
].map(([id,heading,titles])=>({id,heading,sectionText:`少潭河水库的${heading}涉及湖北省武汉市新洲区。`,sectionEvidenceIndexes:[0],items:titles.map((t,i)=>item(id+'-item-'+(i+1),t)),internalNotes:['本次研究范围待明确。']}))})
async function fixture(t,{withImages=false,acquireWebFigure}={}){
 const pool=new pg.Pool(connection),schema='structured_'+randomUUID().replaceAll('-','');await pool.query(`CREATE SCHEMA ${schema}`)
 const db=new pg.Pool({...connection,options:`-c search_path=${schema}`}),root=await mkdtemp(join(tmpdir(),'structured-')),contexts=new Map()
 const workers={async call(p,body){if(body.operation==='create')contexts.set(p.id,{project:{projectId:p.id,currentRevision:0},proposals:[],stateObjects:[]});return structuredClone(contexts.get(p.id))},async run(p){const job=(await db.query('SELECT payload FROM jobs WHERE id=$1',[p.task_id])).rows[0];return {response:JSON.stringify(job.payload.itemId?{blocks:[{id:job.payload.blockId,items:[{...item(job.payload.itemId,'修订项目概况'),points:['项目名称：少潭河水库','片区策划'] }],internalNotes:['本次研究范围待明确。']}]}:content())}},async listArtifacts(){return[]},async close(){},async closeAll(){}}
 if(withImages){
  const sharp=(await import('sharp')).default
  const png=await sharp({create:{width:96,height:64,channels:3,background:'#6b8c72'}}).png().toBuffer()
  workers.workflowImageClient=async()=>({
   probe:async()=>({ready:true}),uploadImage:async({data})=>{assert(data.length);return {referenceImage:'fixture-reference.webp'}},submit:async()=>({promptId:'fixture-illustration-id'}),
   wait:async()=>({images:[{data:png,format:'png'}]}),
  })
 }
 const app=await createApp({db,workers,projectsRoot:root,acquireWebFigure,users:[{id:'admin',role:'admin',token:'a'.repeat(40)},{id:'other',token:'b'.repeat(40)}]})
 t.after(async()=>{await app.close();await db.end();await pool.query(`DROP SCHEMA ${schema} CASCADE`);await pool.end();await rm(root,{recursive:true,force:true})})
 const request=(method,url,payload,user='a')=>app.inject({method,url,headers:{authorization:'Bearer '+user.repeat(40)},...(payload===undefined?{}:{payload})})
 const policy=(await request('GET','/api/admin/models')).json(),model=policy.models.find(m=>m.provider==='SenseNova'&&m.model==='sensenova-6.8-flash-lite');model.status='verified';model.capabilities.tools=true
 await request('PUT','/api/admin/models',{expectedRevision:policy.revision,policy})
 const project=(await request('POST','/api/projects',{requestId:'create',name:'结构化条页验收'})).json(),base=`/api/projects/${project.id}`
 const post=(path,payload={})=>request('POST',base+path,{requestId:randomUUID(),baseRevision:0,...payload}),state=async()=>(await request('GET',base+'/state')).json()
 const material=(await post('/materials',{filename:'任务书.txt',content:Buffer.from('任务书提供项目所在地。').toString('base64')})).json()
 await confirmedOutlineFixture(db,project.id);const outline=draft(material.id);outline.questions=[]
 await db.query('UPDATE outline_versions SET draft=$2,flow=$3 WHERE project_id=$1',[project.id,outline,JSON.stringify(['01','03'])])
 const generated=await post('/workflow/draft',{outlineVersion:1});assert.equal(generated.statusCode,200,generated.body);await app.waitForJobs()
 const first=(await state()).workflow.current;assert.ok(first,'real queue must persist a structured draft');assert.equal(first.formatVersion,2)
 return {app,db,workers,request,project,base,post,state,first}
}
test('整稿确认是首次可视化门槛，首次必须覆盖全部条目，一条一页且统一主题',async t=>{
 const f=await fixture(t),draftId=f.first.id
 assert.equal((await f.post('/workflow/visuals',{draftId})).statusCode,409)
 assert.equal((await f.post('/workflow/visuals',{draftId,pageIds:['visual-page-outline-01-1-item-1']})).statusCode,400)
 assert.equal((await f.request('POST',f.base+'/workflow/approve',{requestId:'foreign',baseRevision:0,draftId},'b')).statusCode,404)
 for(const block of f.first.blocks)for(const item of block.items)assert.equal((await f.post('/workflow/review',{draftId,blockId:block.id,itemId:item.id})).statusCode,200)
 const reviewed=(await f.state()).workflow.current;assert.deepEqual(reviewed.reviewedBlockIds,['outline-01-1','outline-01-2','outline-03-1','outline-03-2']);assert.equal(reviewed.approval,null)
 assert.equal((await f.post('/workflow/visuals',{draftId})).statusCode,409,'individual reviews do not silently approve the whole script')
 const draftFile=await f.request('GET',`${f.base}/artifacts/workflow-${draftId}-md`);assert.match(draftFile.body,/已审阅阶段稿/);assert.doesNotMatch(draftFile.body,/本节待审阅/)
 const draftFiles=(await f.request('GET',`${f.base}/artifacts`)).json().filter(file=>file.kind==='workflow-draft');assert.ok(draftFiles.every(file=>file.status==='reviewed'))
 const approval={requestId:'approve-all',draftId},approved=await f.post('/workflow/approve',approval);assert.equal(approved.statusCode,200,approved.body)
 assert.deepEqual((await f.post('/workflow/approve',approval)).json(),approved.json())
 const body={requestId:'visual-all',draftId},created=await f.post('/workflow/visuals',body);assert.equal(created.statusCode,200,created.body)
 const visual=(await f.state()).workflow.visuals.current;assert.equal(visual.pages.length,5);assert.equal(visual.draftId,draftId);assert.equal(visual.theme.id,'pre-design-report-v1');assert.equal(visual.stale,false)
 assert.deepEqual(visual.pages.map(page=>page.layout),f.first.blocks.flatMap(b=>b.items.map(item=>item.presentation.layout)));assert.deepEqual(visual.pages.map(page=>page.itemId),['outline-01-1-item-1','outline-01-1-item-2','outline-01-2-item-1','outline-03-1-item-1','outline-03-2-item-1'])
 assert.deepEqual((await f.post('/workflow/visuals',body)).json(),created.json())
 const file=await f.request('GET',`${f.base}/artifacts/workflow-visual-${visual.id}-html`);assert.equal(file.statusCode,200,file.body);assert.match(file.body,/项目概况/);assert.match(file.body,/新洲区水库位置/);assert.doesNotMatch(file.body,/本次研究范围待明确/)
 assert.equal((await f.request('GET',`${f.base}/artifacts/workflow-visual-${visual.id}-html`,undefined,'b')).statusCode,404)
 const state=await f.state();assert.equal(state.revision,0);assert.deepEqual(state.core.proposals,[])
})
test('单条修订保留同节其他条，整稿确认失效，旧视觉保持可下载且不能更新',async t=>{
 const f=await fixture(t),draftId=f.first.id;await f.post('/workflow/approve',{draftId});await f.post('/workflow/visuals',{draftId})
 const visual=(await f.state()).workflow.visuals.current,blockId='outline-01-1',itemId='outline-01-1-item-1'
 const invalid=await f.post('/workflow/draft',{outlineVersion:1,baseDraftId:draftId,blockId,itemId:'outline-03-1-item-1',text:'修改'});assert.equal(invalid.statusCode,409,invalid.body)
 const accepted=await f.post('/workflow/draft',{outlineVersion:1,baseDraftId:draftId,blockId,itemId,text:'精简本条'});assert.equal(accepted.statusCode,200,accepted.body);await f.app.waitForJobs()
 const state=await f.state(),current=state.workflow.current;assert.equal(current.version,2);assert.equal(current.approval,null)
 assert.deepEqual(current.blocks[0].items[1],f.first.blocks[0].items[1]);assert.deepEqual(current.blocks[1],f.first.blocks[1]);assert.match(current.blocks[0].items[0].title,/修订/)
 assert.equal(state.workflow.visuals.current.stale,true);assert.equal((await f.post('/workflow/visuals',{draftId,baseVisualId:visual.id,pageIds:[visual.pages[0].id],layout:'focus'})).statusCode,409)
 assert.equal((await f.post('/workflow/approve',{draftId})).statusCode,409);assert.equal((await f.post('/workflow/review',{draftId:current.id,blockId,itemId})).statusCode,200)
 assert.deepEqual((await f.state()).workflow.current.reviewedItemIds,[itemId]);assert.equal((await f.request('GET',`${f.base}/artifacts/workflow-visual-${visual.id}-html`)).statusCode,200)
})
test('同一源稿的单页与多页版式更新保留其他页和主题，拒绝跨页及旧版覆盖',async t=>{
 const f=await fixture(t),draftId=f.first.id;await f.post('/workflow/approve',{draftId});await f.post('/workflow/visuals',{draftId})
 const first=(await f.state()).workflow.visuals.current
 const edited=await f.post('/workflow/visuals',{draftId,baseVisualId:first.id,pageIds:[first.pages[0].id],layout:'focus'});assert.equal(edited.statusCode,200,edited.body)
 const second=(await f.state()).workflow.visuals.current;assert.equal(second.version,2);assert.equal(second.pages[0].layout,'focus');assert.deepEqual(second.pages.slice(1),first.pages.slice(1));assert.deepEqual(second.theme,first.theme)
 assert.equal((await f.post('/workflow/visuals',{draftId,baseVisualId:first.id,pageIds:[first.pages[0].id],layout:'columns'})).statusCode,409)
 assert.equal((await f.post('/workflow/visuals',{draftId,baseVisualId:second.id,pageIds:['unknown'],layout:'columns'})).statusCode,404)
 const update=await f.post('/workflow/visuals',{draftId,baseVisualId:second.id,pageIds:second.pages.slice(1).map(page=>page.id),layout:'columns'});assert.equal(update.statusCode,200,update.body)
 const third=(await f.state()).workflow.visuals.current;assert.equal(third.version,3);assert.deepEqual(third.pages[0],second.pages[0]);assert.ok(third.pages.slice(1).every(page=>page.layout==='columns'))
 assert.equal((await f.post('/workflow/visuals',{draftId,baseVisualId:third.id,pageIds:[third.pages[0].id,third.pages[0].id],layout:'focus'})).statusCode,400)
})

test('API 只对缺数据的节接受明确的情景假设授权，导出标明假设',async t=>{
 const setup=await fixture(t),blockId='outline-03-2'
 const revision={outlineVersion:1,blockId,text:'审核数据需求'}
 const invalid=await setup.post('/workflow/draft',{...revision,baseDraftId:setup.first.id,allowAssumptions:true})
 assert.equal(invalid.statusCode,400,invalid.body)
 setup.workers.run=async()=>({response:JSON.stringify({blocks:[{
  id:blockId,heading:'高峰服务规模',publication:'notes-only',items:[],
  internalNotes:['缺少入口高峰计数。'],missingData:['入口高峰十分钟计数'],
 }]})})
 const missing=await setup.post('/workflow/draft',{...revision,baseDraftId:setup.first.id})
 assert.equal(missing.statusCode,200,missing.body)
 await setup.app.waitForJobs()
 const current=(await setup.state()).workflow.current
 assert.equal(current.blocks.find(b=>b.id===blockId).publication,'notes-only')
 setup.workers.run=async()=>({response:JSON.stringify({blocks:[{
  id:blockId,heading:'高峰服务规模',sectionText:'高峰时段采用每十分钟120人的接待情景。',sectionEvidenceIndexes:[],
  items:[{title:'高峰十分钟场景',paragraphs:['接待区以十分钟筛查人流容量。'],points:['情景流入量为120人。'],evidenceIndexes:[],presentation:{layout:'focus',note:'保留情景标识。'}}],
  internalNotes:['假设用于演示，仅有模型估值。'],
 }]})})
 const allowed=await setup.post('/workflow/draft',{...revision,baseDraftId:current.id,text:'允许用情景假设继续',allowAssumptions:true})
 assert.equal(allowed.statusCode,200,allowed.body)
 await setup.app.waitForJobs()
 const revised=(await setup.state()).workflow.current
 assert.equal(revised.version,current.version+1)
 assert.equal(revised.blocks.find(b=>b.id===blockId).illustrative,true)
 const {clientReportHtml}=await import('../src/client-report.mjs')
 assert.match(clientReportHtml(revised),/情景假设｜高峰服务规模/)
 assert.doesNotMatch(clientReportHtml(revised),/入口高峰十分钟计数|仅有模型估值/)
})

test('项目可移出总览并恢复，归档保留原件和成果',async t=>{
 const f=await fixture(t)
 assert.equal((await f.request('POST',f.base+'/archive',{archived:true},'b')).statusCode,404)
 assert.equal((await f.request('POST',f.base+'/archive',{archived:true})).statusCode,200)
 assert.equal((await f.request('GET',f.base+'/state')).statusCode,404)
 assert(!(await f.request('GET','/api/projects')).json().some(project=>project.id===f.project.id))
 assert.equal((await f.request('POST',f.base+'/archive',{archived:false})).statusCode,200)
 const restored=await f.state()
 assert.equal(restored.materials.length,1)
 assert.equal(restored.workflow.current.id,f.first.id)
})

test('已确认的文字页可补充模型插图，原脚本与页面关系保持不变',async t=>{
 const f=await fixture(t,{withImages:true}),draftId=f.first.id
 assert.equal((await f.post('/workflow/approve',{draftId})).statusCode,200)
 const ledger=(await f.state()).workflow.current.blocks
 const pageId='visual-page-'+ledger[0].items[0].id
 const illustrationPlans={[pageId]:{kind:'example',caption:'城市片区界面',prompt:'展示与该页结论对应的概念插画。'}}
 const r=await f.post('/workflow/visuals',{draftId,illustrationPlans})
 assert.equal(r.statusCode,200,r.body)
 const s=await f.state(),visual=s.workflow.visuals.current
 assert.deepEqual(s.workflow.current.blocks,ledger)
 const media=visual.pages.find(page=>page.id===pageId)
 assert.equal(media.nativeAssets.generated.illustration.promptId,'fixture-illustration-id')
 assert.equal(media.item.title,ledger[0].items[0].title)
 assert(visual.pages.filter(page=>page.illustrationPlan).length===1)
 const out=await f.request('GET',`${f.base}/artifacts/workflow-visual-${visual.id}-html`)
 assert.equal(out.statusCode,200)
 assert.match(out.body,/data:image\/webp;base64/)
})

function illustratedPresentation(){
 const payload=content()
 for(const block of payload.blocks)for(const item of block.items){
  item.presentation={...item.presentation,layout:'image-left',visualAnchor:'水库',icon:'site'}
  item.illustrations=[{id:'reservoir',kind:'example',caption:'水库与周边环境',textAnchor:'水库',prompt:'用示意画面展示水库和既有周边空间关系。'}]
 }
 return payload
}

test('一次生成同时提交脚本和图文，业务确认记录仍为空',async t=>{
 const f=await fixture(t,{withImages:true})
 f.workers.run=async()=>{
  const payload=illustratedPresentation()
  return {response:JSON.stringify(payload),eventCount:1}
 }
 const launched=await f.post('/workflow/presentation',{outlineVersion:1})
 assert.equal(launched.statusCode,200,launched.body)
 await f.app.waitForJobs()
 const s=await f.state(),job=s.jobs.find(x=>x.id===launched.json().id)
 assert.equal(job.status,'completed',job.error)
 assert.equal(s.workflow.current.approval,null)
 const result=s.workflow.visuals.current
 assert.equal(result.draftId,s.workflow.current.id)
 assert.equal(result.stale,false)
 assert.equal(result.pages.length,5)
 const html=await f.request('GET',f.base+'/artifacts/workflow-visual-'+result.id+'-html')
 assert.equal(html.statusCode,200)
 assert.match(html.body,/ln-presentation-icon/)
 assert.match(html.body,/data:image\/webp;base64/)
 const pdf=await f.request('GET',f.base+'/artifacts/workflow-'+result.draftId+'-pdf')
 assert.equal(pdf.statusCode,200)
 assert.equal(pdf.rawPayload.subarray(0,5).toString(),'%PDF-')
 assert.equal((await f.request('GET','/api/projects')).statusCode,200)
})

test('统一生成配图失败时，保留上一套可审阅的完整版本',async t=>{
 const f=await fixture(t,{withImages:true})
 await f.post('/workflow/approve',{draftId:f.first.id})
 const published=(await f.post('/workflow/visuals',{draftId:f.first.id})).json()
 f.workers.workflowImageClient=async()=>({probe:async()=>({ready:false})})
 f.workers.run=async()=>{
  const payload=illustratedPresentation()
  return {response:JSON.stringify(payload),eventCount:1}
 }
 const started=await f.post('/workflow/presentation',{outlineVersion:1})
 assert.equal(started.statusCode,200,started.body)
 await f.app.waitForJobs()
 const s=await f.state()
 assert.equal(s.jobs.find(j=>j.id===started.json().id).status,'failed')
 assert.equal(s.workflow.current.id,f.first.id)
 assert.equal(s.workflow.visuals.current.id,published.id)
 assert.equal(s.workflow.visuals.current.stale,false)
 assert.deepEqual(s.workflow.history.map(d=>d.id),[f.first.id])
})

test('整套生成的单节图文问题只触发局部返修并保留其它节',async t=>{
 const f=await fixture(t,{withImages:true})
 const bad=illustratedPresentation()
 const block=bad.blocks.at(-1),item=block.items[0]
 item.presentation.visualAnchor='没有写入本页的对象'
 let calls=0
 f.workers.run=async()=>{
  calls++
  if(calls<3)return {response:JSON.stringify(bad),eventCount:1}
  const fix=structuredClone(block)
  fix.items[0].presentation.visualAnchor='水库'
  return {response:JSON.stringify({blocks:[fix]}),eventCount:1}
 }
 const started=await f.post('/workflow/presentation',{outlineVersion:1})
 assert.equal(started.statusCode,200,started.body)
 await f.app.waitForJobs()
 const s=await f.state()
 assert.equal(s.jobs.find(j=>j.id===started.json().id).status,'completed')
 assert.equal(calls,3)
 assert.equal(s.workflow.visuals.current.pages.at(-1).item.presentation.visualAnchor,'水库')
 assert.equal(s.workflow.visuals.current.pages[0].item.title,bad.blocks[0].items[0].title)
})

test('图文交付退回时任务记录说明配图原因和位置',async t=>{
 const f=await fixture(t,{withImages:true})
 const bad=illustratedPresentation()
 bad.blocks.at(-1).items[0].presentation.visualAnchor='没有写入本页的对象'
 let calls=0
 f.workers.run=async()=>({response:JSON.stringify(++calls<3?bad:{blocks:[bad.blocks.at(-1)]}),eventCount:1})
 const started=await f.post('/workflow/presentation',{outlineVersion:1})
 assert.equal(started.statusCode,200,started.body)
 await f.app.waitForJobs()
 const s=await f.state(),job=s.jobs.find(j=>j.id===started.json().id)
 assert.equal(job.status,'failed')
 assert.match(job.error,/章节目录 03 的第2节第1页配图/)
 assert.match(job.error,/对应本页已经写明的具体主题/)
 assert.equal(s.workflow.current.id,f.first.id)
 assert.equal(s.workflow.visuals.current,null)
})

test('已确认部分章节时，提交图片批注进入当前成果修订并保留其它页',async t=>{
 const f=await fixture(t,{withImages:true})
 const payload=illustratedPresentation()
 payload.blocks[0].items[0].illustrations.push({id:'view',kind:'example',caption:'新洲区地貌',textAnchor:'新洲区',prompt:'新洲区远处山坡与水面的关系。'})
 f.workers.run=async()=>({response:JSON.stringify(payload),eventCount:1})
 const draftJob=await f.post('/workflow/presentation',{outlineVersion:1})
 assert.equal(draftJob.statusCode,200,draftJob.body)
 await f.app.waitForJobs()
 const before=await f.state(),deck=before.workflow.visuals.current
 assert.ok(deck)
 const notes=[]
 for(const page of [deck.pages[0],deck.pages.at(-1)]){
  const note=await f.post('/annotations',{anchor:page.id,text:'调整插图中的主要步行路线。',reference:{
   kind:'image',id:page.id+'#media-figure-0',title:'步行路线示意',mediaId:'figure-0',pageId:page.id,
   outlineVersion:1,workflowDraftId:deck.draftId,visualId:deck.id,blockId:page.blockId,itemId:page.itemId,
  }})
  assert.equal(note.statusCode,200,note.body)
  notes.push(note.json().id)
 }
 let called=0
 f.workers.run=async(_project,prompt)=>{
  called++
  assert.match(prompt,/调整插图中的主要步行路线/)
  return {response:JSON.stringify({edits:[deck.pages[0],deck.pages.at(-1)].map(page=>({
   itemId:page.itemId,mediaId:'figure-0',prompt:'水库游径连接门厅、沿岸步道。',
  }))}),eventCount:1}
 }
 const submit=await f.post('/annotations/batch-submit',{annotationIds:notes})
 assert.equal(submit.statusCode,200,submit.body)
 await f.app.waitForJobs()
 const current=await f.state()
 assert.equal(current.jobs.find(x=>x.id===submit.json().id).status,'completed',current.jobs.find(x=>x.id===submit.json().id).error)
 assert.equal(called,1)
 assert.equal(current.workflow.visuals.current.version,deck.version+1)
 assert.match(current.workflow.visuals.current.pages[0].item.illustrations[0].prompt,/水库游径连接门厅、沿岸步道。$/)
 assert.match(current.workflow.visuals.current.pages.at(-1).item.illustrations[0].prompt,/水库游径连接门厅、沿岸步道。$/)
 assert.deepEqual(current.workflow.visuals.current.pages[1],deck.pages[1])
 const revised=current.workflow.visuals.current.pages[0]
 assert.deepEqual(revised.item.paragraphs,deck.pages[0].item.paragraphs)
 assert.deepEqual(revised.item.evidenceIndexes,deck.pages[0].item.evidenceIndexes)
 assert(revised.nativeAssets.generated['illustration-reservoir']?.dataUrl)
 assert.deepEqual(revised.item.illustrations[1],deck.pages[0].item.illustrations[1])
 assert.deepEqual(revised.nativeAssets.generated['illustration-view'],deck.pages[0].nativeAssets.generated['illustration-view'])
 assert(revised.nativeLayout.layout.slots.some(slot=>slot.role==='image'))
 assert(current.annotations.every(note=>note.status==='completed'&&note.batch_id===submit.json().id))
})

test('重排同版式配置时沿用已有图片，不调用模型或改写正文',async t=>{
 const f=await fixture(t,{withImages:true})
 f.workers.run=async()=>({response:JSON.stringify(illustratedPresentation()),eventCount:1})
 const started=await f.post('/workflow/presentation',{outlineVersion:1})
 await f.app.waitForJobs()
 const before=await f.state(),source=before.workflow.visuals.current
 assert.ok(source,before.jobs.find(job=>job.id===started.json().id)?.error)
 await f.db.query('DELETE FROM workflow_visual_media WHERE project_id=$1',[f.project.id])
 let imageCalls=0
 f.workers.workflowImageClient=async()=>{imageCalls++;throw Error('重排不应要求再次生图')}
 const revised=await f.post('/workflow/visuals',{draftId:source.draftId,baseVisualId:source.id,applyLibrary:true,expectedBindingRevision:0})
 assert.equal(revised.statusCode,200,revised.body)
 const {current}= (await f.state()).workflow.visuals
 assert.equal(current.version,source.version+1)
 assert.deepEqual(current.pages.map(page=>page.item),source.pages.map(page=>page.item))
 assert.deepEqual(current.pages.map(page=>page.nativeAssets),source.pages.map(page=>page.nativeAssets))
 assert.equal(imageCalls,0)
})

test('内容深化经正式生成入口保存报告结构并导出可跳转的目录页',async t=>{
 const f=await fixture(t,{withImages:true})
 let calls=0
 f.workers.run=async(p,prompt)=>{
  const job=(await f.db.query('SELECT payload FROM jobs WHERE id=$1',[p.task_id])).rows[0].payload
  assert(job.automaticPublicResearchRequested)
  const payload=illustratedPresentation()
  const chapters=[
   {id:'01',heading:'水库与片区方位',lead:'水库位于新洲区。'},
   {id:'03',heading:'顺水库岸线组织公共服务',lead:'新洲区水库周边是本阶段的服务安排起点。'},
  ]
  payload.editorial={subtitle:'片区区位与公共服务安排',chapters}
  payload.blocks[0].items[0].paragraphs.push('当前讨论的项目对象是少潭河水库。')
  payload.blocks[2].items[0].paragraphs[0]=chapters[1].lead
  payload.researchFindings=job.researchPlan.tasks.map(t=>({taskId:t.id,skillIds:[t.skillIds[0]],status:'supported',
   answer:'以现有项目区位作为研究事实基础。',conclusions:[{kind:'fact',text:'水库位于新洲区。',evidenceIndexes:[0],assumptions:[]}],gaps:[]}))
  calls++
  if(calls===1){
   assert.match(prompt,/章首|首张正式内容页/)
   return {response:'研究已完成，正在整理结果。'}
  }
  if(calls===2){
   assert.match(prompt,/省略前言/)
   payload.researchFindings[0].extraField='非法字段'
   return {response:JSON.stringify(payload)}
  }
  if(calls===3){
   assert.match(prompt,/unknownFields.*extraField/)
   for(const block of payload.blocks)block.items[0].presentation.visualAnchor='外部毫无关联的文字'
   payload.blocks.at(-1).items[0].points.push('对应调查')
   return {response:JSON.stringify(payload)}
  }
  if(calls===4||calls===5){
   assert.match(prompt,/这里只做少量局部返修/)
   assert.doesNotMatch(prompt,/本轮研究编排/)
   const targets=JSON.parse(prompt.split('返修范围与问题：')[1]).blocks.map(block=>block.id)
   assert.deepEqual(targets,(calls===4?payload.blocks.slice(0,3):payload.blocks.slice(3)).map(block=>block.id))
   const revised=payload.blocks.filter(block=>targets.includes(block.id))
   if(calls===5)revised[0].items[0].illustrations[0].textAnchor='水库与周边环境'
   return {response:JSON.stringify({blocks:revised})}
  }
  assert.match(prompt,/只校正图文的关联字段/)
  assert.match(prompt,/水库与周边环境/)
  assert.doesNotMatch(prompt,/本轮研究编排/)
  return {response:JSON.stringify({pages:[{id:'outline-03-2-item-1',visualAnchor:'水库',textAnchors:['水库']}]})}
 }
 const queued=await f.post('/workflow/presentation',{outlineVersion:1,researchMatrix:true,deepReport:true})
 assert.equal(queued.statusCode,200,queued.body)
 await f.app.waitForJobs()
 const s=await f.state(),job=s.jobs.find(item=>item.id===queued.json().id)
 assert.equal(job.status,'completed',job.error)
 assert.equal(calls,6)
 const deck=s.workflow.visuals.current
 assert.equal(deck.pages.length,5)
 assert.equal(deck.pages.at(-1).item.illustrations[0].textAnchor,'水库')
 assert.equal(deck.pages.at(-1).item.illustrations[0].caption,'水库与周边环境')
 assert.equal(deck.pageCount,7)
 const html=await f.request('GET',f.base+'/artifacts/workflow-visual-'+deck.id+'-html')
 assert.equal(html.statusCode,200)
 assert.match(html.body,/id="report-cover"/)
 assert.match(html.body,/id="report-contents-1"/)
 assert.match(html.body,/href="#visual-page-outline-03-1-item-1"/)
 assert.match(html.body,/片区区位与公共服务安排/)
 assert.match(html.body,/当前讨论的项目对象是少潭河/)
})

test('原图返回 403 时用同一平台任务返修并使用已下载的替换图',async t=>{
 let calls=0
 const attempted=[]
 const denied='https://www.archdaily.com/example/unavailable'
 const available='https://www.gooood.cn/example-published.htm'
 const sharp=(await import('sharp')).default
 const bitmap=await sharp({create:{width:96,height:64,channels:3,background:'#416d8a'}}).webp().toBuffer()
 const f=await fixture(t,{withImages:true,acquireWebFigure:async figure=>{
  attempted.push(figure.publicationUrl)
  if(figure.publicationUrl===denied)throw Object.assign(new Error('图片返回403'),{httpStatus:403})
  return {source:'web',format:'raster',sourceHash:'replacement',width:96,height:64,
   dataUrl:'data:image/webp;base64,'+bitmap.toString('base64'),provenance:{source:'web',publicationUrl:available}}
 }})
 f.workers.run=async(p,prompt)=>{
  const job=(await f.db.query('SELECT payload FROM jobs WHERE id=$1',[p.task_id])).rows[0].payload
  calls++
  const payload=illustratedPresentation(),lead='水库位于新洲区。'
  payload.editorial={subtitle:'水库区位与公共服务安排',chapters:[
   {id:'01',heading:'水库与片区方位',lead},{id:'03',heading:'顺水库岸线组织公共服务',lead},
  ]}
  payload.researchFindings=job.researchPlan.tasks.map(t=>({taskId:t.id,skillIds:[t.skillIds[0]],status:'supported',
   answer:'以现有项目区位作为研究事实基础。',conclusions:[{kind:'fact',text:lead,evidenceIndexes:[0],assumptions:[]}],gaps:[]}))
  const page=payload.blocks[0].items[0],url=calls===1?denied:available,excerpt='完整发布原文介绍水库与周边空间关系。'
  delete page.illustrations
  page.figure={source:'web',publicationUrl:url,evidenceExcerpt:excerpt,caption:'水库与周边实景'}
  if(calls>1){
   assert.match(prompt,/以下网络原图未能下载/)
   assert.match(prompt,/HTTP 403/)
  }
  return {response:JSON.stringify(payload),webReads:[{url,text:excerpt}]}
 }
 const queued=await f.post('/workflow/presentation',{outlineVersion:1,researchMatrix:true,deepReport:true})
 assert.equal(queued.statusCode,200,queued.body)
 await f.app.waitForJobs()
 const s=await f.state(),job=s.jobs.find(row=>row.id===queued.json().id)
 assert.equal(job.status,'completed',job.error)
 assert.equal(calls,2)
 assert.deepEqual(attempted,[denied,available])
 assert.equal(s.workflow.visuals.current.pages[0].nativeAssets.images[0].sourceHash,'replacement')
})
