import test from 'node:test'
import assert from 'node:assert/strict'
import {pinSpatialQualificationHandoff,isZeroCallSourceHandoffFailure,spatialQualification} from '../src/scope-handoff-pin.mjs'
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
