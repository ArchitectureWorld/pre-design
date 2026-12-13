import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {firstOrdinaryReview, addTimeWindowReviewInstructions} from '../src/first-review-time-window.mjs';
const task={revision:0,review_count:0,spec:{}};
const run={resume_from:null};
const claim={role:'review',initialIndependentReview:true,spec:{id:'chapter-2-1'},feedback:[]};
const base='普通审查提示。\\n'.replace('\\n','\n')+'\n任务数据：'+JSON.stringify({candidateHash:'unchanged',evidence:[{index:2,quote:'某地 2014—2019 年观测。'}],finding:{text:'原文中的保留空格  。'}});
const next=(c=claim,p={},prompt=base)=>addTimeWindowReviewInstructions(prompt,c,p);
test('only native first ordinary review is flagged',()=>assert.equal(firstOrdinaryReview('review',task,run),true));
for(const [name,r,t,u] of [
 ['research','research',task,run],['later review','review',{...task,review_count:1},run],['revision','review',{...task,revision:1},run],
 ['inherited job','review',task,{resume_from:'prior-run'}],['missing lineage','review',task,{}],['missing count','review',{revision:0,spec:{}},run],
 ['published','review',{...task,spec:{publishedSection:{id:'p'}}},run],['alternate rule','review',{...task,spec:{independentSourceRule:'special'}},run]
])test(name,()=>assert.equal(firstOrdinaryReview(r,t,u),false));
for(const [name,c,p] of [
 ['research prompt', {...claim,role:'research'},{}],['missing proof',{...claim,initialIndependentReview:undefined},{}],
 ['replay', {...claim,replayOnly:true},{}],['old feedback',{...claim,feedback:['old issue']},{}],
 ['recovery',claim,{sectionRecovery:{jobId:'prior'}}],['scoped review',claim,{scopedResearch:{}}],
 ['published mode',claim,{publishedReview:true}],['resume',claim,{resumeSectionRunJobId:'prior'}]
])test(name,()=>assert.equal(next(c,p),base));
test('does not change immutable task JSON or evidence indexes, only prefix',()=>{
 const amended=next();
 assert.notEqual(amended,base);
 assert.equal(amended.split('\n任务数据：')[1],base.split('\n任务数据：')[1]);
 assert.match(amended,/发表|成文/);assert.match(amended,/统计时段/);assert.match(amended,/不.*猜/);assert.match(amended,/条件/);
 assert.doesNotMatch(amended,/少潭河|2014—2019.*年度/);
});
test('skip unknown framing or duplicate delimiter',()=>{
 assert.equal(next(claim,{},'legacy'), 'legacy');
 assert.equal(next(claim,{},base+'\n任务数据：{}'), base+'\n任务数据：{}');
});

test('worker changes only the final ordinary paid invoke',()=>{
 const src=readFileSync(new URL('../src/section-agents.mjs',import.meta.url),'utf8');
 assert.equal(src.split('prompt=addTimeWindowReviewInstructions(prompt,claim,job.payload)').length,2);
 assert.match(src,/prompt=addTimeWindowReviewInstructions\(prompt,claim,job\.payload\)\n    result=await invoke\(prompt,allowWebRead,role===/);
 assert.ok(!src.slice(src.indexOf('export function sectionPrompt('),src.indexOf('function scopeReviewPrompt')).includes('addTimeWindowReviewInstructions'));
});
test('store exposes only positive initial flag using pre-increment counters',()=>{
 const src=readFileSync(new URL('../src/section-agent-store.mjs',import.meta.url),'utf8');
 assert.match(src,/\bfirstOrdinaryReview\(role,task,run\)\?\{initialIndependentReview:true\}:\{\}/);
});
