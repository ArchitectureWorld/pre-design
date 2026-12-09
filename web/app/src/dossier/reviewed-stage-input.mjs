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
export function bindReviewedStageInput(body,archive,scope,successor=null){
 if(!isFirstReviewedStageWriter(body)||!archive||!scope||!equalIds(scope)||
    !sha(archive?.inputHash)||scope.snapshotHash!==archive.snapshotHash||
    !isDeepStrictEqual(archive.researchEditorialScope,scope))return null
 if(!successor)return scope.draftId===body.baseDraftId?{researchJobId:body.approvedSourceJobId,scope}:null
 if(!exactStageBase(successor)||successor.draftId!==body.baseDraftId||successor.draftId===scope.draftId||
    successor.visualId===scope.visualId||successor.researchJobId===body.approvedSourceJobId)return null
 return {researchJobId:body.approvedSourceJobId,scope,base:successor}
}
export function exactStageBase(base){
 return !!(base&&Object.keys(base).length===4&&uuid(base.draftId)&&uuid(base.visualId)&&uuid(base.researchJobId)&&sha(base.documentDigest))
}
function equalIds(scope){
 return uuid(scope.draftId)&&uuid(scope.copyJobId)&&uuid(scope.visualId)&&uuid(scope.researchJobId)&&
  scope.sourceId==='job:'+scope.copyJobId&&sha(scope.snapshotHash)&&sha(scope.sourceHash)&&sha(scope.documentDigest)
}
