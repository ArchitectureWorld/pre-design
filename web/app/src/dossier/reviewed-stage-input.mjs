import {isDeepStrictEqual} from 'node:util'
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(v)
const sha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/u.test(v)
const forbidden=['publicResearch','automaticPublicResearch','policyResearch','generatePresentation','repairSourceDraftJobId',
 'proofreadDraftId','replayConditionArchiveJobId','publishPinned','sectionResearchOnly','sectionRecovery','publishedReview',
 'archiveOnly','archivedCarry','resumeEditorialJobId','matchStagePhotoDraftId','imageEdits','resumeLayoutJobId',
 'retainedChronologyRepairJobId','carryConfirmedOutline','noteTargets','sourceVisualId','blockId','annotationIds']
const enabled=v=>Array.isArray(v)?v.length>0:!!v
export function isFirstReviewedStageWriter(body){
 return body?.scopeReviewedStage===true&&body.projectSourceOnly===true&&body.allowStageDraft===true&&
  body.researchContinuationVersion===1&&uuid(body.approvedSourceJobId)&&uuid(body.baseDraftId)&&
  !forbidden.some(key=>enabled(body[key]))&&!enabled(body.publicEvidence)
}
export function bindReviewedStageInput(body,archive,scope){
 if(!isFirstReviewedStageWriter(body)||!archive||!scope||!equalIds(body,scope)||
    !sha(archive?.inputHash)||scope.snapshotHash!==archive.snapshotHash||
    !isDeepStrictEqual(archive.researchEditorialScope,scope))return null
 return {researchJobId:body.approvedSourceJobId,scope}
}
function equalIds(body,scope){
 return scope.draftId===body.baseDraftId&&uuid(scope.copyJobId)&&uuid(scope.visualId)&&uuid(scope.researchJobId)&&
  scope.sourceId==='job:'+scope.copyJobId&&sha(scope.snapshotHash)&&sha(scope.sourceHash)&&sha(scope.documentDigest)
}
