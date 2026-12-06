import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proveAbortedReview } from './aborted-review-proof.mjs'
const attemptId='11111111-1111-1111-1111-111111111111',projectId='22222222-2222-2222-2222-222222222222',candidateHash='a'.repeat(64),taskId='sample-1'
const route={provider:'example',model:'x'}
function fixture(){
 let seq=0
 const e=(type,data)=>({type,seq:seq++,time:200,data})
 return [
  {type:'session',version:4,id:'section-review-'+attemptId,cwd:'/x/'+projectId+'/section-agents/'+attemptId},
  e('turn/start',{turn:1}),
  e('user/message',{role:'user',source:{kind:'user'},content:[{type:'text',text:JSON.stringify({taskId,candidateHash})}]}),
  e('request/header',{}),e('section/model-call',route),e('request/header',{}),e('section/model-call',route),
  e('assistant/message',{turn:1,interrupted:true,message:{content:[{type:'reasoning'}]}}),
  e('turn/end',{turn:1,reason:{kind:'aborted'}})]
}
const run=a=>proveAbortedReview({raw:Buffer.from(a.map(x=>JSON.stringify(x)).join('\n')),projectId,attemptId,taskId,candidateHash,
 privateRoot:'/x',policyRoutes:[{runtimeProvider:route.provider,model:route.model}]})
test('binds an aborted case without granting any new review',()=>{const p=run(fixture());assert.equal(p.outcome,'aborted_without_verdict');assert.equal(p.dispatchCount,2);assert.equal(p.accounting,'uncertain');assert.equal(p.authorization,'none')})
for(const [k,mutate] of Object.entries({
 'wrong workspace':a=>a[0].cwd='/other',
 'bad ordinal':a=>a[5].seq=999,
 'wrong route':a=>a[6].data={provider:'other',model:'x'},
 'missing bound candidate':a=>a[2].data.content=[{type:'text',text:'nothing'}],
 'terminal completed':a=>a.at(-1).data.reason.kind='completed',
 'aborted text verdict':a=>a[7].data.message.content=[{type:'text',text:'not a pass'}],
 'arbitrary calls':a=>a[5].type='tool/call',
})) test(k,()=>{const a=fixture();mutate(a);assert.equal(run(a),null)})
