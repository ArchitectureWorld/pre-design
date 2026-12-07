import test from 'node:test'
import assert from 'node:assert/strict'
import {allowsFrozenSourceAnswerAmendment as allow} from '../src/section-source-amendment.mjs'

const id='78a97c98-e195-4c7f-85dd-d6762eecdc46',other='3bcd797e-bba3-4df4-b020-138eab8e04db', hash='a'.repeat(64)
const prior={projectSourceOnly:true,sectionResearchOnly:true,policyResearch:false,baseRevision:0,sectionContractHash:hash}
const grant={answerSentences:true,consistency:true,taskId:'section-4',sourceRevision:2,sourceResearchCount:3,reviewAttemptId:id,
 sourceCandidateId:other,sourceCandidateHash:'b'.repeat(64),targets:[],allowAnswer:true,sourceMaterialIds:[id]}
test('accept only source-only authorized sentence scope on the same frozen contract',()=>{
 assert.equal(allow(prior,grant,hash),true)
 assert.equal(allow(prior,grant,'c'.repeat(64)),false)
 for(const change of [{projectSourceOnly:false},{sectionResearchOnly:false},{generatePresentation:true},
  {policyResearch:true},{automaticPublicResearch:true},{publicResearch:true},{baseRevision:'0'},{publicEvidence:['external']}])
  assert.equal(allow({...prior,...change},grant,hash),false)
})
test('no generic consistency exception, no reopening conclusions or external evidence',()=>{
 for(const change of [{answerSentences:undefined},{consistency:false},{allowAnswer:false},{sourceResearchCount:4},
  {sourceCandidateHash:'bad'},{targets:[0]},{gapTargets:[0]},{answerLine:0},{allowOriginalRead:true},{allowAppendGaps:true},
  {sourceMaterialIds:[id,other]},{reviewAttemptId:'bad'}])assert.equal(allow(prior,{...grant,...change},hash),false)
})

test('allow only the pinned one-way contract migration, never a generic prior hash',()=>{
 const from='5f8ac5b09c398fbfa267ad0506f02a651e31995dbaffb6291b378ddb7e458172'
 const to='8430d409e67c9362251c28c63485583c03698afba56fb0838802e3eba40dab24'
 assert.equal(allow({...prior,sectionContractHash:from},grant,to),true)
 assert.equal(allow({...prior,sectionContractHash:to},grant,from),false)
 assert.equal(allow({...prior,sectionContractHash:from},grant,'0'.repeat(64)),false)
 assert.equal(allow(prior,grant,to),false)
})
