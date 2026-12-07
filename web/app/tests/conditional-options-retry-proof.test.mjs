import test from 'node:test'
import assert from 'node:assert/strict'
import {oneConditionalResearchRetry as admit} from '../src/conditional-options-retry-proof.mjs'
const fixture=()=>{
 const taskId='options',headId='latest',previousHeadId='parent'
 const proof={kind:'source-only-conditional-options-v1',taskId,sourceHead:previousHeadId,openEdges:['verified']}
 const original={taskId,state:'blocked',reason:'dependency',revision:0,researchCount:0,reviewCount:0,candidateId:null,reviewId:null,dependencies:['verified','withheld']}
 const neighbor={taskId:'verified',state:'approved',candidateId:'immutable'}
 const id='11111111-2222-3333-4444-555555555555'
 const a={id,jobId:headId,taskId,role:'research',state:'failed',revision:0,result:null,failure:{code:'SECTION_CONDITIONAL_OPTIONS_INVALID',uncertain:false},
 receipt:{scope:'section-agent',role:'research',attemptId:id,sessionId:'section-research-'+id,turnOutcome:'completed',outcome:'completed'}}
 return {taskId,headId,previousHeadId,proof,oldGrant:{...proof,authorizedBy:'person'},before:[original,neighbor],
 after:[{...original,reason:'research_failed',dependencies:['verified'],researchCount:1},{...neighbor}],attempts:[a]}
}
test('pins one terminal output-contract failure without resetting paid research count',()=>{
 const f=fixture()
 assert.deepEqual(admit(f),{kind:'conditional-research-prompt-v2',previousHeadId:'parent',attemptId:f.attempts[0].id,expectedResearchCount:1})
})
test('does not reopen a second retry, different failure, source, sibling, receipt, or completed reviewer',()=>{
 for(const alter of [
  f=>{f.oldGrant.retry={}},f=>{f.proof={...f.proof,openEdges:['other']}},
  f=>{f.after[1].candidateId='different'},f=>{f.after[0].researchCount=0},f=>{f.after[0].reviewCount=1},
  f=>{f.attempts[0].failure.uncertain=true},f=>{f.attempts[0].receipt.attemptId='stale'},
  f=>{f.attempts[0].failure.code='OTHER'},f=>{f.attempts.push({role:'review'})}
 ]){const f=fixture();alter(f);assert.equal(admit(f),null)}
})
