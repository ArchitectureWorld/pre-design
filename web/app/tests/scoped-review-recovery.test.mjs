import test from 'node:test'
import a from 'node:assert/strict'
import * as lib from '../src/scoped-review-recovery.mjs'
import {createHash} from 'node:crypto'
const digest=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex')
const primary={provider:'p1',model:'m1'},fallback={provider:'p2',model:'m2'}
const finding={taskId:'outline-1',answer:'记录时点待核'},evidence=[{kind:'content',quote:'证据',snapshot:{private:true}}]
const cb={finding,evidence},candidate={...cb,candidateHash:digest(cb)}
const grant={kind:'signed-source-projection-v1',taskId:finding.taskId,sourceRevision:1,sourceResearchCount:2,sourceReviewCount:3,policyRevision:7,projectionHash:digest('projection'),correctedCandidateHash:candidate.candidateHash}
const id='review1',j='old1',sessionId='section-review-'+id
const [q1,c1,q2,c2]=[primary,primary,fallback,fallback].map((x,i)=>({...x,seq:i+10,sessionId}))
const r={scope:'section-agent',role:'review',requestedRole:'vision',outcome:'completed',turnOutcome:'completed',attemptId:id,sessionId,requestedPolicyRevision:7,requestedRoute:primary,actualRoute:fallback,parent:{requests:[q1,q2]},calls:[c1,c2]}
const response=JSON.stringify({taskId:grant.taskId,candidateHash:candidate.candidateHash,decision:'revise',issues:['待核条款']})
const prompt='正式任务\n任务数据：'+JSON.stringify({task:{id:grant.taskId},finding,candidateHash:candidate.candidateHash,evidence:[{index:0,kind:'content',quote:'证据'}],feedback:[]})
const proof={role:'review',attemptId:id,sessionId,projectId:'proj',policyRevision:7,transcriptHash:digest('log'),promptHash:digest(prompt),responseHash:digest(response)}
const archive={response,prompt,proof,execution:r,materialReads:[],webReads:[]}
const state={jobStatus:'partial',runStatus:'partial',state:'blocked',blockReason:'review_failed',taskId:grant.taskId,revision:2,researchCount:2,reviewCount:4,jobId:j}
const attempt={id,jobId:j,role:'review',state:'failed',revision:2,result:null,receipt:r,failure:{code:'SECTION_REPLAY_UNAVAILABLE',message:'原模型请求、实际调用或回合边界与平台留存收执不一致。',uncertain:false,promptHash:proof.promptHash,responseHash:proof.responseHash}}
const v={decision:'revise',modelDecision:'revise',issues:['待核条款'],modelIssues:['待核条款']}
const candidateReceipt={scope:'signed-original-source-projection',candidateHash:candidate.candidateHash,projectionHash:grant.projectionHash,modelRequests:0}
const input={state,grant,attempt,archive,policy:{revision:7,routes:{vision:{primary,fallbacks:[fallback]}}},projectId:'proj',candidate,candidateReceipt,evidence,digest,strictEnvelope:x=>x,normalize:()=>v,checkConflict:()=>false}
const use=(o={})=>lib.verifyScopedReviewRecovery?.({...input,...o})
test('restore a signed revise only, reuse already-completed requests, exact original identity',()=>{
 const value=use();a.deepEqual(value?.verdict,v);a.equal(value?.modelRequests,0);a.equal(value?.sourceAttemptId,id);a.equal(value?.nativeRequests,2)
})
for(const [name,over] of Object.entries({
 'wrong live or superseded job':{state:{...state,jobStatus:'running'}},
 'candidate altered':{candidate:{...candidate,finding:{...finding,answer:'已核实'}}},
 'wrong candidate projection':{candidateReceipt:{...candidateReceipt,projectionHash:digest('different')}},
 'outside original review budget':{state:{...state,reviewCount:5}},
 'receipt failure hash changed':{attempt:{...attempt,failure:{...attempt.failure,responseHash:digest('different')}}},
 'unbound binary':{archive:{...archive,proof:{...proof,projectId:'another'}}},
 'unexpected web lookup':{archive:{...archive,webReads:[{}]}},
 'platform override':{normalize:()=>({...v,platformGate:'different'})},
 'business conflict':{checkConflict:()=>true},
 'no implicit pass lane':{normalize:()=>({...v,decision:'pass',modelDecision:'pass'})},
})) test('refuses '+name,()=>a.equal(use(over),null))
