import test from 'node:test'
import assert from 'node:assert/strict'
import {profileFixture,workflowFixture,observationFixture} from './fixtures/reference-workflow.mjs'
import {validateProfileCapacityRoles} from '../src/layout-library/reference-profile.mjs'
import {runReferenceWorkflow} from '../src/layout-library/reference-workflow.mjs'
test('positive declared capacities require the corresponding real content role',()=>{
 for(const [role,field,value]of [['body','bodyPoints',2],['image','images',1],['table','tableRows',17],['text','textBlocks',3]]){
  const p=profileFixture(),a=p.archetypes[0];a.roles=a.roles.filter(r=>r!==role);a.capacity[field]=value
  assert.throws(()=>validateProfileCapacityRoles(p),e=>e.code==='REFERENCE_PROFILE_CAPACITY_INVALID'&&e.details.field===field)
 }
 assert.doesNotThrow(()=>validateProfileCapacityRoles(profileFixture()))
})
test('text role cannot leave independent text capacity unspecified',()=>{
 const p=profileFixture();p.archetypes[0].roles.push('text');assert.throws(()=>validateProfileCapacityRoles(p))
 p.archetypes[0].capacity.textBlocks=2;assert.doesNotThrow(()=>validateProfileCapacityRoles(p))
})
test('component v2 rejects the actual chapter contradiction before any coverage/spec/prototype call; v1 stays compatible',async()=>{
 for(const version of [1,2]){
  const f=workflowFixture(),calls=[],p=profileFixture();p.archetypes[0].roles=p.archetypes[0].roles.filter(r=>r!=='body');p.archetypes[0].capacity.bodyPoints=2
  Object.assign(f.payload,{referencePipeline:'native-v3',referenceComponentVersion:version})
  await assert.rejects(runReferenceWorkflow({jobId:'capacity-gate',...f,runModel:async input=>{
   calls.push(input.stage)
   if(input.stage.startsWith('observe-'))return{response:observationFixture(input.images)}
   if(input.stage==='profile')return{response:p}
   throw Object.assign(Error('stop test after accepted profile'),{code:'TEST_PROFILE_ACCEPTED'})
  }}),e=>e.code===(version===2?'REFERENCE_PROFILE_CAPACITY_INVALID':'TEST_PROFILE_ACCEPTED'))
  assert.deepEqual(calls,version===2?['observe-1','observe-2','profile']:['observe-1','observe-2','profile','design-spec'])
 }
})
