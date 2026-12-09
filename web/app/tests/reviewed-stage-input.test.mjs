import test from 'node:test'
import a from 'node:assert/strict'
import {isFirstReviewedStageWriter,bindReviewedStageInput} from '../src/dossier/reviewed-stage-input.mjs'
const id='00000000-0000-4000-8000-000000000001',draft='00000000-0000-4000-8000-000000000002', visual='00000000-0000-4000-8000-000000000003',
 copy='00000000-0000-4000-8000-000000000004',research='00000000-0000-4000-8000-000000000005', sha='a'.repeat(64)
const body={approvedSourceJobId:id,baseDraftId:draft,researchContinuationVersion:1,allowStageDraft:true,projectSourceOnly:true,scopeReviewedStage:true,policyResearch:false}
const scope={researchJobId:research,visualId:visual,draftId:draft,copyJobId:copy,sourceId:'job:'+copy,snapshotHash:sha,sourceHash:'b'.repeat(64),documentDigest:'c'.repeat(64)}
const archive={snapshotHash:sha,inputHash:'d'.repeat(64),researchEditorialScope:scope}
test('admits a first stage writer with an exact previously reviewed latest copy',()=>{
 a.equal(isFirstReviewedStageWriter(body),true)
 a.deepEqual(bindReviewedStageInput(body,archive,scope),{researchJobId:id,scope})
})
for(const field of ['generatePresentation','publishedReview','repairSourceDraftJobId','proofreadDraftId','replayConditionArchiveJobId',
 'policyResearch','publicResearch','automaticPublicResearch','archiveOnly','sectionResearchOnly','archivedCarry','sectionRecovery','imageEdits','publishPinned'])
 test('reject alternate purpose: '+field,()=>a.equal(isFirstReviewedStageWriter({...body,[field]:true}),false))
test('reject absent scope, widened evidence, another draft or a projected hash mismatch',()=>{
 a.equal(bindReviewedStageInput({...body,scopeReviewedStage:false},archive,scope),null)
 a.equal(bindReviewedStageInput({...body,publicEvidence:[{}]},archive,scope),null)
 a.equal(bindReviewedStageInput({...body,baseDraftId:copy},archive,scope),null)
 a.equal(bindReviewedStageInput(body,archive,{...scope,documentDigest:'d'.repeat(64)}),null)
 a.equal(bindReviewedStageInput(body,{...archive,snapshotHash:'e'.repeat(64)},scope),null)
 a.equal(bindReviewedStageInput(body,{},scope),null)
})
