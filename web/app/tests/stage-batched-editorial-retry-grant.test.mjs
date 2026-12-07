import test from 'node:test'
import a from 'node:assert/strict'
import {grantsBatchedStage} from '../src/stage-batched-editorial/retry-grant.mjs'
const p={revision:9,routes:{report:'model-a'}}
const x={projectSourceOnly:true,allowStageDraft:true,researchContinuationVersion:1,approvedSourceJobId:'research',inputFingerprint:'snapshot',outlineVersion:2,baseDraftId:'base',baseRevision:3}
const y={...x,repairSourceDraftJobId:'writer'}
const body={...y,stageBatchAfterJobId:'first-repair'}
const original={error:'图文交付检查退回 14 处。正文。',policy_snapshot:p,payload:x}
const retry={id:'first-repair',status:'failed',error:'剩余问题超出一次局部收尾的范围。',policy_snapshot:p,payload:y}
test('allows exactly one scoped range-only failure with exact full policy and receipts',()=>{
 a.equal(grantsBatchedStage(body,p,original,[retry]),true)
})
test('rejects a different model, changed project material, a second retry, any prior publication',()=>{
 for(const changed of [
  {...retry,policy_snapshot:{...p,routes:{report:'model-b'}}},
  {...retry,payload:{...y,inputFingerprint:'other'}},
  {...retry,status:'completed'},
  {...retry,payload:{...y,generatePresentation:true}},
  {...retry,error:'文案未通过。'},
  {...retry,payload:{...y,stageBatchAfterJobId:'older'}},
 ])a.equal(grantsBatchedStage(body,p,original,[changed]),false)
 a.equal(grantsBatchedStage(body,p,original,[retry,retry]),false)
 a.equal(grantsBatchedStage(body,p,{...original,error:'任务错误。'},[retry]),false)
})
