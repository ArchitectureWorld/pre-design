import test from 'node:test'
import assert from 'node:assert/strict'
import {planClosureSuccessor} from '../src/successor-frontier.mjs'
const hash='a'.repeat(64), rev=2, scope={inputHash:hash,planHash:'b'.repeat(64),outlineVersion:5,policyRevision:7,sourceOnly:true,projectId:'fixture',actorId:'owner'}
const yes=(taskId,position,dependencies=[],didApproveNow=false)=>({taskId,position,dependencies,state:'approved',reason:null,candidateHash:hash,signedApproval:true,nativeApprovalInHead:didApproveNow})
const wait=(taskId,position,dependencies)=>({taskId,position,dependencies,state:'blocked',reason:'dependency',revision:0,researchCount:0,reviewCount:0,candidateId:null,reviewId:null,feedback:[],hasRepairMarker:false})
const input={current:{...scope,id:'second',status:'partial',latest:true,resumeFrom:'first',closure:{kind:'independently-approved-pristine-frontier-v1',taskIds:['new'],authorizedBy:'owner'}},
 parent:{...scope,id:'first',continuationId:'second'},rows:[yes('old',0),yes('new',1,['old'],true),wait('release',2,['old','new']),wait('not-ready',3,['release']),{...wait('rejected',4,['new']),reason:'review_failed'},{...wait('unrelated',5,['old'])}],priorAttemptTaskIds:['old','new']};
test('start only directly unlocked untouched child, even when another failed case exists',()=>{
 const plan=planClosureSuccessor(input);assert.deepEqual(plan.taskIds,['release']);assert.equal(plan.anchorTaskId,'new');
});
test('reject stale, different lineage, bad approvals, former attempts, unsafe notes and copy growth',()=>{
 for(const mutate of [
  x=>x.current.latest=false,x=>x.current.projectId='alien',x=>x.parent.planHash='c'.repeat(64),
  x=>x.current.policyRevision++,x=>x.current.sourceOnly=false,x=>x.current.closure.authorizedBy='other',
  x=>x.rows[1].nativeApprovalInHead=false,x=>x.rows[0].signedApproval=false,
  x=>x.priorAttemptTaskIds.push('release'),x=>x.rows[2].feedback=['Needs new raw evidence'],
  x=>x.rows[2].hasRepairMarker=true,x=>x.rows[2].reviewCount=1,x=>x.rows[2].dependencies.push('rejected'),
  x=>x.rows.unshift({...x.rows[2]}),x=>x.rows[2].dependencies.push('release'),
 ]){const x=structuredClone(input);mutate(x);assert.equal(planClosureSuccessor(x),null)}
});
