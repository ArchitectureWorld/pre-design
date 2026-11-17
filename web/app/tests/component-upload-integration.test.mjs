import test from 'node:test'
import assert from 'node:assert/strict'
import {runReferenceWorkflow} from '../src/layout-library/reference-workflow.mjs'
import {workflowFixture,referenceStageFixture,sourceSha256} from './fixtures/reference-workflow.mjs'
const observation=()=>({source:{fileSha256:sourceSha256,pageNumber:1},components:[{id:'title',kind:'text',purpose:'title',rect:{x:.05,y:.05,w:.9,h:.15}},{id:'label',kind:'text',purpose:'label',rect:{x:.05,y:.3,w:.4,h:.2}},{id:'photo',kind:'image',rect:{x:.55,y:.3,w:.4,h:.5}}]})
const adaptation=()=>({styles:{title:{fontSize:40,lineHeight:1.2,color:'#222222'},label:{fontSize:22,lineHeight:1.2,color:'#222222'},image:{fit:'contain'}},maxTextCharacters:300,adjustments:{},decorations:[],componentStyles:{}})
function fixture(count=1){const f=workflowFixture(count);f.payload.referencePipeline='native-v3';f.payload.referenceComponentVersion=3;return f}
function model(calls){return async input=>{
 calls.push(input.stage)
 if(input.stage.startsWith('components-'))return {response:observation()}
 if(input.stage.startsWith('adapt-'))return {response:adaptation()}
 const result=referenceStageFixture(input)
 if(input.stage==='profile'){const p=JSON.parse(result.response);p.archetypes[0].roles=['title','text','image'];p.archetypes[0].capacity={images:1,bodyPoints:0,tableRows:0,textBlocks:1};result.response=p}
 return result
}}
test('new component flow observes then adapts into private reusable native candidate',async()=>{
 const calls=[],f=fixture(),r=await runReferenceWorkflow({...f,jobId:'test',runModel:model(calls)})
 assert.deepEqual(calls,['observe-1','components-1','profile','design-spec','adapt-1'])
 assert.equal(r.response.package.rights.shareAllowed,false);assert.equal(r.analysis.componentReviews[0].visualAcceptance,'pending')
 assert.equal(r.response.package.layouts[0].slots.filter(s=>s.role==='text').length,1)
 assert(r.response.package.source.limitations.some(s=>s.includes('待人工')))
})
test('v3 oversized input rejects before any model call',async()=>{
 const calls=[];await assert.rejects(runReferenceWorkflow({...fixture(7),jobId:'test',runModel:model(calls)}),e=>e.code==='REFERENCE_COMPONENT_PAGE_LIMIT');assert.deepEqual(calls,[])
})
test('forged component source stops before profile or adaptation',async()=>{
 const calls=[],run=model(calls);await assert.rejects(runReferenceWorkflow({...fixture(),jobId:'test',runModel:async x=>x.stage==='components-1'?{response:{...observation(),source:{fileSha256:'b'.repeat(64),pageNumber:1}}}:run(x)}))
 assert(!calls.includes('profile'))
})
test('cached component flow is validated and avoids all repeat model requests',async()=>{
 const cache=new Map(),stageCheckpoints={get:async k=>cache.get(k),put:async(k,v)=>cache.set(k,v)},calls=[]
 const options={...fixture(),jobId:'test',stageCheckpoints,runModel:model(calls)}
 await runReferenceWorkflow(options);calls.length=0
 const r=await runReferenceWorkflow(options);assert.equal(r.response.package.rights.shareAllowed,false);assert.deepEqual(calls,[])
})
