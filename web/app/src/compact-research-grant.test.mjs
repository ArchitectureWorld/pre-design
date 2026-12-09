import test from 'node:test'
import assert from 'node:assert/strict'
import {compactResearchGrant} from './compact-research-grant.mjs'
const attempt='a',task='outline-02-1',policy=162
const proof={projectId:'p',ownerId:'u',headJobId:'head',sourceJobId:'old',taskId:task,attemptId:attempt,inputHash:'d'.repeat(64),planHash:'e'.repeat(64),policyRevision:policy,outlineVersion:4,revision:0,researchCount:1,reviewCount:0,state:'blocked',blockReason:'research_failed',candidateId:null,reviewId:null,failure:{code:'SECTION_MODEL_OUTPUT_LIMIT',uncertain:false},
 receipt:{scope:'section-agent',role:'research',attemptId:attempt,sessionId:'section-research-'+attempt,requestedPolicyRevision:policy,outcome:'failed',turnOutcome:'max-tokens',parent:{status:'recorded',requests:[{}]},calls:[{}]}}
test('one frozen max-tokens research receipt, with no later attempt, grants two scoped roles',()=>{
 const grant=compactResearchGrant([proof],{projectId:'p',ownerId:'u',headJobId:'head',taskId:task})
 assert.equal(grant?.attemptId,attempt)
 assert.deepEqual(grant?.roles,['research','review'])
 assert.equal(grant?.inputHash,proof.inputHash)
 assert.equal('receipt' in grant,false)
})
test('ambiguous ref, uncertain usage, a saved output, or changed budget denies recovery',()=>{
 const opts={projectId:'p',ownerId:'u',headJobId:'head',taskId:task}
 for(const rows of [[],[proof,proof],[{...proof,ownerId:'someone'}],[{...proof,reviewCount:1}],[{...proof,candidateId:'already-saved'}],
  [{...proof,failure:{...proof.failure,uncertain:true}}],[{...proof,receipt:{...proof.receipt,turnOutcome:'completed'}}],[{...proof,receipt:{...proof.receipt,calls:[]}}]]) assert.equal(compactResearchGrant(rows,opts),null)
})
test('proof reader binds immutable project, owner, both run heads and task in SQL',async()=>{
 const f=await import('./compact-research-grant.mjs')
 let checked=false
 const db={query:async(sql,args)=>{
  checked=true;assert.deepEqual(args,['p','u','head',task,null])
  for(const flag of [/h\.continuation_id IS NOT DISTINCT FROM/,/a\.receipt/,/h\.resume_from/,/src\.plan_hash=h\.plan_hash/,/src\.input_hash=h\.input_hash/,/a\.role='research'/,/COUNT\(\*\)/])assert.match(sql,flag)
  return {rows:[proof]}
 }}
 assert.equal((await f.readCompactResearchGrant(db,{projectId:'p',ownerId:'u',headJobId:'head',taskId:task})).sourceJobId,'old')
 assert(checked)
})
