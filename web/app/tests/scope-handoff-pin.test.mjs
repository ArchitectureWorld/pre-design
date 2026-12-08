import test from 'node:test'
import assert from 'node:assert/strict'
import {pinSpatialQualificationHandoff,isZeroCallSourceHandoffFailure,spatialQualification,historicalQualification,pinHistoricalRetryHandoff,qualificationPreflightEligible} from '../src/scope-handoff-pin.mjs'
function sourceAndJob(){
 const source={jobId:'source',projectId:'p',ownerId:'owner',jobStatus:'completed',status:'completed',
  payload:{sectionContractHash:'a'.repeat(64),inputFingerprint:'confirmed',outlineInputHash:'inputs',outlineVersion:2,
   projectSourceOnly:true,sectionResearchOnly:true,researchPlan:{skillHash:'b'.repeat(64),tasks:[{id:'t'}]}}};
 const job={project_id:'p',owner_id:'owner',payload:{...structuredClone(source.payload),approvedSourceJobId:'source',
  qualification:{targets:[{separateSpatialRoles:true}]}}};
 job.payload.researchPlan.skillHash='c'.repeat(64);
 return {job,source};
}
test('pins the stored historical research hash for an explicit scoped writer only',()=>{
 const {job,source}=sourceAndJob();let h=pinSpatialQualificationHandoff(job,source);
 assert.equal(h.contract,source.payload.sectionContractHash);
 assert.deepEqual(h.job.payload.researchPlan,source.payload.researchPlan);
 assert.notEqual(job.payload.researchPlan.skillHash,h.job.payload.researchPlan.skillHash);
 job.payload.qualification.targets=[{requiredPeriod:'2020年'}];
 assert.equal(spatialQualification(job.payload),false);
 assert.equal(pinSpatialQualificationHandoff(job,source),null);
});
test('rejects cross-project, nonterminal, outline or semantic plan drift',()=>{
 for(const alter of [
  (j,s)=>s.projectId='q',(j,s)=>s.ownerId='other',(j,s)=>s.status='partial',(j,s)=>s.jobStatus='queued',
  (j,s)=>j.payload.outlineInputHash='different',(j,s)=>j.payload.inputFingerprint='different',
  (j,s)=>j.payload.researchPlan.tasks.push({id:'extra'}),(j,s)=>s.payload.sectionContractHash='forged',
 ]){
  const {job,source}=sourceAndJob();alter(job,source);assert.equal(pinSpatialQualificationHandoff(job,source),null);
 }
});
test('only the exact source handoff failure with no recorded calls is retryable',()=>{
 const row={status:'failed',error:'同一项目的资料、已确认章节或独立审核回执不匹配，未启动新的研究。',
  execution_metadata:{usage:null,parent:{status:'not_recorded',requests:[]},executions:[],images:[],search:[]}};
 assert.equal(isZeroCallSourceHandoffFailure(row),true);
 for(const alter of [
  r=>r.error='超时',r=>delete r.execution_metadata,r=>r.execution_metadata.usage={},r=>r.execution_metadata.executions=[{}],
  r=>r.execution_metadata.parent.requests.push({}),r=>r.execution_metadata.images=[{}],r=>r.status='completed',
 ]){
  const mutated=structuredClone(row);alter(mutated);assert.equal(isZeroCallSourceHandoffFailure(mutated),false);
 }
});

test('historical retry pins the same original evidence plan; normal jobs do not get a new exception',()=>{
 const {job,source}=sourceAndJob()
 job.payload.qualification.targets=[{requiredPeriod:'2020年'}]
 assert.ok(historicalQualification(job.payload));assert.ok(qualificationPreflightEligible(job.payload))
 assert.equal(pinHistoricalRetryHandoff(job,source),null)
 job.payload.qualificationPreflightRetryOf='old'
 const p=pinHistoricalRetryHandoff(job,source);assert.equal(p.contract,source.payload.sectionContractHash)
 assert.deepEqual(p.job.payload.researchPlan,source.payload.researchPlan)
 job.payload.researchPlan.tasks[0].id='changed'
 assert.equal(pinHistoricalRetryHandoff(job,source),null)
})
test('historical retry rejects mixed selector, wrong owner, stale input and nonterminal work',()=>{
 for(const drift of [(j,s)=>s.ownerId='other',(j,s)=>s.payload.inputFingerprint='other',(j,s)=>s.status='partial',
 (j,s)=>j.payload.qualification.targets.push({separateSpatialRoles:true}),(j,s)=>j.payload.qualification.targets[0].requiredPeriod='2020',
 (j,s)=>s.payload.projectSourceOnly=false,(j,s)=>j.payload.outlineVersion=3]){
  const {job,source}=sourceAndJob()
  job.payload.qualification={targets:[{requiredPeriod:'2020年'}]};job.payload.qualificationPreflightRetryOf='old'
  drift(job,source);assert.equal(pinHistoricalRetryHandoff(job,source),null)
 }
})

test('native handoff uses the old digest only on the certified retry and never ignores outline or policy',async()=>{
 const {readProjectSourceHandoff}=await import('../src/native-handoff.mjs')
 const {job,source}=sourceAndJob()
 job.payload.qualification={targets:[{requiredPeriod:'2020年'}]}
 job.policy_snapshot={revision:162};source.outlineVersion=2;source.policyRevision=162;source.inputHash='signed'
 const props={job,outline:{version:2,draft:{evidence:[]}},getRun:async()=>source,getApproved:async()=>[{taskId:'t'}],
 tasks:p=>p.tasks,hash:(j,contract)=>contract===source.payload.sectionContractHash&&j.payload.researchPlan.skillHash===source.payload.researchPlan.skillHash?'signed':'other',
 handoff:()=>({runJobId:'source',findings:[{}],evidence:[],webReads:[],completion:'completed'})}
 await assert.rejects(readProjectSourceHandoff(props),{code:'SOURCE_ONLY_HANDOFF'})
 job.payload.qualificationPreflightRetryOf='old'
 assert.equal((await readProjectSourceHandoff(props)).runJobId,'source')
 source.policyRevision=161
 await assert.rejects(readProjectSourceHandoff(props),{code:'SOURCE_ONLY_HANDOFF'})
})
