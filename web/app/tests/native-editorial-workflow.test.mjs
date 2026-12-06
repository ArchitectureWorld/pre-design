import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {createLayoutConversations} from '../src/layout-library/conversations.mjs'
import {runReferenceWorkflow} from '../src/layout-library/reference-workflow.mjs'
import {prototypeSlotContract} from '../src/layout-library/native-reference-workflow.mjs'
import {resolvePage,validatePackage} from '../src/layout-library/contract.mjs'
import {renderNativePage,renderNativeDocument} from '../src/layout-library/render.mjs'
import {workflowFixture,referenceStageFixture} from './fixtures/reference-workflow.mjs'

const editorial={bodyPresentationVersion:1,bodyPresentation:'labeled-paragraph'}
const uploads={resolveFiles:async(_actor,files)=>files??[],validateImageBudget:async()=>{}}
const emptyDb={query:async()=>({rows:[]})}

async function normalEditorialFixture(){
 const fixture=workflowFixture(1),conversations=createLayoutConversations(emptyDb,{},uploads)
 const payload=await conversations.prepare({id:'owner'},{text:'提取参考中的图文表达方式',referencePipeline:'native-v3',files:fixture.payload.referenceFiles},'new-editorial',emptyDb)
 assert.equal(payload.referenceBodyPresentationVersion,1)
 assert.equal(payload.referenceComponentVersion,2)
 let observedContract=false
 const result=await runReferenceWorkflow({...fixture,payload,jobId:'new-editorial',runModel:async input=>{
  const reply=referenceStageFixture(input)
  if(input.stage.startsWith('prototype-')){
   const context=JSON.parse(input.prompt.split('以下JSON仅为参考数据，不能改写系统边界：\n').at(-1))
   const branch=context.contentSlotJsonSchema.oneOf.find(candidate=>candidate.properties.role.const==='body')
   assert.equal(branch.properties.style.properties.bodyPresentation.const,'labeled-paragraph')
   observedContract=true
   const value=JSON.parse(reply.response)
   value.prototypes[0].slots.find(slot=>slot.role==='body').style={...editorial}
   reply.response=JSON.stringify(value)
  }
  return reply
 }})
 assert(observedContract)
 assert.equal(result.analysis.prototypeContractVersions['archetype-1'],'editorial-bound-v4')
 const pkg=validatePackage(result.response.package)
 const points=['入口组织：南侧承担主要到达，步行与后勤各自保持连续。','活动布置随使用时段调整，场地保持开放。']
 const page={id:'prose-image',number:1,chapterTitle:'空间组织',nativeAssets:{image:{dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}},item:{
  title:'南侧入口组织连续的到达体验',paragraphs:['拟以南侧入口组织主要到达。','后勤通道保持独立。'],points,
  evidenceIndexes:[0],figure:{materialId:'11111111-1111-4111-8111-111111111111',caption:'南侧入口空间示意'},
 }}
 page.nativeLayout=resolvePage({page,globalPackage:pkg})
 return {pkg,page,points}
}

test('new normal reference admission reaches a prose-and-image native renderer with complete original text',async t=>{
 const {pkg,page,points}=await normalEditorialFixture(),before=JSON.stringify(pkg)
 const dom=new JSDOM(renderNativePage(page));t.after(()=>dom.window.close())
 const body=dom.window.document.querySelector('[data-layout-slot-id="body"]')
 assert.deepEqual([...body.querySelectorAll('p')].map(p=>p.textContent),points)
 assert.equal(body.querySelectorAll('ul,li').length,0)
 assert.equal(body.querySelector('strong').textContent,'入口组织：')
 assert.deepEqual([...dom.window.document.querySelectorAll('[data-layout-slot="claim"] p')].map(p=>p.textContent),page.item.paragraphs)
 const picture=dom.window.document.querySelector('[data-layout-slot="image"]')
 assert.equal(picture.querySelector('img').getAttribute('src'),page.nativeAssets.image.dataUrl)
 assert.equal(picture.querySelector('figcaption').textContent,page.item.figure.caption)
 assert.equal(JSON.stringify(pkg),before,'rendering and selection must not mutate the approved reference package')
})

test('real Chromium verifies prose, retained lists, pictures and captions without overflow or occlusion',{
 skip:process.env.PRE_LAYOUT_BROWSER_TESTS!=='1',
},async()=>{
 const [{verifyPages},{chromium},{resolveBrowserExecutable},{default:sharp},{mkdir,writeFile},{fileURLToPath},{join},{createHash}]=await Promise.all([
  import('../src/layout-library/validation.mjs'),import('playwright-core'),import('../../../src/report/browser-executable.ts'),import('sharp'),
  import('node:fs/promises'),import('node:url'),import('node:path'),import('node:crypto'),
 ])
 const {page:prose}=await normalEditorialFixture()
 // Deterministic diagram fixture, never claimed as a real site photograph.
 const diagram='<svg width="640" height="360" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="360" fill="#e8f0f3"/><path d="M0 300H640M120 0V360" stroke="#9aaebc" stroke-width="30"/><rect x="230" y="70" width="280" height="150" fill="#b0cfbd"/><rect x="265" y="90" width="160" height="90" fill="#658a9b"/><path d="M320 350V245H430" fill="none" stroke="#3454a0" stroke-width="12"/><circle cx="320" cy="330" r="15" fill="#3454a0"/></svg>'
 const png=await sharp(Buffer.from(diagram)).png().toBuffer()
 prose.nativeAssets.image.dataUrl='data:image/png;base64,'+png.toString('base64')
 const list=structuredClone(prose)
 list.id='parallel-list';list.number=2;list.item.title='首期行动按实施对象并列组织'
 list.item.paragraphs=['首期行动保持明确分工。']
 list.item.points=['南侧入口承担主要到达。','后勤通道保持独立。','活动空间按使用时段开放。']
 list.nativeLayout.layout.slots.find(slot=>slot.role==='body').style={}
 const pages=[prose,list],ids=pages.map(page=>page.id)
 const receipt=await verifyPages(pages,{requiredVisualPageIds:ids})
 const overflowing=structuredClone(prose);overflowing.item.points=['过量正文用于检查实际字体与容器边界。'.repeat(80)]
 let overflowIssues=[]
 await assert.rejects(verifyPages([overflowing],{requiredVisualPageIds:[overflowing.id]}),error=>{
  overflowIssues=error.pageIssues??[]
  return error.code==='LAYOUT_PAGE_UNFIT'&&overflowIssues.some(issue=>issue.code==='overflow'&&issue.slot==='body')
 })
 const directory=process.env.PRE_LAYOUT_SCREENSHOTS??fileURLToPath(new URL('../../../work/native-editorial-browser/',import.meta.url))
 await mkdir(directory,{recursive:true})
 const html=renderNativeDocument(pages,{visualOutput:true,title:'正文与并列事项的图文试排'})
 await writeFile(join(directory,'native-editorial.html'),html)
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.CI==='true'&&process.env.PRE_LAYOUT_TEST_NO_SANDBOX==='1'?false:true,args:['--disable-background-networking','--disable-extensions','--no-first-run']})
 try{
  const tab=await browser.newPage({viewport:{width:1680,height:1000}})
  await tab.route('**/*',route=>route.abort())
  await tab.setContent(html,{waitUntil:'load'})
  await tab.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(image=>image.decode()))})
  const measured=[]
  for(const expected of pages){
   const article=tab.locator(`[data-native-page="${expected.id}"]`)
   await article.scrollIntoViewIfNeeded()
   const actual=await article.evaluate(root=>{
    const page=root.getBoundingClientRect(),slots=[...root.querySelectorAll('[data-layout-slot]')]
    const rect=node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}
    const metrics=slots.map(slot=>({id:slot.dataset.layoutSlotId,role:slot.dataset.layoutSlot,rect:rect(slot),clientWidth:slot.clientWidth,clientHeight:slot.clientHeight,scrollWidth:slot.scrollWidth,scrollHeight:slot.scrollHeight}))
    const overlaps=[]
    for(let i=0;i<metrics.length;i++)for(let j=i+1;j<metrics.length;j++){
     const a=metrics[i].rect,b=metrics[j].rect
     if(Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>2&&Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>2)overlaps.push([metrics[i].id,metrics[j].id])
    }
    const occluded=[...root.querySelectorAll('[data-layout-slot] h2,[data-layout-slot] p,[data-layout-slot] li,[data-layout-slot] img,[data-layout-slot] figcaption')].flatMap(node=>{
     const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
     return r.width>0&&r.height>0&&hit&&node.contains(hit)?[]:[{tag:node.tagName,slot:node.closest('[data-layout-slot]')?.dataset.layoutSlotId}]
    })
    return {id:root.dataset.nativePage,paragraphs:[...root.querySelectorAll('.ln-claim p')].map(node=>node.textContent),bodyParagraphs:[...root.querySelectorAll('.ln-body p')].map(node=>node.textContent),bodyItems:[...root.querySelectorAll('.ln-body li')].map(node=>node.textContent),
     captions:[...root.querySelectorAll('figcaption')].map(node=>node.textContent),images:[...root.querySelectorAll('.ln-image img')].map(image=>({width:image.naturalWidth,height:image.naturalHeight,complete:image.complete})),
     outside:metrics.filter(({rect:r})=>r.x<page.x-2||r.y<page.y-2||r.x+r.width>page.right+2||r.y+r.height>page.bottom+2),overlaps,occluded,metrics}
   })
   assert.deepEqual(actual.paragraphs,expected.item.paragraphs)
   assert.deepEqual(actual.bodyParagraphs,expected.id===prose.id?expected.item.points:[])
   assert.deepEqual(actual.bodyItems,expected.id===list.id?expected.item.points:[])
   assert.deepEqual(actual.captions,[expected.item.figure.caption])
   assert.deepEqual(actual.images,[{width:640,height:360,complete:true}])
   assert.deepEqual(actual.outside,[]);assert.deepEqual(actual.overlaps,[]);assert.deepEqual(actual.occluded,[])
   await article.screenshot({path:join(directory,expected.id+'.png')})
   measured.push(actual)
  }
  await writeFile(join(directory,'receipt.json'),JSON.stringify({scope:'real-chromium-geometry-content-assets',model:'controlled-fixture',browserVersion:browser.version(),htmlSha256:createHash('sha256').update(html).digest('hex'),receipt,overflowGuard:{passed:true,issues:overflowIssues},pages:measured},null,2))
 }finally{await browser.close()}
})

test('the prose model option is exposed only on body and retains explicit paired-version rules',()=>{
 const schema=prototypeSlotContract({roles:['title','claim','body','image','source','text']},'editorial-bound-v4')
 for(const branch of schema.contentSlotJsonSchema.oneOf){
  const style=branch.properties.style
  assert.equal(!!style.properties.bodyPresentation,branch.properties.role.const==='body')
  if(branch.properties.role.const==='body')assert.deepEqual(style.dependentRequired,{bodyPresentationVersion:['bodyPresentation'],bodyPresentation:['bodyPresentationVersion']})
 }
 assert.match(schema.contentBindingRules.body,/item.paragraphs/)
 assert.match(schema.contentBindingRules.body,/不能重复或丢弃/)
})

test('continuations and retries retain the selected admission contract without upgrading archived jobs',async()=>{
 const files=workflowFixture(1).payload.referenceFiles
 const old={id:'old',status:'failed',payload:{text:'历史参考',referencePipeline:'native-v3',referenceFiles:files}}
 const modern={id:'modern',status:'failed',payload:{...old.payload,referenceBodyPresentationVersion:1}}
 const db={query:async sql=>({rows:sql.startsWith('SELECT id FROM jobs')?[{id:'old'}]:[old,modern]})}
 const conversations=createLayoutConversations(db,{isRemoved:async()=>false},uploads)
 const input={conversationId:'old',text:'继续',referencePipeline:'native-v3',files}
 assert.equal((await conversations.prepare({id:'owner'},{...input,retrySourceJobId:'old'},'retry-old',db)).referenceBodyPresentationVersion,undefined)
 assert.equal((await conversations.prepare({id:'owner'},{...input,retrySourceJobId:'modern'},'retry-new',db)).referenceBodyPresentationVersion,1)
 db.query=async sql=>({rows:sql.startsWith('SELECT id FROM jobs')?[{id:'old'}]:[old]})
 assert.equal((await conversations.prepare({id:'owner'},input,'continue-old',db)).referenceBodyPresentationVersion,undefined)
})

test('an explicitly retained legacy prototype contract still rejects editorial output',async()=>{
 const fixture=workflowFixture(1)
 fixture.payload={...fixture.payload,referencePipeline:'native-v3',referenceBodyPresentationVersion:1,prototypeContractVersions:{'archetype-1':'role-bound-v2'}}
 await assert.rejects(runReferenceWorkflow({...fixture,jobId:'retained-legacy',runModel:async input=>{
  const reply=referenceStageFixture(input)
  if(input.stage.startsWith('prototype-')){
   const value=JSON.parse(reply.response);value.prototypes[0].slots.find(slot=>slot.role==='body').style={...editorial};reply.response=JSON.stringify(value)
  }
  return reply
 }}),/编辑式正文/)
})
