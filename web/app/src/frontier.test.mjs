import test from 'node:test'
import assert from 'node:assert/strict'
import {planPristineAfterApproval as plan,frontierCopyIsExact as copy} from './frontier.mjs'
const approval={taskId:'anchor',position:0,state:'approved',signedApproval:true,candidateHash:'anchor-hash',dependencies:[]}
const approvedPeer={taskId:'peer',position:1,state:'approved',signedApproval:true,candidateHash:'peer-hash',dependencies:[]}
const pristine=(taskId,position,dependencies)=>({taskId,position,dependencies,state:'blocked',reason:'dependency',researchCount:0,reviewCount:0,revision:0,
 candidateId:null,reviewId:null,feedback:[],hasRepairMarker:false})
const failed={...pristine('previous',2,[]),reason:'retry_limit',researchCount:3,reviewCount:3,candidateId:'prior',reviewId:'review'}
const a=pristine('first',3,['anchor','peer']),b=pristine('second',4,['anchor']),c=pristine('wait',5,['anchor','previous']),d=pristine('later',6,['first'])
const rows=[approval,approvedPeer,failed,a,b,c,d],anchor={taskId:'anchor',verifiedIndependentResult:true,candidateHash:'anchor-hash'}
const input={rows,anchor,priorAttemptTaskIds:['anchor','peer','previous']}
test('only direct, entirely cleared, previously untouched tasks reopen while unrelated failures stay frozen',()=>{
 const scope=plan(input)
 assert.deepEqual(scope.taskIds,['first','second'])
 const next=rows.map(r=>scope.taskIds.includes(r.taskId)?{...r,state:'pending',reason:null}:r)
 assert.equal(copy(rows,next,scope),true)
 assert.equal(copy(rows,next.map(r=>r.taskId==='previous'?{...r,state:'pending',reason:null}:r),scope),false)
})
test('cannot use unsigned review, changed lineage, unrelated roots, partial peer release, previous or paused attempted scope',()=>{
 assert.equal(plan({...input,anchor:{...anchor,verifiedIndependentResult:false}}),null)
 assert.equal(plan({...input,anchor:{...anchor,candidateHash:'stale'}}),null)
 assert.equal(plan({...input,rows:[...rows,pristine('bad',9,['missing'])]}),null)
 assert.equal(plan({...input,rows:rows.map(r=>r.taskId==='previous'?{...r,state:'running'}:r)}),null)
 assert.deepEqual(plan({...input,priorAttemptTaskIds:[...input.priorAttemptTaskIds,'second']}).taskIds,['first'])
})
