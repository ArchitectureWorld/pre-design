import {test} from 'node:test'
import assert from 'node:assert/strict'
import {authorizeStageConditionReplay,preservedStageConditionResponse} from '../src/archived-stage-condition-replay.mjs'
const id=n=>'ab8245d6-d725-408e-887b-fd7a722879a'+n
function fixture(){
 const shared={approvedSourceJobId:id(1),outlineVersion:2,baseRevision:0,inputFingerprint:'1'.repeat(64),outlineInputHash:'2'.repeat(64)}
 return {projectId:id(0),currentDraft:{id:id(2),sourceDraftId:id(3)},currentPolicy:{revision:166},jobPayload:{...shared,baseDraftId:id(2)},
  archive:{id:id(4),projectId:id(0),kind:'workflow',status:'failed',error:'图文交付检查退回 1 处。章节目录 06 的第1节。调研安排。后续错误说明。',
  hasDraft:false,policySnapshot:{revision:166},payload:{...shared,baseDraftId:id(3),sectionAgents:true,projectSourceOnly:true,allowStageDraft:true,researchContinuationVersion:1}}}
}
test('same-project exact policy/input/source and direct successor permit bound archive only',()=>{
 const input=fixture(),grant=authorizeStageConditionReplay(input)
 assert.deepEqual(grant,{archiveJobId:id(4),blockId:'outline-06-1'})
 for(const change of [
  f=>f.archive.projectId=id(9),f=>f.archive.hasDraft=true,f=>f.archive.payload.policyResearch=true,
  f=>f.archive.payload.replayConditionArchiveJobId=id(7),f=>f.currentPolicy.revision++,f=>f.currentDraft.sourceDraftId=id(7),
  f=>f.archive.payload.inputFingerprint='9'.repeat(64),f=>f.archive.error='图文交付检查退回 2 处。章节目录 06 的第1节。调研安排。'
 ]){const x=fixture();change(x);assert.equal(authorizeStageConditionReplay(x),null)}
})
test('only old false positive may re-enter stock validator, with bytes intact',()=>{
 const grant=authorizeStageConditionReplay(fixture())
 const body=sectionText=>JSON.stringify({blocks:[{id:'outline-06-1',sectionText,sectionEvidenceIndexes:[1],items:[{paragraphs:['冻结证据。']}]}]})
 const test=response=>preservedStageConditionResponse({response,webReads:[],grant,decode:JSON.parse})
 const exact=body('后续利用方向应以水质维持和污染截流为前提。')
 assert.equal(test(exact),exact)
 assert.equal(test(body('后续利用方向应以进一步调研为前提。')),null)
 assert.equal(test(body('重要设施已稳定投入运行。')),null)
 assert.equal(test('not a document'),null)
})
