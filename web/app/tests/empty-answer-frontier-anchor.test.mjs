import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {proveEmptyAnswerFrontierAnchor} from '../src/empty-answer-frontier-anchor.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),material='00000000-0000-4000-8000-000000000003',
 ownerId='owner', policy=8,taskId='t', origin='research-parent', parent='review-parent', job='amended-head'
const startedAt=new Date('2026-01-01T00:00:00Z').toJSON(),finishedAt=startedAt
const result=x=>({...x,candidateHash:digest(x)})
const evidence=[{kind:'content',materialId:material,quote:'交通示意图明确标出了村落名称。'}]
const phrase='全部记载来自唯一一份地区年鉴'
const finding={taskId,answer:phrase+'。交通项目仍缺资料。',conclusions:[{text:'判断仍须核实。'}],gaps:['交通范围未知。']}
const raw=result({finding,evidence,calculations:[]})
function receipt(a) {
 const sessionId='section-'+a.role+'-'+a.id,actualRoute={provider:'fixture',model:'m'}
 return {scope:'section-agent',role:a.role,outcome:'completed',turnOutcome:'completed',attemptId:a.id,sessionId,requestedPolicyRevision:policy,
  actualRoute,calls:[{...actualRoute,sessionId}],parent:{status:'recorded',requests:[{}]}}
}
function attempt(role,id,jobId,revision,result){
 const a={role,id,jobId,revision,taskId,state:'saved',startedAt,finishedAt,result}
 return {...a,receipt:receipt(a)}
}
function fixture(){
 const priorCandidate=attempt('research','original',origin,0,raw),
  priorReview=attempt('review','v0',parent,0,{decision:'revise',modelDecision:'revise',issues:['指出事实'],modelIssues:['指出事实'],
  issueDetails:[{target:'finding.answer',original:phrase,evidenceIndexes:[0],problem:'县志以外还采用了图例误写'}]})
 const answer='地区年鉴为主要资料，同时参考交通图中的村名标注'
 const next=result({finding:{...finding,answer:answer+'。交通项目仍缺资料。'},evidence:[...evidence,{kind:'project_record',materialId:material}],calculations:[]})
 const grant={taskId,authorizedBy:ownerId,emptyReviewAnswer:true,answerSentences:true,consistency:true,sourceRevision:0,sourceReviewCount:2,
  sourceResearchCount:1,reviewAttemptId:priorReview.id,sourceCandidateId:priorCandidate.id,sourceCandidateHash:raw.candidateHash,
  allowAnswer:true,targets:[],sourceMaterialIds:[material]}
 const candidate=attempt('research','new',job,1,next), review=attempt('review','v1',job,1,{decision:'pass',modelDecision:'pass',issues:[],modelIssues:[]})
 candidate.receipt.authorizedReviewRevision={reviewAttemptId:grant.reviewAttemptId,sourceCandidateHash:grant.sourceCandidateHash,
  promptHash:'a'.repeat(64),responseHash:'b'.repeat(64),answerPatch:{taskId,candidateHash:raw.candidateHash,edits:[{index:0,text:answer}]}}
 return {sourceOnly:true,verifiedLineage:true,policy,ownerId,grant,
  task:{taskId,state:'approved',reason:null,revision:1,researchCount:2,reviewCount:3,grant,candidateId:candidate.id,reviewId:review.id},
  headId:job,parentId:parent,parentContinuation:job,parentPayload:{projectSourceOnly:true,sectionResearchOnly:true,researchEditorialScope:true,
   retryOutputLimitedReviewTask:taskId,sectionRecovery:{jobId:origin,outputLimitReview:{taskId,variant:'empty-completed',sourceOnly:true,candidateId:priorCandidate.id,candidateHash:raw.candidateHash}}},priorCandidate,priorReview,candidate,review,localAttemptIds:[candidate.id,review.id],digest}
}
test('only a certified answer-only change and fresh full pass qualify',()=>{
 const f=fixture()
 a.deepEqual(proveEmptyAnswerFrontierAnchor(f),{taskId,candidateHash:f.candidate.result.candidateHash,verifiedIndependentResult:true})
})
for(const [name,mutate] of Object.entries({
 'same run without independent judge':f=>f.review.receipt.attemptId=f.candidate.id,
 'partial verdict':f=>f.review.result.modelDecision='revise',
 'prior merely technical':f=>f.priorReview.result.decision='blocked',
 'tampered conclusion':f=>{const {candidateHash:_,...body}=f.candidate.result;f.candidate.result=result({...body,finding:{...body.finding,gaps:['different']}})},
 'changed original evidence':f=>{const {candidateHash:_,...body}=f.candidate.result;f.candidate.result=result({...body,evidence:[{...evidence[0],quote:'wrong'}]})},
 'prior model also tried a peer':f=>f.localAttemptIds.push('other'),
 'active upstream job or stale checkpoint':f=>f.parentContinuation='another',
 'cross-owner grant':f=>f.ownerId='other',
 'new unsupported claim outside review sentence':f=>{const {candidateHash:_,...body}=f.candidate.result;f.candidate.result=result({...body,finding:{...body.finding,answer:body.finding.answer+'已授权开发。'}})},
 'frozen lineage not proven':f=>f.verifiedLineage=false
}))test('reject '+name,()=>{const f=fixture();mutate(f);a.equal(proveEmptyAnswerFrontierAnchor(f),null)})
