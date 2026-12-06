import test from 'node:test'
import assert from 'node:assert/strict'
import {readOutputLimitedReview,compactOutputLimitedReview} from './section-output-limit-retry.mjs'
const fixture={id:'job',policySnapshot:{revision:162},payload:{text:'frozen'},binding:{taskId:'outline-11-1',attemptId:'attempt',candidateId:'candidate',candidateHash:'a'.repeat(64),reviewCount:1,revision:0}}
test('read-only source selects one known paid max-tokens review and no speculative candidates',async()=>{
 let checked=false
 const db={async query(s,args){assert.deepEqual(args,['project','job','outline-11-1',3,null]);assert.match(s,/SECTION_MODEL_OUTPUT_LIMIT/);assert.match(s,/max-tokens/);assert.match(s,/NOT EXISTS/);assert.match(s,/continuation_id IS NOT DISTINCT FROM/);assert.match(s,/requestedPolicyRevision/);checked=true;return {rows:[fixture]}}}
 assert.deepEqual(await readOutputLimitedReview(db,'project','job','outline-11-1',3),fixture);assert.equal(checked,true)
 assert.equal(await readOutputLimitedReview({query:async()=>({rows:[]})},'project','job','outline-11-1',3),null)
 assert.equal(await readOutputLimitedReview({query:async()=>({rows:[fixture,fixture]})},'project','job','outline-11-1',3),null)
})
test('transport guidance caps redundant words without changing signed data or asking the reviewer to omit any finding',()=>{
 const packet='{"task":{"id":"outline-11-1"},"candidateHash":"abc","evidence":[1,2,3]}'
 const src='全部结论逐条核对。\n任务数据：'+packet
 const prompt=compactOutputLimitedReview(src)
 assert.equal(prompt.split('\n任务数据：')[1],packet)
 assert.match(prompt,/全部结论逐条核对/)
 assert.match(prompt,/issues/)
 assert.match(prompt,/不得遗漏/)
 assert.throws(()=>compactOutputLimitedReview('no bound data'))
})
test('editorial amendment cannot target a different source, more than one defect, or the summary',async()=>{
 const {bindOutputReviewAmendment}=await import('./section-output-limit-retry.mjs');
 const original='第62页的另一处情况';
 const row={taskId:'outline-11-1',candidate:{finding:{conclusions:[{text:'已证据支持，但'+original}] }},review:{issueDetails:[{target:'finding.conclusions[1]',original}]}};
 assert.equal(bindOutputReviewAmendment(row,{targets:[0],allowAnswer:false}),true);
 assert.equal(bindOutputReviewAmendment(row,{targets:[0],allowAnswer:true}),false);
 assert.equal(bindOutputReviewAmendment(row,{targets:[4],allowAnswer:false}),false);
 row.candidate.finding.conclusions.push({text:original});
 assert.equal(bindOutputReviewAmendment(row,{targets:[0],allowAnswer:false}),false);
});
test('an authorized proof revision uses direct evidence excerpts, not old wider summaries, without mutating the evidence ID',async()=>{
 const {quoteOnlyReviewPacket}=await import('./section-output-limit-retry.mjs')
 const data={evidence:[{index:32,kind:'content',locator:'第58页',summary:'还说第62页',quote:'第58页直接原句'},{index:53,kind:'content',locator:'第62页',quote:'实读第62页',summary:'原页'},{index:9,kind:'inference',summary:'待核注记'}],candidateHash:'unchanged'}
 const text=quoteOnlyReviewPacket('独立全过程审核\n任务数据：'+JSON.stringify(data))
 const decoded=JSON.parse(text.split('\n任务数据：')[1])
 assert.deepEqual(decoded.evidence.map(x=>x.index),[32,53,9])
 assert.equal(decoded.evidence[0].summary,'第58页直接原句')
 assert.equal(decoded.evidence[1].summary,'实读第62页')
 assert.equal(decoded.evidence[2].summary,'待核注记')
 assert.equal(decoded.candidateHash,'unchanged')
 assert.equal(data.evidence[0].summary,'还说第62页')
})
test('a native archival reply may drop only redundant file metadata when all values precisely match the registered original',async()=>{
 const {normalizeEchoedOriginalMetadata}=await import('./section-output-limit-retry.mjs')
 const file={sourceId:'id',name:'登记原件.pdf',sha256:'a'.repeat(64)}
 const m={materialId:file.sourceId,filename:file.name,contentHash:file.sha256,quote:'原句',pages:[60],index:9,kind:'content',summary:'概述'}
 const body={taskId:'outline',candidateHash:'b'.repeat(64),materials:[m],updates:[{index:3}]}
 const raw=JSON.stringify(body), projected=normalizeEchoedOriginalMetadata(raw,[file],JSON.parse)
 const output=JSON.parse(projected),{filename,contentHash,...remaining}=m
 assert.deepEqual(output,{...body,materials:[remaining]})
 for(const bad of [{...m,filename:'不匹配'},{...m,contentHash:'c'.repeat(64)},{...m,materialId:'other'}, {...m,addedField:1}]){
  const b=JSON.stringify({...body,materials:[bad]})
  assert.equal(normalizeEchoedOriginalMetadata(b,[file],JSON.parse),b)
 }
 assert.equal(normalizeEchoedOriginalMetadata(raw,[],JSON.parse),raw)
})
