import test from 'node:test'
import a from 'node:assert/strict'
import * as lib from '../src/native-transport.mjs'
const p={provider:'p',model:'a'},f={provider:'f',model:'b'},sessionId='section-review-unit'
const event=(route,seq)=>({...route,sessionId,seq})
const receipt={scope:'section-agent',role:'review',requestedRole:'vision',requestedPolicyRevision:4,attemptId:'unit',sessionId,outcome:'completed',turnOutcome:'completed',
 requestedRoute:p,actualRoute:f,parent:{status:'recorded',requests:[event(p,11),event(f,16)]},calls:[event(p,14),event(f,18),event(f,22),event(f,26)],
 turn:{start:{seq:4,turn:1},end:{seq:29,turn:1}}}
const proof={attemptId:'unit',sessionId,role:'review',policyRevision:4,nativeHistory:{searches:[],prunes:[],compactions:[],modelRetries:[
 {retryId:'bbdb41fb-2a2e-4e28-9b4d-014524436faf',retry:1,turn:1,step:1,failedSeq:19,retrySeq:20,startedSeq:21,nextCallSeq:22},
 {retryId:'bbdb41fb-2a2e-4e28-9b4d-014524436faf',retry:2,turn:1,step:1,failedSeq:23,retrySeq:24,startedSeq:25,nextCallSeq:26},
]}}
const policy={revision:4,routes:{vision:{primary:p,fallbacks:[f]}}}
const use=(o={})=>lib.verifiedFallbackTransport?.({receipt,proof,policy,attemptId:'unit',...o})
test('records two method selections and four actual calls without inventing more requests',()=>a.deepEqual(use(),{providerRequests:2,providerCalls:4,verifiedRetries:2}))
const withRetry=x=>({...proof,nativeHistory:{...proof.nativeHistory,modelRetries:x}})
const rs=proof.nativeHistory.modelRetries
for(const [label,opts] of Object.entries({
 missingProof:{proof:undefined},
 threeRoutes:{receipt:{...receipt,parent:{...receipt.parent,requests:[...receipt.parent.requests,event(f,24)]}}},
 rogueCall:{receipt:{...receipt,calls:[...receipt.calls.slice(0,2),event({...f,provider:'rogue'},22),event(f,26)]}},
 omittedRetry:{proof:withRetry([rs[0]])},
 noncontiguousTurn:{proof:withRetry([rs[0],{...rs[1],turn:2}])},
 brokenCallBinding:{proof:withRetry([rs[0],{...rs[1],nextCallSeq:25}])},
 leakedTools:{proof:{...proof,nativeHistory:{...proof.nativeHistory,searches:[{}]}}},
 policyChanged:{policy:{...policy,revision:5}},
}))test('refuses '+label,()=>a.equal(use(opts),null))
