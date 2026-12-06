// Full project workspace and authenticated API, backed by a private PostgreSQL schema.
// No DSH model is started. The dossier snapshot below is a controlled browser fixture.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {chromium} from '@playwright/test'
import serveStatic from '@fastify/static'
import pg from 'pg'
import {createApp} from '../src/server.mjs'
import {nextSnapshot} from '../src/dossier/contract.mjs'
import {confirmedOutlineFixture} from './fixtures/outline.mjs'
import {resolveBrowserExecutable} from '../../../src/report/browser-executable.ts'

const config=process.env.PRE_DOSSIER_TEST_DATABASE?JSON.parse(process.env.PRE_DOSSIER_TEST_DATABASE):
  {host:'/tmp/pre-design-pg-1000',port:55439,database:'pre_design_web',user:'zetta'}
const pool=new pg.Pool(config),schema='capability_browser_'+randomUUID().replaceAll('-','')
const root=await mkdtemp(join(tmpdir(),'pre-design-capability-browser-')),buildDir=join(root,'dist')
const screenshotDir=process.env.PRE_CAPABILITY_SCREENSHOT_DIR
let db,app,browser,modelCalls=0
try{
  await promisify(execFile)(process.execPath,[resolve(import.meta.dirname,'../build-prototype.mjs')],{env:{...process.env,PRE_WEB_BUILD_DIR:buildDir}})
  await pool.query('CREATE SCHEMA '+schema)
  db=new pg.Pool({...config,options:'-c search_path='+schema})
  const users=[{id:'matrix-auditor',role:'admin',token:randomUUID()+randomUUID()},{id:'different-account',token:randomUUID()+randomUUID()}]
  const workers={
    async call(p){return {project:{projectId:p.id,currentRevision:0},proposals:[],stateObjects:[]}},
    async run(){modelCalls++;throw Error('浏览器矩阵测试禁止调用模型')},async closeAll(){},
  }
  app=await createApp({db,workers,projectsRoot:join(root,'projects'),users})
  await app.register(serveStatic,{root:buildDir})
  const base=await app.listen({host:'127.0.0.1',port:0}),headers={authorization:'Bearer '+users[0].token}
  const created=await app.inject({method:'POST',url:'/api/projects',headers,payload:{name:'能力矩阵浏览器隔离项目',requestId:randomUUID()}})
  assert.equal(created.statusCode,200,created.body)
  const id=created.json().id,url='/api/projects/'+id+'/dossier'
  const data=(await app.inject({url,headers})).json()
  const snapshot=nextSnapshot(null,{projectId:id,inputHash:data.inputHash,sources:data.inventory,authoritativeSources:true})
  await db.query('INSERT INTO pd_dossier_versions(project_id,revision,input_hash,snapshot_hash,payload) VALUES($1,$2,$3,$4,$5)',
    [id,snapshot.revision,snapshot.inputHash,snapshot.snapshotHash,snapshot])
  const denied=await app.inject({url:url+'/capabilities',headers:{authorization:'Bearer '+users[1].token}})
  assert.equal(denied.statusCode,404)
  browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,args:['--no-proxy-server']})
  const page=await browser.newPage({viewport:{width:1440,height:1000}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(base)
  await page.locator('#accessToken').fill(users[0].token)
  await page.getByRole('button',{name:'进入项目空间'}).click()
  await page.locator('[data-overview-id="'+id+'"]').click()
  await page.locator('[data-open-dossier]').click()
  await page.getByRole('button',{name:'开发进度 / Skill 矩阵'}).click()
  const matrix=page.locator('.pd-dossier')
  await matrix.locator('[data-skill-detail="V14"]').waitFor({state:'attached'})
  assert.equal(await matrix.locator('[data-skill-row]').count(),98)
  const counts=await matrix.locator('[data-capabilities] > p').innerText()
  assert.match(counts,/11 章 · 75 节 · 98 项能力 · 2280 条职责关系/)
  if(screenshotDir){
    await mkdir(screenshotDir,{recursive:true})
    await page.screenshot({path:join(screenshotDir,'skill-matrix.png')})
  }
  const search=matrix.locator('[data-matrix-search]'),side=matrix.locator('[data-side]')
  await matrix.locator('[data-matrix-chapter]').selectOption('08')
  await search.fill('C08.04')
  assert.equal(await matrix.locator('[data-skill-row]').count(),1)
  await matrix.locator('[data-skill-detail="C08.04"]').click()
  assert.match(await side.innerText(),/前期设计 Agent/)
  assert.match(await side.innerText(),/独立质量审核 Agent/)
  assert.equal(await side.locator('form').count(),0)
  if(screenshotDir)await page.screenshot({path:join(screenshotDir,'skill-responsibility.png')})
  await side.locator('[data-back-matrix]').click()
  assert(await matrix.locator('[data-skill-detail="C08.04"]').evaluate(button=>button===document.activeElement))
  await search.fill('D07')
  await matrix.locator('[data-skill-detail="D07"]').click()
  const basis=side.locator('[data-review-basis]')
  assert.equal(await basis.inputValue(),'')
  await basis.selectOption({index:1})
  await side.locator('[data-review-decision]').selectOption('needs_revision')
  await side.locator('[data-review-comment]').fill('受控浏览器回归意见，要求核对来源页。')
  await side.getByRole('button',{name:'保存业务评审'}).click()
  await side.getByText('受控浏览器回归意见，要求核对来源页。',{exact:true}).waitFor()
  const actual=(await app.inject({url:url+'/capabilities',headers})).json().capabilities.find(s=>s.id==='D07')
  assert.equal(actual.projectEvidence.businessReviews[0].basis.snapshotHash,snapshot.snapshotHash)
  assert.equal(actual.projectEvidence.businessReviews[0].reviewedBy,'matrix-auditor')
  if(screenshotDir)await page.screenshot({path:join(screenshotDir,'skill-review.png')})
  await confirmedOutlineFixture(db,id)
  const skillsLink=base+'/?project='+id+'&view=skills'
  const plainLink=base+'/?project='+id
  await page.goto(plainLink)
  await page.waitForFunction(name=>document.querySelector('#currentProjectLabel')?.textContent===name,'能力矩阵浏览器隔离项目',{timeout:5000})
  await page.locator('#workspaceStage').waitFor({state:'visible',timeout:5000})
  assert.equal(await page.locator('dialog.pd-dossier[open]').count(),0)
  await page.goto(skillsLink)
  await page.locator('[data-skill-detail="C08.04"]').waitFor({state:'attached',timeout:5000})
  assert.equal(await page.locator('[data-skill-row]').count(),98)
  const login=await browser.newPage()
  await login.goto(skillsLink)
  await login.locator('#accessToken').fill(users[0].token)
  await login.getByRole('button',{name:'进入项目空间'}).click()
  await login.locator('[data-skill-detail="C08.04"]').waitFor({state:'attached',timeout:5000})
  assert.equal(login.url(),skillsLink)
  await login.close()

  const other=await browser.newPage(),privateReads=[]
  other.on('request',r=>{if(r.url().includes('/api/projects/'+id+'/'))privateReads.push(r.url())})
  await other.goto(skillsLink)
  await other.locator('#accessToken').fill(users[1].token)
  await other.getByRole('button',{name:'进入项目空间'}).click()
  async function overviewFeedback(tab){
    await tab.locator('#toast.show').waitFor({timeout:5000})
    assert(await tab.locator('#overviewStage').isVisible())
    assert.equal(await tab.locator('#currentProjectLabel').innerText(),'项目总览')
    assert.equal(await tab.locator('.pd-dossier[open]').count(),0)
  }
  await overviewFeedback(other)
  assert.equal(await other.locator('[data-overview-id="'+id+'"]').count(),0)
  assert.deepEqual(privateReads,[])
  await other.close()
  await page.goto(base+'/?project=invalid&view=skills')
  await overviewFeedback(page)
  await page.goto(base+'/?project='+id+'&view=unknown')
  await overviewFeedback(page)

  await page.route('**/api/projects/'+id+'/state',route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({error:'项目不存在'})}),{times:1})
  await page.goto(skillsLink)
  await overviewFeedback(page)
  const archived=await app.inject({method:'POST',url:'/api/projects/'+id+'/archive',headers,payload:{archived:true}})
  assert.equal(archived.statusCode,200,archived.body)
  await page.goto(skillsLink)
  await overviewFeedback(page)
  assert.equal(await page.locator('[data-overview-id="'+id+'"]').count(),0)
  assert.equal(modelCalls,0)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:true,rows:98,chapter:'08',skill:'C08.04',humanReview:'D07/needs_revision',crossProject:'404',projectLink:true,skillLink:true,loginContinuation:true,archivedLink:'overview',modelCalls}))
}finally{
  await browser?.close()
  await app?.close()
  await db?.end()
  if(db)await pool.query('DROP SCHEMA '+schema+' CASCADE')
  await pool.end()
  await rm(root,{recursive:true,force:true})
}
