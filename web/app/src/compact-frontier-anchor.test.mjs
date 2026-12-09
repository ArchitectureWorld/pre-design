import test from 'node:test'
import assert from 'node:assert/strict'
import {proveCompactFrontierAnchor} from './compact-frontier-anchor.mjs'
const hash='a'.repeat(64),p=162,taskId='t',job='child',parent='parent',owner='u'
const grant={taskId,ownerId:owner,headJobId:parent,sourceJobId:'old',attemptId:'old-research',policyRevision:p}
const task={taskId,state:'approved',revision:0,researchCount:2,reviewCount:1,candidateId:'c',reviewId:'r',candidateHash:hash,signedApproval:true}
const make=(id,role,result,startedAt,finishedAt)=>({id,jobId:job,taskId,role,state:'saved',revision:0,startedAt,finishedAt,result,
 receipt:{scope:'section-agent',role,attemptId:id,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:p,outcome:'completed',turnOutcome:'completed',parent:{status:'recorded',requests:[{}]},calls:[{}]}})
const c=make('c','research',{finding:{taskId},candidateHash:hash},'2026-01-01T00:01:00Z','2026-01-01T00:02:00Z')
const r=make('r','review',{taskId,candidateHash:hash,decision:'pass',modelDecision:'pass'},'2026-01-01T00:03:00Z','2026-01-01T00:04:00Z')
const input={grant:{...grant,authorizedBy:owner},prior:grant,task,policy:p,headId:job,parentId:parent,attempts:[c,r],localAttemptIds:['c','r']}
test('approved compact two-role result yields one independently verified anchor',()=>assert.deepEqual(proveCompactFrontierAnchor(input),{taskId,candidateHash:hash,verifiedIndependentResult:true}))
test('wrong policy, pending result, different candidate, nonterminal source, or unrelated attempt denies',()=>{
 for(const patch of [{policy:163},{task:{...task,signedApproval:false}},{prior:null},{grant:{...input.grant,authorizedBy:'foreign'}},
  {localAttemptIds:['c','r','extra']},{attempts:[c,{...r,result:{...r.result,candidateHash:'b'.repeat(64)}}]},
  {attempts:[c,{...r,startedAt:'2026-01-01T00:01:30Z'}]},{attempts:[c,{...r,receipt:{...r.receipt,calls:[]}}]}])assert.equal(proveCompactFrontierAnchor({...input,...patch}),null)
})
test('stock normalization may remove redundant candidate identity after independent validation',()=>{
 const {taskId,candidateHash,...normalized}=r.result
 assert.equal(proveCompactFrontierAnchor({...input,attempts:[c,{...r,result:normalized}]}).taskId,task.taskId)
})
