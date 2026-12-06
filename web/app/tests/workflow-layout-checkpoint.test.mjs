import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import {createOutlineStore} from '../src/outline-store.mjs'
import {outlineInputHash} from '../src/outline-contract.mjs'
import {createWorkflowStore} from '../src/workflow-store.mjs'
import {createWorkflowVisualMedia} from '../src/workflow-visual-media.mjs'
import {createLayoutLibrary} from '../src/layout-library/store.mjs'
import {draft as outlineDraft} from './fixtures/outline.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'

const pgTest=(name,fn)=>test(name,{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},fn)
const historicalError='页面存在内容溢出或缺少素材，请调整分页、内容或版式；未生成新成果。'
const missingMedia={code:'WORKFLOW_LAYOUT_MEDIA_UNAVAILABLE'}
const sha256=value=>createHash('sha256').update(value).digest('hex')

function writing(){
 return {reportTitle:'河岸步行与林带',blocks:['旧码头','防护林带'].map((subject,i)=>({
  id:'outline-03-'+(i+1),heading:subject,sectionText:subject+'与河岸空间相连。',sectionEvidenceIndexes:[0],internalNotes:[],
  items:[{title:subject,paragraphs:[subject+'沿滨水步道展开。'],points:['保留步行通道。'],evidenceIndexes:[0],
   presentation:{layout:'image-left',note:'呈现空间关系',visualAnchor:subject},
   illustrations:[{id:'river',kind:'example',caption:subject+'与步道',textAnchor:subject,prompt:subject+'边人们沿着水岸步道步行。'}]}],
 }))}
}

async function fixture(t){
 const env=await createTestDb()
 t.after(env.close)
 assert.equal(env.engine,'postgresql')
 const db=env.db
 await createBaseTables(db)
 await db.query("ALTER TABLE projects ADD COLUMN state jsonb NOT NULL DEFAULT '{}'; ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb; ALTER TABLE annotations ADD COLUMN batch_id uuid")
 const outlines=await createOutlineStore(db),library=await createLayoutLibrary(db)
 const p={id:randomUUID(),name:'河岸断点测试',metadata:{}},materialId=randomUUID()
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[p.id,p.name])
 await db.query('INSERT INTO materials(id,project_id,filename,sha256) VALUES($1,$2,$3,$4)',[materialId,p.id,'滨水任务书.txt','a'.repeat(64)])
 const files=(await db.query('SELECT * FROM materials WHERE project_id=$1',[p.id])).rows
 const data=outlineDraft(materialId)
 data.questions=[]
 data.chapters.find(c=>c.id==='03').tasks=['旧码头','防护林带']
 await db.query("INSERT INTO outline_versions(project_id,version,input_hash,draft,confirmed_at,flow) VALUES($1,1,$2,$3,now(),'[\"03\"]')",
  [p.id,outlineInputHash(p,files),data])
 const outline=await outlines.current(p)
 const storeFor=opts=>createWorkflowStore(db,{layoutLibrary:library,...opts})
 const store=await storeFor()
 const policy={revision:8,routes:{parent:'frozen-model'}}
 async function saveDraft(changes={},response=writing()){
  const body={baseRevision:0,outlineVersion:1,generatePresentation:true,...changes}
  const job={id:randomUUID(),payload:{...await store.prepare(p,outline,body),...body},policy_snapshot:policy}
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[job.id,p.id,job.payload,policy])
  const draft=await store.save(p,outline,job,JSON.stringify(response),[])
  return {draft,job}
 }
 async function markFailed(job,result={retryStage:'layout'},error='试排超过画幅'){
  await db.query("UPDATE jobs SET status='failed',result=$2,error=$3 WHERE id=$1",[job.id,result,error])
 }
 async function retryJob(source,draft){
  const job={id:randomUUID(),payload:{...source.payload,resumeLayoutJobId:source.id,layoutDraftId:draft.id},policy_snapshot:policy}
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload) VALUES($1,$2,'workflow','running',$3)",[job.id,p.id,job.payload])
  return job
 }
 return {db,p,materialId,outline,store,storeFor,saveDraft,markFailed,retryJob}
}

pgTest('只展示最新已确认版本的排版断点，只有内部读取才带回原稿和原作业快照',async t=>{
 const {db,p,outline,store,saveDraft,markFailed}=await fixture(t)
 const {draft,job}=await saveDraft()
 await markFailed(job,null,historicalError+'[{"code":"overflow"}]')
 assert.equal((await store.current(p)).current,null)
 const summary={sourceJobId:job.id,draftId:draft.id,outlineVersion:1}
 assert.deepEqual(await store.layoutCheckpoint(p,outline),summary)
 const loaded=await store.layoutCheckpoint(p,outline,{sourceJobId:job.id,includeDraft:true})
 assert.deepEqual(loaded,{...summary,draft,sourcePayload:job.payload,sourcePolicy:job.policy_snapshot})
 assert.equal(await store.layoutCheckpoint(p,outline,{sourceJobId:randomUUID()}),null)
 assert.equal(await store.layoutCheckpoint({...p,id:randomUUID()},outline,{sourceJobId:job.id}),null)
 assert.equal(await store.layoutCheckpoint(p,{...outline,status:'draft'}),null)
 assert.equal(await store.layoutCheckpoint(p,{...outline,flow:['04']}),null)
 assert.equal(await store.layoutCheckpoint(p,{...outline,currentInputHash:'changed'}),null)

 for(const [status,result,error] of [
  ['interrupted',{retryStage:'layout'},historicalError],['completed',{retryStage:'layout'},historicalError],
  ['failed',null,'网页下载失败'],['failed',null,'另一次任务：'+historicalError],
  ['failed',{retryStage:'research'},historicalError],
 ]){
  await db.query('UPDATE jobs SET status=$2,result=$3,error=$4 WHERE id=$1',[job.id,status,result,error])
  assert.equal(await store.layoutCheckpoint(p,outline),null)
 }
 await markFailed(job)
 assert.deepEqual(await store.layoutCheckpoint(p,outline),summary)
 const newer=await saveDraft()
 assert.equal(await store.layoutCheckpoint(p,outline),null)
 await markFailed(newer.job)
 assert.equal((await store.layoutCheckpoint(p,outline)).draftId,newer.draft.id)
 assert.equal(await store.layoutCheckpoint(p,outline,{sourceJobId:job.id}),null)
 await db.query('INSERT INTO workflow_visuals(id,project_id,version,draft_id,document) VALUES($1,$2,1,$3,$4)',[randomUUID(),p.id,newer.draft.id,{}])
 assert.equal(await store.layoutCheckpoint(p,outline),null)
})

pgTest('数据库原件、确认章节、项目修订或稿件类型改变时，过期的工作台快照也不能续排',async t=>{
 const {db,p,materialId,outline,store,saveDraft,markFailed}=await fixture(t)
 const {draft,job}=await saveDraft()
 await markFailed(job)
 const checkpoint=()=>store.layoutCheckpoint(p,outline,{sourceJobId:job.id,includeDraft:true})
 assert.equal((await checkpoint()).draft.id,draft.id)
 const changes=[
  ["UPDATE materials SET sha256='changed' WHERE id=$1",materialId],
  ["UPDATE projects SET state='{\"project\":{\"currentRevision\":1}}' WHERE id=$1",p.id],
  ['UPDATE outline_versions SET confirmed_at=NULL WHERE project_id=$1',p.id],
  ['UPDATE outline_versions SET confirmed_at=confirmed_at + interval \'1 second\' WHERE project_id=$1',p.id],
  ['UPDATE outline_versions SET version=2 WHERE project_id=$1',p.id],
  ["INSERT INTO jobs(project_id,id,kind,status) VALUES($1,'00000000-0000-4000-8000-000000000001','outline','queued')",p.id],
  ["UPDATE jobs SET payload=jsonb_set(payload,'{inputFingerprint}','\"changed\"') WHERE id=$1",job.id],
  ["UPDATE workflow_drafts SET document=document-'generationMode' WHERE id=$1",draft.id],
  ["UPDATE workflow_drafts SET document=jsonb_set(document,'{presentationBlocked}','true') WHERE id=$1",draft.id],
 ]
 for(const [sql,id] of changes){
  // Read each individual mutation on its own transaction, then restore the fixture.
  const conn=await db.connect()
  try{
   await conn.query('BEGIN')
   await conn.query(sql,[id])
   const isolated=await createWorkflowStore({query:(...args)=>conn.query(...args)})
   assert.equal(await isolated.layoutCheckpoint(p,outline,{sourceJobId:job.id}),null,sql)
  }finally{await conn.query('ROLLBACK');conn.release()}
 }
})

async function testMedia(db){
 const calls=[]
 const png=await sharp({create:{width:20,height:16,channels:3,background:'#487a62'}}).png().toBuffer()
 const prepare=await createWorkflowVisualMedia(db,{getClient:async()=>{
  calls.push('connect')
  return {async probe(){calls.push('probe');return {ready:true}},
   async submit(){calls.push('submit');return {promptId:randomUUID()}},
   async wait(){calls.push('wait');return {images:[{data:png,format:'png'}]}}}
 }})
 return {prepare,calls}
}

pgTest('只读出图遇到缺图、无回执、未完成或损坏的位图，立即停止并保持回执原状',async t=>{
 const env=await createTestDb()
 t.after(env.close)
 const {db}=env,{prepare,calls}=await testMedia(db)
 const project={id:randomUUID()},draft={id:randomUUID()}
 const page={id:'test-page',itemId:'test-item',item:writing().blocks[0].items[0]}
 const [first]=await prepare([page],project,draft)
 const asset=first.nativeAssets.generated['illustration-river']
 assert.deepEqual(calls,['connect','probe','submit','wait'])
 calls.length=0
 const reuse=(whichProject=project,reused=page)=>prepare([reused],whichProject,draft,{reuseMediaOnly:true})
 assert.deepEqual((await reuse())[0].nativeAssets.generated['illustration-river'],asset)
 assert.deepEqual(calls,[])
 await assert.rejects(reuse({id:randomUUID()},{...page,reuseGenerated:{'illustration-river':asset}}),missingMedia)
 await assert.rejects(reuse({id:randomUUID()}),missingMedia)
 const junk=Buffer.from('并非一张图')
 const cases=[
  ['dispatching',null,null],['submitted',asset.promptId,null],['unknown',asset.promptId,asset],['completed',null,asset],
  ['completed',asset.promptId,null],['completed',asset.promptId,{...asset,promptId:'other'}],
  ['completed',asset.promptId,{...asset,requestKey:'other'}],['completed',asset.promptId,{...asset,sha256:'0'.repeat(64)}],
  ['completed',asset.promptId,{...asset,width:4000}],['completed',asset.promptId,{...asset,provider:''}],
  ['completed',asset.promptId,{...asset,dataUrl:'data:image/webp;base64,'+junk.toString('base64'),sha256:sha256(junk)}],
 ]
 for(const [state,id,output] of cases){
  await db.query('UPDATE workflow_visual_media SET state=$2,prompt_id=$3,output=$4 WHERE project_id=$1',[project.id,state,id,output])
  await assert.rejects(reuse(),missingMedia)
  const [stored]=(await db.query('SELECT state,prompt_id,output FROM workflow_visual_media WHERE project_id=$1',[project.id])).rows
  assert.deepEqual(stored,{state,prompt_id:id,output})
 }
 assert.deepEqual(calls,[])
})

pgTest('原稿已保存而浏览器验收失败时，新队列任务只用持久化位图，通过验收并在同一事务发布',async t=>{
 const {db,p,outline,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 const {prepare,calls}=await testMedia(db)
 let failed=true
 const store=await storeFor({prepareVisualMedia:prepare,verifyLayoutPages:async pages=>{
  for(const page of pages)assert.ok(page.nativeAssets.generated['illustration-river'].sha256)
  if(failed)throw Object.assign(new Error(historicalError),{code:'LAYOUT_PAGE_UNFIT'})
  return {pages:pages.length,issues:[]}
 }})
 const {draft,job}=await saveDraft()
 await assert.rejects(store.publishPresentation(p,draft,job,{}),{code:'LAYOUT_PAGE_UNFIT'})
 await markFailed(job)
 assert.equal(calls.filter(call=>call==='submit').length,2)
 failed=false
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true}),part=await retryJob(job,draft)
 const expected=(await db.query("SELECT output->>'sha256' AS hash FROM workflow_visual_media ORDER BY hash")).rows.map(row=>row.hash)
 const before=[...calls]
 const opts={reuseMediaOnly:true}
 await assert.rejects(store.publishPresentation(p,cp.draft,part,{...opts,verifyInputs:async conn=>{
  assert.ok(conn.release)
  throw Object.assign(new Error('测试总档已经变更'),{code:'TEST_INPUT_CHANGED'})
 }}),{code:'TEST_INPUT_CHANGED'})
 assert.equal((await db.query('SELECT id FROM workflow_visuals')).rowCount,0)
 const result=await store.publishPresentation(p,cp.draft,part,{...opts,jobResult:{resumedFromJobId:job.id}})
 assert.deepEqual(await store.publishPresentation(p,cp.draft,part,opts),result)
 assert.deepEqual(calls,before)
 assert.equal(result.draftId,draft.id)
 const current=await store.current(p)
 assert.deepEqual(current.visuals.current.pages.map(page=>page.nativeAssets.generated['illustration-river'].sha256).sort(),expected)
 assert.equal(current.current.jobId,job.id)
 assert.equal(await store.layoutCheckpoint(p,outline),null)
 const [saved]=(await db.query('SELECT status,result FROM jobs WHERE id=$1',[part.id])).rows
 assert.equal(saved.status,'completed')
 assert.equal(saved.result.resumedFromJobId,job.id)
 assert.equal((await db.query('SELECT id FROM workflow_drafts')).rowCount,1)
})

pgTest('续排遇到缺少持久化原图的网页引用，在素材解析器访问外部前失败',async t=>{
 const {db,p,outline,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 let resolutions=0
 const store=await storeFor({resolveLayoutAssets:async pages=>{resolutions++;return pages},verifyLayoutPages:async()=>({})})
 const {draft,job}=await saveDraft()
 const item=draft.blocks[0].items[0],figure={source:'web',caption:'旧码头岸线',publicationUrl:'https://www.gooood.cn/test/',evidenceExcerpt:'原码头沿着河岸有连续的空间。'}
 delete item.illustrations
 item.figure=figure
 await db.query("UPDATE workflow_drafts SET document=jsonb_set(document,'{blocks,0,items,0}',$2) WHERE id=$1",[draft.id,item])
 await markFailed(job)
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true}),part=await retryJob(job,draft)
 await assert.rejects(store.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true}),missingMedia)
 assert.equal(resolutions,0)
 assert.equal((await db.query('SELECT id FROM workflow_visuals')).rowCount,0)
})

pgTest('重新核验原始网图后，即使本轮发布中断，下次也能离线复用同一份来源和字节',async t=>{
 const {db,p,outline,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 const {draft,job}=await saveDraft()
 const figure={source:'web',caption:'旧码头与滨水步道',publicationUrl:'https://www.gooood.cn/test/',evidenceExcerpt:'原有码头与滨水步道相连。'}
 const item={...draft.blocks[0].items[0],figure}
 delete item.illustrations
 await db.query("UPDATE workflow_drafts SET document=jsonb_set(document,'{blocks,0,items,0}',$2) WHERE id=$1",[draft.id,item])
 await markFailed(job)
 let downloads=0,resolutions=0
 const sourceHash='a'.repeat(64)
 const store=await storeFor({
  acquireWebFigure:async f=>{
   assert.deepEqual(f,figure);downloads++
   return {source:'web',sourceHash,provenance:{source:'web',sourceHash},dataUrl:'data:image/webp;base64,YQ=='}
  },
  resolveLayoutAssets:async pages=>{
   const asset=pages.find(p=>p.item.id===item.id).nativeAssets.images[0]
   assert.equal(asset.sourceHash,sourceHash);assert.equal(asset.dataUrl,'data:image/webp;base64,YQ==')
   resolutions++;throw Error('受控排版中断')
  },
 })
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true})
 for(const restore of [true,false]){
  const part=await retryJob(job,draft)
  if(restore)part.payload.refreshWebOriginals=true
  await assert.rejects(store.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true}),/受控排版中断/)
 }
 assert.equal(downloads,1);assert.equal(resolutions,2)
})

pgTest('另一份原稿在验收期间写入时，已测量的旧页面不能覆盖新版',async t=>{
 const {db,p,outline,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 const {prepare}=await testMedia(db)
 const store=await storeFor({prepareVisualMedia:prepare,verifyLayoutPages:async()=>({})})
 const {draft,job}=await saveDraft()
 await assert.rejects(store.publishPresentation(p,draft,job,{beforeSave:()=>{throw new Error('受控验收中断')}}),/受控验收中断/)
 await markFailed(job)
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true}),part=await retryJob(job,draft)
 await assert.rejects(store.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true,beforeSave:saveDraft}),/断点已过期/)
 assert.equal((await db.query('SELECT id FROM workflow_visuals')).rowCount,0)
 assert.equal((await db.query('SELECT status FROM jobs WHERE id=$1',[part.id])).rows[0].status,'running')
})

pgTest('图片比例或绑定主题发生变化时，旧的不同请求不能凑作本页回执',async t=>{
 const env=await createTestDb()
 t.after(env.close)
 const {prepare,calls}=await testMedia(env.db)
 const project={id:randomUUID()},draft={id:randomUUID()}
 const page=(w,color)=>({itemId:'river',item:writing().blocks[0].items[0],nativeLayout:{
  canvas:{width:1000,height:1000},theme:{accent:color},layout:{slots:[{role:'image',rect:{w,h:.5},style:{fontSize:20}}]},
 }})
 await prepare([page(.4,'#123456')],project,draft)
 const initial=[...calls]
 for(const changed of [page(.7,'#123456'),page(.4,'#a23456')]){
  await assert.rejects(prepare([changed],project,draft,{reuseMediaOnly:true}),missingMedia)
 }
 assert.deepEqual(calls,initial)
 assert.equal((await env.db.query('SELECT request_key FROM workflow_visual_media')).rowCount,1)
})

pgTest('试排完成后仍须匹配项目当前的版式绑定版本',async t=>{
 const {db,p,outline,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 const {prepare,calls}=await testMedia(db)
 const store=await storeFor({prepareVisualMedia:prepare,verifyLayoutPages:async()=>({})})
 const {draft,job}=await saveDraft()
 await assert.rejects(store.publishPresentation(p,draft,job,{beforeSave:()=>{throw new Error('已缓存图片')}}),/已缓存图片/)
 await markFailed(job)
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true}),part=await retryJob(job,draft),initial=[...calls]
 await assert.rejects(store.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true,beforeSave:async()=>{
  await db.query('INSERT INTO layout_project_bindings(project_id,draft_id,revision,document) VALUES($1,$2,1,$3)',
   [p.id,draft.id,{global:null,globalOverrides:{},local:{},manual:{}}])
 }}),/版式已变化/)
 assert.deepEqual(calls,initial)
 assert.equal((await db.query('SELECT id FROM workflow_visuals')).rowCount,0)
})

pgTest('原作业仍在执行时也能限定发布只使用已有素材',async t=>{
 const {db,p,storeFor,saveDraft}=await fixture(t)
 const {prepare,calls}=await testMedia(db)
 const store=await storeFor({prepareVisualMedia:prepare,verifyLayoutPages:async()=>({})})
 const {draft,job}=await saveDraft()
 await assert.rejects(store.publishPresentation(p,draft,job,{reuseMediaOnly:true}),missingMedia)
 assert.deepEqual(calls,[])
 await assert.rejects(store.publishPresentation(p,draft,job,{beforeSave:()=>{throw new Error('已缓存图片')}}),/已缓存图片/)
 const initial=[...calls]
 const result=await store.publishPresentation(p,draft,job,{reuseMediaOnly:true})
 assert.equal(result.draftId,draft.id)
 assert.deepEqual(calls,initial)
})

pgTest('缺少实际排版或媒体读取器时，续排不能把未经核验的稿件标记为成果',async t=>{
 const {db,p,outline,store,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 const {draft,job}=await saveDraft()
 await markFailed(job)
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true}),part=await retryJob(job,draft)
 const {prepare,calls}=await testMedia(db)
 const stores=[[await storeFor({verifyLayoutPages:async()=>({})}),missingMedia],
  [await createWorkflowStore(db,{prepareVisualMedia:prepare}),{code:'WORKFLOW_INVALID'}]]
 for(const [incomplete,expected] of stores){
  await assert.rejects(incomplete.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true}),expected)
  assert.equal((await db.query('SELECT id FROM workflow_visuals')).rowCount,0)
 }
 assert.deepEqual(calls,[])
})

pgTest('批注修订的续排只完成原批次的批注，已编辑的批注阻止旧稿发布',async t=>{
 const {db,p,outline,storeFor,saveDraft,markFailed,retryJob}=await fixture(t)
 const {prepare}=await testMedia(db)
 const store=await storeFor({prepareVisualMedia:prepare,verifyLayoutPages:async()=>({})})
 const first=await saveDraft()
 await store.publishPresentation(p,first.draft,first.job,{})
 const block=first.draft.blocks[0],item=block.items[0],noteId=randomUUID()
 const reference={kind:'item',workflowDraftId:first.draft.id,outlineVersion:1,blockId:block.id,itemId:item.id,title:item.title,excerpt:item.paragraphs[0]}
 const note={reference,text:'明确步行段落名称'}
 const patch=await store.prepareNoteBatch(p,outline,[note])
 const {job,draft}=await saveDraft({...patch,annotationIds:[noteId]},{
  blocks:[{id:block.id,items:[{...item,title:'旧码头步行段'}],internalNotes:[]}]
 })
 await db.query("INSERT INTO annotations(id,project_id,batch_id,status,text,reference) VALUES($1,$2,$3,'submitted',$4,$5)",[noteId,p.id,job.id,note.text,reference])
 await assert.rejects(store.publishPresentation(p,draft,job,{beforeSave:()=>{throw new Error('受控验收中断')}}),/受控验收中断/)
 await markFailed(job)
 await db.query("UPDATE annotations SET status='failed' WHERE id=$1",[noteId])
 const cp=await store.layoutCheckpoint(p,outline,{includeDraft:true})
 const part=await retryJob(job,draft)
 await db.query("UPDATE annotations SET status='pending',batch_id=NULL WHERE id=$1",[noteId])
 await assert.rejects(store.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true}),/批注|断点已过期/)
 assert.equal(await store.layoutCheckpoint(p,outline),null)
 assert.equal((await db.query('SELECT id FROM workflow_visuals')).rowCount,1)
 await db.query("UPDATE annotations SET status='failed',batch_id=$2 WHERE id=$1",[noteId,job.id])
 await store.publishPresentation(p,cp.draft,part,{reuseMediaOnly:true})
 assert.deepEqual((await db.query('SELECT status,batch_id FROM annotations WHERE id=$1',[noteId])).rows[0],
  {status:'completed',batch_id:part.id})
})
