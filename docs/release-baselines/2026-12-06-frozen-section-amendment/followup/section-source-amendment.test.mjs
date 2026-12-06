import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {allowsMixedFrozenSectionAmendment as pass} from './section-source-amendment.mjs'
const contract='e'.repeat(64)
const prior={projectSourceOnly:true,sectionResearchOnly:true,policyResearch:false,sectionContractHash:contract}
const uuid='11111111-4444-4444-8444-444444444444'
const g={taskId:'fixture',reviewAttemptId:uuid,sourceCandidateId:uuid,sourceCandidateHash:'a'.repeat(64),sourceRevision:1,
  targets:[18],gapTargets:[0],sourceMaterialIds:[uuid],allowAnswer:false}
test('one bound conclusion and gap with existing material passes',()=>assert.equal(pass(prior,g,contract),true))
for(const bad of [
  {allowOriginalRead:true},{allowAnswer:true},{allowAppendGaps:true},{answerLines:[0]},{consistency:true},
  {mode:'unrelated-mode'},{sourceCandidateHash:'incorrect'},{sourceCandidateId:undefined},{reviewAttemptId:undefined},
  {targets:[0,1,2]},{gapTargets:[0,0]},{gapTargets:[0,1],targets:[0,1]},{sourceMaterialIds:[uuid,uuid]},{sourceMaterialIds:[]}
])test('rejects '+JSON.stringify(bad),()=>assert.equal(pass(prior,{...g,...bad},contract),false))
for(const bad of [{projectSourceOnly:false},{sectionResearchOnly:false},{generatePresentation:true},{publicResearch:true},
  {automaticPublicResearch:true},{policyResearch:true},{publicEvidence:[{}]},{sectionContractHash:'f'.repeat(64)}]){
  test('rejects scope: '+JSON.stringify(bad),()=>assert.equal(pass({...prior,...bad},g,contract),false))
}
test('released integration keeps existing provenance and downstream contract guards',()=>{
  const s=readFileSync(new URL('./server.after.mjs',import.meta.url),'utf8')
  const before=s.indexOf('await authorizedSectionReviewRevisionSource')
  const gate=s.indexOf('!allowsMixedFrozenSectionAmendment')
  const after=s.indexOf('prior.inputFingerprint!==body.inputFingerprint',gate)
  assert.ok(before>0&&before<gate&&gate<after)
  assert.ok(s.includes('!isDeepStrictEqual(policy,sourcePolicy)'))
})
const msg2='22222222-4444-4444-8444-444444444444'
const msg3='33333333-4444-4444-8444-444444444444'
const prev={...prior,sectionRecovery:{jobId:uuid,contractHash:contract,authorizedReviewRevision:{...g,authorizedBy:'operator'}}}
const next={...g,targets:[38],sourceResearchCount:4,sourceCandidateId:msg2,reviewAttemptId:msg3,sourceRevision:2}
delete next.gapTargets
test('one sibling conclusion after an exact mixed amendment',()=>assert.equal(pass(prev,next,contract),true))
for(const bad of [{sourceResearchCount:5},{targets:[18]},{targets:[1,2]},{sourceCandidateId:uuid},{reviewAttemptId:uuid},
  {allowOriginalRead:true},{sourceMaterialIds:[msg2]},{sourceRevision:3},{gapTargets:[0]}]){
  test('blocked followup '+JSON.stringify(bad),()=>assert.equal(pass(prev,{...next,...bad},contract),false))
}
test('no follow-up if prior is absent or unverifiable',()=>{
  assert.equal(pass(prior,next,contract),false)
  assert.equal(pass({...prev,sectionRecovery:{...prev.sectionRecovery,contractHash:'f'.repeat(64)}},next,contract),false)
})
