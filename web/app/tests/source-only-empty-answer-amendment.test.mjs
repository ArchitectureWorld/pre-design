import test from 'node:test'
import a from 'node:assert/strict'
import {allowsFrozenSourceAnswerAmendment,bindEmptyReviewAnswer} from '../src/section-source-amendment.mjs'

const sha='e'.repeat(64), reviewAttemptId='00000000-0000-4000-8000-000000000001',
 sourceCandidateId='00000000-0000-4000-8000-000000000002', material='00000000-0000-4000-8000-000000000003', taskId='section-test'
const prior={projectSourceOnly:true,sectionResearchOnly:true,policyResearch:false,sectionContractHash:sha,baseRevision:0,
 researchEditorialScope:true, retryOutputLimitedReviewTask:taskId,
 sectionRecovery:{outputLimitReview:{sourceOnly:true,variant:'empty-completed',taskId,candidateId:sourceCandidateId,candidateHash:sha,reviewCount:1}}}
const grant={emptyReviewAnswer:true,taskId,reviewAttemptId,sourceCandidateId,sourceCandidateHash:sha,sourceRevision:0,sourceResearchCount:1,sourceReviewCount:2,
 consistency:true,answerSentences:true,targets:[],allowAnswer:true,sourceMaterialIds:[material]}
const original='只使用了这一份历史调查材料'
const finding={taskId,answer:original+'。周边另有交通条件待查。'}
const candidate={finding,evidence:[{kind:'content',materialId:material,quote:'周边交通示意图图例',pages:[1]}],
 calculations:[],candidateHash:sha}
const review={decision:'revise',modelDecision:'revise',issues:['a'],modelIssues:['a'],
 issueDetails:[{target:'finding.answer',original,problem:'还采用物理页一的图例；不能声称只有一份资料。',evidenceIndexes:[0]}]}

test('exact first returned scoped finding.answer after a completed empty reviewer binds frozen evidence',()=>{
 a.deepEqual(bindEmptyReviewAnswer(candidate,review),[material])
 a.equal(allowsFrozenSourceAnswerAmendment(prior,grant,sha),true)
})
for(const [name,mut] of Object.entries({
 'different task':{taskId:'other'},'new contract':{sourceCandidateHash:'f'.repeat(64)},'extra peer field':{targets:[0]},
 'later attempt':{sourceReviewCount:3},'new original read':{allowOriginalRead:true},'append unknown gaps':{allowAppendGaps:true},
 'original revision drift':{sourceRevision:1},'different candidate':{sourceCandidateId:reviewAttemptId}
}))test('does not grant '+name,()=>a.equal(allowsFrozenSourceAnswerAmendment(prior,{...grant,...mut},sha),false))
test('standard text amendment and foreign lane cannot inherit frozen proof',()=>{
 a.equal(allowsFrozenSourceAnswerAmendment({...prior,publicResearch:true},grant,sha),false)
 a.equal(allowsFrozenSourceAnswerAmendment({...prior,researchEditorialScope:false},grant,sha),false)
 a.equal(allowsFrozenSourceAnswerAmendment({...prior,sectionRecovery:{outputLimitReview:{...prior.sectionRecovery.outputLimitReview,variant:undefined}}},grant,sha),false)
 a.equal(allowsFrozenSourceAnswerAmendment({...prior,sectionContractHash:'f'.repeat(64)},grant,sha),false)
})
test('duplicate text, missing/indirect citations, changed conclusion, and mixed issues fail closed',()=>{
 a.equal(bindEmptyReviewAnswer({...candidate,finding:{...finding,answer:finding.answer+original+'。'}},review),null)
 a.equal(bindEmptyReviewAnswer({...candidate,evidence:[{...candidate.evidence[0],kind:'upstream'}]},review),null)
 a.equal(bindEmptyReviewAnswer(candidate,{...review,issueDetails:[{...review.issueDetails[0],evidenceIndexes:[]}]}),null)
 a.equal(bindEmptyReviewAnswer(candidate,{...review,issueDetails:[{...review.issueDetails[0],target:'finding.conclusions[0]'}]}),null)
 a.equal(bindEmptyReviewAnswer(candidate,{...review,issueDetails:[...review.issueDetails,...review.issueDetails]}),null)
 a.equal(bindEmptyReviewAnswer(candidate,{...review,modelDecision:'blocked'}),null)
})
