import test from 'node:test'
import assert from 'node:assert/strict'
import {validateComponentObservation,auditComponentMapping} from '../src/layout-library/reference-components.mjs'
const sha='a'.repeat(64),source={fileSha256:sha,pageNumber:15},rect={x:0,y:0,w:0.2,h:0.2}
const fixture=()=>({source:{...source},components:[{id:'card-a',kind:'group',rect},{id:'heading-a',kind:'text',purpose:'heading',parentId:'card-a',rect},{id:'photo-a',kind:'image',parentId:'card-a',rect},{id:'photo-b',kind:'image',parentId:'card-a',rect}]})
test('observed groups retain each photo independently and never grant native editability or sharing',()=>{
 const value=validateComponentObservation(fixture(),[source]);assert.equal(value.components.filter(x=>x.kind==='image').length,2)
 assert.equal(value.evidenceKind,'image');assert.equal(value.editability,'unknown');assert.equal(value.shareAllowed,false)
})
test('rejects invented pages, component identities, cyclic groups and out-of-bounds geometry',()=>{
 for(const change of [x=>x.source.pageNumber=14,x=>x.components[2].id='photo-b',x=>x.components[0].parentId='card-a',x=>x.components[2].rect={x:0.9,y:0,w:0.2,h:0.2},x=>x.components[1].text='private source copy']){
  const x=fixture();change(x);assert.throws(()=>validateComponentObservation(x,[source]),e=>e.code==='REFERENCE_COMPONENT_INVALID')
 }
})
test('mapping audits missing source components instead of silently merging two photos into one slot',()=>{
 const observation=validateComponentObservation(fixture(),[source]),slots=[{id:'heading',role:'text'},{id:'image',role:'image'}]
 const mapping=[{componentId:'heading-a',slotIds:['heading']},{componentId:'photo-a',slotIds:['image']}]
 const audit=auditComponentMapping(observation,slots,mapping)
 assert.deepEqual(audit.unmapped,['photo-b']);assert.equal(audit.complete,false);assert.equal(audit.visualAcceptance,'pending')
 assert.throws(()=>auditComponentMapping(observation,slots,[...mapping,{componentId:'photo-b',slotIds:['image']}]),e=>e.code==='REFERENCE_COMPONENT_MAPPING_INVALID')
 assert.throws(()=>auditComponentMapping(observation,slots,[{componentId:'heading-a',slotIds:['image']}]))
})
