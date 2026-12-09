import test from 'node:test'
import a from 'node:assert/strict'
import {bindInheritedOutputReview} from '../src/inherited-output-review-binding.mjs'
function fixture(){
 const task={state:'blocked',block_reason:'review_failed',candidate_id:'c',revision:1,research_count:2,review_count:2}
 const row={id:'h',payload:{},policySnapshot:{revision:8},revision:8,headTask:task,originTask:{...task},originJobId:'o',originChild:'child'}
 const source={id:'o',policySnapshot:{revision:8},binding:{sourceOnly:true,taskId:'t',candidateId:'c',attemptId:'v',revision:1,reviewCount:2,candidateHash:'a'.repeat(64)}}
 return {row,source}
}
test('unchanged archived native max-token candidate retains original attempt and applies only on latest head',()=>{
 const {row,source}=fixture(),r=bindInheritedOutputReview(row,source)
 a.equal(r.id,row.id);a.deepEqual(r.binding,{...source.binding,originJobId:'o',originChild:'child'})
})
for(const [name,mut] of Object.entries({
 'candidate changed':f=>f.row.headTask.candidate_id='other',
 'budget changed':f=>f.row.headTask.review_count++,
 'already reviewed':f=>f.row.headTask.state='approved',
 'uncertain or different empty-input lane':f=>f.source.binding.variant='empty-completed',
 'new policy':f=>f.source.policySnapshot.revision=9,
 'unbound actual review':f=>delete f.source.binding.attemptId,
 'foreign issuing job':f=>f.source.id='foreign'
}))test('reject '+name,()=>{const f=fixture();mut(f);a.equal(bindInheritedOutputReview(f.row,f.source),null)})
