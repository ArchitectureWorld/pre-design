import {isDeepStrictEqual} from 'node:util'
import {scopedBatchLimitMessage} from './run-batches.mjs'
const originalRejection=/^图文交付检查退回 ([1-9]\d?) 处。/u
const safeLane=x=>x?.projectSourceOnly===true&&x.allowStageDraft===true&&x.researchContinuationVersion===1&&
 !x.generatePresentation&&!x.proofreadDraftId&&!x.resumeEditorialJobId&&!x.recoverStageEditorialDuplicate&&
 !x.stageBatchEvidenceAfterJobId&&!x.stageBatchReframeAfterJobId&&!x.replayConditionArchiveJobId&&!x.restoreEditorialMediaJobId&&!x.stageBatchAfterJobId&&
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
export function grantsResidualStage(body,policy,original,retries){
 if(retries.length!==2)return false
 const cap=retries.find(x=>x.id===body.stageBatchAfterJobId),r=retries.find(x=>x.id===body.stageBatchResidualAfterJobId)
 if(!cap||!r||cap===r||!grantsBatchedStage(body,policy,original,[cap]))return false
 const {stageBatchAfterJobId,...rehydrated}=r.payload??{}
 return stageBatchAfterJobId===cap.id&&safeLane(rehydrated)&&!rehydrated.stageBatchResidualAfterJobId&&
  isDeepStrictEqual(r.policy_snapshot,policy)&&r.status==='failed'&&r.error==='分批改稿超出定点文字范围，原稿未变。'&&
  ['approvedSourceJobId','repairSourceDraftJobId','inputFingerprint','outlineVersion','baseDraftId','baseRevision'].every(key=>r.payload[key]===body[key])
}

export function grantsClientReframe(body,policy,original,retries){
 if(retries.length!==3)return false
 const r=retries.find(x=>x.id===body.stageBatchReframeAfterJobId)
 if(!r||!grantsResidualStage(body,policy,original,retries.filter(x=>x!==r)))return false
 const {stageBatchAfterJobId,stageBatchResidualAfterJobId,...rest}=r.payload??{}
 return !rest.stageBatchReframeAfterJobId&&safeLane(rest)&&stageBatchAfterJobId===body.stageBatchAfterJobId&&
  stageBatchResidualAfterJobId===body.stageBatchResidualAfterJobId&&isDeepStrictEqual(r.policy_snapshot,policy)&&
  r.status==='failed'&&r.error==='分批改稿超出定点文字范围，原稿未变。'&&
  ['approvedSourceJobId','repairSourceDraftJobId','inputFingerprint','outlineVersion','baseDraftId','baseRevision'].every(key=>r.payload[key]===body[key])
}

export function grantsEvidenceSeam(body,policy,original,retries){
 if(retries.length!==4)return false
 const r=retries.find(x=>x.id===body.stageBatchEvidenceAfterJobId)
 if(!r||!grantsClientReframe(body,policy,original,retries.filter(x=>x!==r)))return false
 const {stageBatchAfterJobId,stageBatchResidualAfterJobId,stageBatchReframeAfterJobId,...rest}=r.payload??{}
 return safeLane(rest)&&stageBatchAfterJobId===body.stageBatchAfterJobId&&
  stageBatchResidualAfterJobId===body.stageBatchResidualAfterJobId&&stageBatchReframeAfterJobId===body.stageBatchReframeAfterJobId&&
  isDeepStrictEqual(r.policy_snapshot,policy)&&r.status==='failed'&&r.error==='分批改稿超出定点文字范围，原稿未变。'&&
  ['approvedSourceJobId','repairSourceDraftJobId','inputFingerprint','outlineVersion','baseDraftId','baseRevision'].every(key=>r.payload[key]===body[key])
}
export function grantsArchiveOnlyStage(body,policy,original,retries){
 if(retries.length!==5)return false
 const r=retries.find(x=>x.id===body.stageBatchArchiveAfterJobId)
 if(!r||!grantsEvidenceSeam(body,policy,original,retries.filter(x=>x!==r)))return false
 const {stageBatchAfterJobId,stageBatchResidualAfterJobId,stageBatchReframeAfterJobId,stageBatchEvidenceAfterJobId,...rest}=r.payload??{}
 return !rest.stageBatchArchiveAfterJobId&&safeLane(rest)&&stageBatchAfterJobId===body.stageBatchAfterJobId&&
  stageBatchResidualAfterJobId===body.stageBatchResidualAfterJobId&&stageBatchReframeAfterJobId===body.stageBatchReframeAfterJobId&&
  stageBatchEvidenceAfterJobId===body.stageBatchEvidenceAfterJobId&&isDeepStrictEqual(r.policy_snapshot,policy)&&
  r.status==='failed'&&r.error==='资料清单页修订无法与原归档逐项对应；未保存。'&&
  ['approvedSourceJobId','repairSourceDraftJobId','inputFingerprint','outlineVersion','baseDraftId','baseRevision'].every(key=>r.payload[key]===body[key])
}
