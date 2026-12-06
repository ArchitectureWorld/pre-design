import test from 'node:test'
import assert from 'node:assert/strict'
import {acceptDeckDesign,compareDesignedPages} from '../src/layout-library/reference-deck-designer.mjs'

const plan=(pageNumber,size)=>({pageNumber,fileSha256:'a'.repeat(64),sourceCanvas:{width:1600,height:900},background:'#ffffff',ink:'#222222',elements:[
 {kind:'title',rect:[.05,.06,.75,.18],size},{kind:'image',rect:[.06,.29,.88,.55]},{kind:'caption',rect:[.06,.88,.70,.06],size:22},
]})
test('the deck design roster covers each observed page exactly once',()=>{
 const pages=[plan(1,120),plan(2,52)]
 const family={id:'narrative',composition:'流线由左上向右下',whitespace:'标题与图块之间留独立间距',typography:'主标题随角色变化，小字稳定',imageTreatment:'图片贴合主栅格',sourcePages:[1]}
 const deck={palette:['#ffffff','#222222'],rhythm:'封面大尺度，内页用较紧凑的结构',families:[family],roster:[{pageNumber:1,familyId:'narrative'},{pageNumber:2,familyId:'narrative'}]}
 assert.equal(acceptDeckDesign(deck,pages).roster.length,2)
 assert.throws(()=>acceptDeckDesign({...deck,roster:deck.roster.slice(0,1)},pages),{code:'REFERENCE_DECK_DESIGN_INVALID'})
})
test('review detects spacing, image composition and typographic hierarchy rather than only overflow',()=>{
 const a=plan(1,130),b=plan(1,45)
 b.elements[1].rect=[.55,.2,.37,.4]
 b.elements[2].size=70
 const result=compareDesignedPages([a],[b])
 assert.equal(result.pages[0].layoutId,'ref-page-1')
 assert.equal(result.pages[0].composition.status,'review')
 assert.equal(result.pages[0].whitespace.status,'review')
 assert.equal(result.pages[0].typography.status,'review')
 assert.equal(result.pages[0].hierarchy.status,'review')
})

test('V14 runs learning and designer before rendering, retaining independent audit of the original',async()=>{
 const {runReferenceWorkflow}=await import('../src/layout-library/reference-workflow.mjs')
 const {workflowFixture,sourceSha256}=await import('./fixtures/reference-workflow.mjs')
 const fixture=workflowFixture(1)
 fixture.payload.referenceFiles[0].pageCount=1
 const {PNG}=await import('./fixtures/composition.mjs')
 Object.assign(fixture.images[0],{width:1600,height:900,data:PNG.split(',')[1]})
 const orig=plan(1,105)
 const modelPlan=({...orig,imageIndex:1})
 delete modelPlan.fileSha256;delete modelPlan.pageNumber;delete modelPlan.sourceCanvas
 const deck={palette:['#ffffff','#222222'],rhythm:'第一行标题大，阅读顺序向下',families:[{id:'focal',composition:'上题下图',whitespace:'上下区域保持空带',typography:'标题突出、图注缩小',imageTreatment:'图块水平展开',sourcePages:[1]}],roster:[{pageNumber:1,familyId:'focal'}]}
 const calls=[]
 const run=await runReferenceWorkflow({...fixture,payload:{...fixture.payload,referencePipeline:'native-v3',referencePageLayoutVersion:1},jobId:'ppt-master-led',policy:{revision:1,routes:{parent:{primary:{provider:'fixture',model:'text'}},text:{primary:{provider:'fixture',model:'author'}},vision:{primary:{provider:'fixture',model:'vision'}}}},
  runModel:async input=>{
   calls.push(input.stage)
   let raw=input.stage==='deck-learn'?deck:{pages:[structuredClone(modelPlan)]}
   if(input.stage.startsWith('template-designer')){
    assert.equal(input.policy.routes.parent.primary.model,'author')
    assert.match(input.prompt,/Template Designer/)
    assert.match(input.prompt,/上题下图/)
    raw={pages:[{imageIndex:1,decision:'用较小字号给左上标题留空',adjust:[{element:1,size:55}]}]}
   }
   return {response:JSON.stringify(raw)}
  }})
 assert.deepEqual(calls,['page-layout-1','deck-learn','template-designer-1'])
 assert.equal(run.analysis.pageLayouts[0].fileSha256,sourceSha256)
 assert.equal(run.analysis.visualAudit.pages[0].typography.status,'matched')
 assert.equal(run.analysis.visualAudit.pages[0].tracking.status,'unmeasurable')
 assert(Math.abs(run.response.package.layouts[0].slots.find(s=>s.role==='title').style.fontSize/run.response.package.canvas.height*1000-105)<.1)
})
