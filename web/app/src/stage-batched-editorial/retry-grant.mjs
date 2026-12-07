import {isDeepStrictEqual} from 'node:util'
import {scopedBatchLimitMessage} from './run-batches.mjs'
const originalRejection=/^图文交付检查退回 ([1-9]\d?) 处。/u
const safeLane=x=>x?.projectSourceOnly===true&&x.allowStageDraft===true&&x.researchContinuationVersion===1&&
 !x.generatePresentation&&!x.proofreadDraftId&&!x.resumeEditorialJobId&&!x.recoverStageEditorialDuplicate&&
 !x.replayConditionArchiveJobId&&!x.restoreEditorialMediaJobId&&!x.stageBatchAfterJobId&&
 !x.policyResearch&&!x.publicResearch&&!x.automaticPublicResearch&&!x.scopedResearch&&!x.publicEvidence?.length
export const grantsBatchedStage=(body,policy,original,priorRepairs)=>{
 const originalMatch=originalRejection.exec(original?.error??'')
 if(!originalMatch||Number(originalMatch[1])>32||!safeLane(original.payload)||original.payload.repairSourceDraftJobId||
  !isDeepStrictEqual(original.policy_snapshot,policy)||priorRepairs.length!==1)return false
 const [retry]=priorRepairs,r=retry.payload
 return retry.id===body.stageBatchAfterJobId&&retry.status==='failed'&&retry.error===scopedBatchLimitMessage&&safeLane(r)&&
  isDeepStrictEqual(retry.policy_snapshot,policy)&&['approvedSourceJobId','inputFingerprint','outlineVersion','baseDraftId','baseRevision']
  .every(key=>r[key]===body[key]&&original.payload[key]===body[key])&&r.repairSourceDraftJobId===body.repairSourceDraftJobId
}
