// Run with PRE_DOSSIER_TEST_DATABASE and a freshly built Web dist.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import serveStatic from '@fastify/static'
import {chromium} from 'playwright-core'
import sharp from 'sharp'
import {createApp} from '../src/server.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {confirmedOutlineFixture} from './fixtures/outline.mjs'
import {createTestDb} from './support/dossier-db.mjs'

const tmp=await mkdtemp(join(tmpdir(),'workflow-image-notes-'))
const env=await createTestDb(),{db}=env,token=randomUUID()+randomUUID(),userId='image-note-browser'
const context=id=>({project:{projectId:id,currentRevision:0},stateObjects:[],proposals:[]})
const workers={call:async p=>context(p.id),listArtifacts:async()=>[],close:async()=>{},closeAll:async()=>{}}
const app=await createApp({db,workers,projectsRoot:tmp,users:[{id:userId,role:'admin',token}]})
let browser
try{
 await app.register(serveStatic,{root:resolve(process.env.PRE_WEB_BUILD_DIR??'web/app/dist')})
 await app.listen({host:'127.0.0.1',port:0})
 const origin=`http://127.0.0.1:${app.server.address().port}`
 const request=async(method,url,payload)=>{
  const res=await app.inject({method,url,headers:{authorization:`Bearer ${token}`},...(payload?{payload}:{})})
  assert.equal(res.statusCode,200,res.body)
  return res
 }
 const project=(await request('POST','/api/projects',{requestId:randomUUID(),name:'图像批注验收'})).json()
 await confirmedOutlineFixture(db,project.id)
 const outline=(await db.query('SELECT input_hash FROM outline_versions WHERE project_id=$1',[project.id])).rows[0]
 const jobId=randomUUID(),draftId=randomUUID(),firstVisual=randomUUID(),secondVisual=randomUUID(),blockId='outline-01-1',itemId=blockId+'-item-1',pageId='visual-page-'+itemId
 await db.query("INSERT INTO jobs(id,project_id,kind,status,request_id,fingerprint,payload) VALUES($1,$2,'workflow','completed',$3,'fixture','{}')",[jobId,project.id,randomUUID()])
 const figures=['出入口资料图','沿街概念图'].map(caption=>({materialId:randomUUID(),caption}))
 const item={id:itemId,title:'场地与城市街道',paragraphs:['入口面向城市街道。'],points:['斑马线与门厅对位。'],evidenceIndexes:[],figures}
 const section={id:blockId,chapterId:'01',title:'区位',body:item.paragraphs[0],sectionText:item.paragraphs[0],items:[item],internalNotes:[]}
 const doc={id:draftId,version:1,projectName:'图像批注验收',formatVersion:2,flow:['01'],chapters:[{id:'01',title:'基本情况'}],blocks:[section],evidence:[]}
 await db.query('INSERT INTO workflow_drafts(id,project_id,job_id,version,outline_version,input_hash,document) VALUES($1,$2,$3,1,1,$4,$5)',[draftId,project.id,jobId,outline.input_hash,doc])
 await request('POST',`/api/projects/${project.id}/workflow/approve`,{requestId:randomUUID(),baseRevision:0,draftId})
 const images=[]
 for(const [index,figure] of figures.entries()){
  const data=await sharp({create:{width:320,height:220,channels:3,background:index===0?'#6585ac':'#69a589'}}).png().toBuffer()
  images.push({materialId:figure.materialId,dataUrl:'data:image/png;base64,'+data.toString('base64')})
 }
 const visualPage={id:pageId,itemId,blockId,number:1,chapterTitle:'基本情况',sectionTitle:'区位',itemCount:1,item,nativeAssets:{images}}
 visualPage.nativeLayout=resolvePage({page:visualPage})
 const saveVisual=(id,version)=>db.query('INSERT INTO workflow_visuals(id,project_id,version,draft_id,document) VALUES($1,$2,$3,$4,$5)',[id,project.id,version,draftId,{id,version,draftId,projectName:'图像批注验收',pages:[visualPage]}])
 await saveVisual(firstVisual,1)
 browser=await chromium.launch({executablePath:process.env.PREPLANNING_BROWSER_EXECUTABLE??'/usr/bin/google-chrome',args:['--no-proxy-server']})
 const ui=await browser.newPage({viewport:{width:1500,height:1000}})
 await ui.addInitScript(value=>sessionStorage.setItem('pre-access',value),token)
 const open=async()=>{
  await ui.goto(origin)
  await ui.getByRole('button',{name:'打开历史项目 图像批注验收',exact:true}).click()
  await ui.locator('#workspaceStage:not(.workspace-transitioning)').waitFor()
  await ui.locator('[data-workflow-open-visual]').click()
  return ui.frameLocator('iframe.workflow-visual-preview')
 }
 const frame=await open()
 const first=frame.locator('img[data-visual-media="figure-0"]'),second=frame.locator('img[data-visual-media="figure-1"]')
 await first.hover()
 await frame.getByRole('button',{name:'批注此图 · 出入口资料图'}).click()
 const composer=ui.locator('.annotation-composer'),field=composer.getByRole('textbox',{name:'批注意见'})
 await field.fill('请核对北侧门厅的图像呈现。')
 await field.press('Control+Enter')
 await composer.waitFor({state:'hidden'})
 assert.equal(await frame.locator('img.visual-image-with-notes').count(),1)
 assert.match(await frame.locator('button[data-media-id="figure-0"]').textContent(),/图片批注 · 1/)
 assert.match(await frame.locator('button[data-media-id="figure-1"]').textContent(),/批注此图/)
 await second.click({button:'right'})
 await composer.locator('.annotation-trigger').click()
 await field.fill('概念图采用留白边框。')
 await field.press('Control+Enter')
 await composer.waitFor({state:'hidden'})
 const s=(await request('GET',`/api/projects/${project.id}/state`)).json()
 assert.equal(s.annotations.length,2)
 for(const [index,text] of ['请核对北侧门厅的图像呈现。','概念图采用留白边框。'].entries()){
  const note=s.annotations.find(n=>n.text===text)
  assert.equal(note.reference.kind,'image')
  assert.equal(note.reference.mediaId,'figure-'+index)
  assert.equal(note.reference.visualId,firstVisual)
  assert.equal(note.reference.pageId,pageId)
  assert.equal(note.reference.itemId,itemId)
 }
 assert.equal(await frame.locator('img.visual-image-with-notes').count(),2)
 const artifact=(await request('GET',`/api/projects/${project.id}/artifacts/workflow-visual-${firstVisual}-html`)).body
 assert.doesNotMatch(artifact,/批注此图|请核对北侧门厅|visual-image-note-button/)
 await saveVisual(secondVisual,2)
 const newFrame=await open()
 await newFrame.locator('img[data-visual-media="figure-0"]').waitFor()
 assert.equal(await newFrame.locator('img.visual-image-with-notes').count(),0)
 console.log('图像批注浏览器通过：两个图像分别绑定同页同版，汇报导出不含批注，新版不串旧图标记')
}finally{
 await browser?.close()
 await app.close()
 await env.close()
 await rm(tmp,{recursive:true,force:true})
}
