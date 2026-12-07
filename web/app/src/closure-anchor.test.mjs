import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {proveClosureAnchor as prove} from './closure-anchor.mjs'
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
function fixture(){
 const taskId='section-x',policy=162,quote='（含排放口位置、现状审批时间表）'
 const answer='已知统计以历史记载为准。现状设施与审批状态的确认'+quote+'，本轮按任务范围暂缓，不列为待核补做事项；适用要求仍待查。'
 const old={finding:{taskId,answer,gaps:['适用要求仍待查'],conclusions:[{text:'沿用已核历史统计'}]},evidence:[{kind:'content',quote:'历史资料'}]}
 const next={...old,finding:{...old.finding,answer:answer.replace(quote,'')}}
 const native=(jobId,revision,id,decision,extra={})=>({jobId,revision,id,taskId,role:'review',state:'saved',startedAt:'2026-01-01T00:00:02Z',finishedAt:'2026-01-01T00:00:03Z',
  receipt:{scope:'section-agent',attemptId:id,role:'review',sessionId:'section-review-'+id,outcome:'completed',turnOutcome:'completed',requestedPolicyRevision:policy,actualRoute:{provider:'provider',model:'model'},
   parent:{status:'recorded',requests:[{}]},calls:[{sessionId:'section-review-'+id,provider:'provider',model:'model'}]},result:{decision,modelDecision:decision,...extra}})
 const priorReview=native('old',3,'r1','revise',{issues:['引用边界'],modelIssues:['引用边界'],
  issueDetails:[{target:'finding.answer',original:quote,problem:'这两个对象无直接原文；删除该括注，不改变任务范围暂缓结论。'}]})
 const grant={mode:'source-only-audited-gap-sync-v1',projectionKind:'deferred-aside',authorizedBy:'owner',taskId,sourceRevision:3,sourceReviewCount:5,sourceResearchCount:4,
  sourceCandidateId:'c1',reviewAttemptId:'r1',sourceCandidateHash:digest(old),correctedCandidateHash:digest(next),normalizedReviewHash:digest(priorReview.result)}
 const candidate={role:'research',state:'saved',jobId:'new',taskId,revision:4,id:'c2',finishedAt:'2026-01-01T00:00:01Z',
  receipt:{scope:'gap-projection-editorial',role:'research',reviewAttemptId:'r1',sourceCandidateHash:grant.sourceCandidateHash,correctedCandidateHash:grant.correctedCandidateHash,normalizedReviewHash:grant.normalizedReviewHash},
  result:{...next,candidateHash:grant.correctedCandidateHash}}
 return {digest,verifiedLineage:true,sourceOnly:true,policy,grant,current:{jobId:'new',resumeFrom:'old'},prior:{jobId:'old',continuationId:'new'},
  task:{taskId,revision:4,grant:{...grant},state:'approved',blockReason:null,candidateId:'c2',reviewId:'r2',researchCount:4,reviewCount:6,spec:{id:taskId,scope:{cannotDo:['确认任何现状设施或审批状态']}}},
  candidate,review:native('new',4,'r2','pass'),priorCandidate:{role:'research',state:'saved',jobId:'old',taskId,revision:3,id:'c1',result:{...old,candidateHash:grant.sourceCandidateHash}},
  priorReview,localAttemptIds:['c2','r2']}
}
test('only the confirmed editorial correction and its fresh native passing review bind the anchor',()=>{
 const x=fixture()
 assert.deepEqual(prove(x),{taskId:x.task.taskId,candidateHash:x.grant.correctedCandidateHash,verifiedIndependentResult:true})
})
test('rejects unrelated or replayed receipt, failed decision, altered content or policy and extra attempts',()=>{
 for(const bad of [x=>x.verifiedLineage=false,x=>x.sourceOnly=false,x=>x.review.result.modelDecision='limited_pass',
  x=>x.review.receipt.requestedPolicyRevision=161,x=>x.review.receipt.parent.requests=[],
  x=>x.review.receipt.sessionId='some-other-session',x=>x.prior.continuationId='other',
  x=>x.candidate.result.finding.gaps=[],x=>x.priorReview.result.issueDetails[0].original='别处',
  x=>x.localAttemptIds.push('different'),x=>x.task.reviewCount--,x=>x.candidate.receipt.calls=[{}]]){
  const x=fixture();bad(x);assert.equal(prove(x),null)
 }
})
