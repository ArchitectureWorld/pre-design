import test from 'node:test'
import assert from 'node:assert/strict'
import {bindGapReferentLineage} from '../src/gap-referent-lineage.mjs'
const h=x=>x.repeat(64),options={projectId:'project',headId:'next',taskId:'one'}
function fixture(){
 const f={projectId:'project',ownerId:'owner',outlineVersion:6,outlineInputHash:h('7'),inputFingerprint:h('9'),planHash:h('a'),policySnapshot:{revision:3},dossierHash:h('b'),taskSpec:{id:'one'},dependencies:[],taskId:'one',candidateId:'study',reviewId:'audit',revision:2,reviewCount:3,researchCount:3,feedback:['one exact issue'],sourceOnly:true,researchOnly:true,policyResearch:false,publicResearch:false,generatePresentation:false,kind:'workflow',runStatus:'partial',jobStatus:'partial',state:'blocked',blockReason:'retry_limit',authorizedRevision:null}
 return [{...f,id:'next',parentId:'root',payloadParentId:'root',parentContractHash:h('d'),continuationId:null,contractHash:h('c'),inputHash:h('1'),localTaskAttemptCount:0,sequence:2},
 {...f,id:'root',parentId:null,payloadParentId:null,continuationId:'next',contractHash:h('d'),inputHash:h('2'),localTaskAttemptCount:6,sequence:1}]
}
test('pinned research change for another task may change the input hash but not the selected evidence',()=>{
 const a=fixture();assert.equal(bindGapReferentLineage(a,options)?.ancestorId,'root')
 const [head]=a;head.continuationId='running-exact';assert.equal(bindGapReferentLineage(a,options),null)
 assert.equal(bindGapReferentLineage(a,{...options,successorId:'running-exact'})?.ancestorId,'root')
})
test('rejects stale input, cross-owner, altered policy, changed review or missing ancestors',()=>{
 for(const field of ['dossierHash','planHash','policySnapshot','ownerId','reviewId','taskSpec','feedback','outlineInputHash','inputFingerprint']){
  const a=fixture();a[1][field]='mutated';assert.equal(bindGapReferentLineage(a,options),null,field)
 }
 assert.equal(bindGapReferentLineage(fixture().slice(0,1),options),null)
})
test('rejects cycles, silent paid edits, changed counts and wrong direction',()=>{
 for(const [index,key,v] of [[0,'localTaskAttemptCount',1],[1,'localTaskAttemptCount',7],[1,'sequence',2],
  [1,'reviewCount',4],[0,'parentContractHash',h('2')],[1,'parentId','next'],[0,'publicResearch',true]]){
  const a=fixture();a[index][key]=v;assert.equal(bindGapReferentLineage(a,options),null,key)
 }
})

test('deadline inheritance accepts only one frozen timeout and untouched first candidate',()=>{
 const opts={...options,deadline:true},a=fixture().map((x,i)=>({...x,reviewCount:1,researchCount:1,revision:0,reviewId:null,feedback:[],
  blockReason:'uncertain',localTaskAttemptCount:i===0?0:2}))
 assert.equal(bindGapReferentLineage(a,opts)?.ancestorId,'root')
 for(const [i,key,v] of [[0,'reviewId','verdict'],[1,'localTaskAttemptCount',3],[0,'localTaskAttemptCount',1],[0,'feedback',['change']],[0,'reviewCount',2]]){
  const mutated=structuredClone(a);mutated[i][key]=v
  assert.equal(bindGapReferentLineage(mutated,opts),null,key)
 }
})
