import test from 'node:test'
import assert from 'node:assert/strict'
import {bindSinglePublishedRetryPreparation as freeze} from '../src/section-output-limit-retry.mjs'
const task='outline-03-2', owner='current-owner', draft='draft', visual='visual', round='original-stable-request'
const prior={sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false,baseDraftId:draft,requestId:round,publishedReview:{draftId:draft,blockIds:[task]},
 researchPlan:{publicationReview:{draftId:draft,round},tasks:[{id:task,publishedSection:{draftId:draft}}]}}
const proof={taskId:task,ownerId:owner,draftId:draft,visualId:visual}, request={retryOutputLimitedReviewTask:task,sectionResearchOnly:true,projectSourceOnly:true,requestId:'new-resume'}
test('one signed published section reuses original plan round and does not change enqueue identity',()=>{
 assert.deepEqual(freeze(prior,proof,request,owner),{...request,publishedReview:prior.publishedReview,requestId:round})
 assert.equal(request.requestId,'new-resume')
})
test('identity, page selection, original evidence scope and upstream draft remain mandatory',()=>{
 for(const [p,b,r,o] of [
  [prior,proof,request,'other'],
  [{...prior,publishedReview:{draftId:draft,blockIds:[task,'outline-03-3']}},proof,request,owner],
  [{...prior,baseDraftId:'other'},proof,request,owner],
  [{...prior,requestId:'changed'},proof,request,owner],
  [{...prior,publicEvidence:[]},proof,request,owner],
  [{...prior,policyResearch:true},proof,request,owner],
  [prior,{...proof,visualId:''},request,owner],
  [prior,proof,{...request,publishedReview:prior.publishedReview},owner],
 ])assert.equal(freeze(p,b,r,o),null)
})
