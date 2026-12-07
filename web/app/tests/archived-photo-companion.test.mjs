import assert from 'node:assert/strict'
import test from 'node:test'
import {carryArchivedPhotoCompanion} from '../src/archived-photo-companion.mjs'

function fixture(){
 const projectId='10000000-0000-4000-8000-000000000001',materialId='20000000-0000-4000-8000-000000000002', sourceHash='b'.repeat(64),blockId='outline-11-2'
 const f={source:'project',materialId,caption:'湿地浅水连片、芦苇群落可见',textAnchor:'湿地浅水连片、芦苇群落可见'}
 const evidence={kind:'content',quote:'湿地浅水连片，东侧有步行道。',summary:'湿地浅水连片',materialId:'30000000-0000-4000-8000-000000000003',locator:'p1',pages:[1]}
 const prior={id:'10000000-0000-4000-8000-000000000004',projectId,reviewPreview:true,stale:false,evidence:[{...evidence,filename:'场地记录.pdf'}],
 pages:[{blockId,itemId:blockId+'-item-1',item:{paragraphs:[f.caption+'。'],evidenceIndexes:[0],figure:f}}]}
 const match={blockId,materialId,sourceHash,pagePosition:1,status:'paired',visionCalled:true,stage:'layout-fit'}
 const oldCard={taskId:blockId,state:'approved',candidateId:'10000000-0000-4000-8000-000000000005', reviewId:'10000000-0000-4000-8000-000000000006',
 candidateHash:'c'.repeat(64),finding:{conclusions:[{kind:'fact',text:'湿地浅水连片。',evidenceIndexes:[0]}]},evidence:[evidence]}
 const companion={request:{taskId:blockId,materialId,materialHash:sourceHash,companionId:'p1-photo'},scopeHash:'a'.repeat(64),insertAfter:'p1-table-last',
 item:{title:'湿地地貌',paragraphs:['湿地可作为步行观察区的主要空间对象。'],pageIntent:{relationship:'spatial'},points:[],evidenceIndexes:[0]}}
 const asset={id:materialId,projectId,sha256:sourceHash},compiledAsset={source:'project',materialId,sourceHash,provenance:{source:'project',materialId,sourceHash}}
 return {companion,projectId,prior,match,oldCard,newCard:structuredClone(oldCard),newEvidence:[evidence],asset,compiledAsset,evidencePhrase:'浅水连片'}
}

test('supplements an existing page with only the already reviewed, directly cited phrase',()=>{
 const input=fixture(),before=structuredClone(input),result=carryArchivedPhotoCompanion(input)
 assert.ok(result);assert.equal(result.targetPageId,'p1-photo');assert.equal(result.insertAfter,'p1-table-last')
 assert.equal(result.item.figure.caption,'湿地浅水连片');assert.equal(result.item.presentation.figureReference,'见图')
 assert.deepEqual(result.item.paragraphs,['湿地浅水连片。',input.companion.item.paragraphs[0]])
 assert.deepEqual(input,before)
})

test('fails closed on a changed card, evidence, scope, image bytes, or original review',()=>{
 for(const alter of [
  p=>{p.newCard.candidateHash='e'.repeat(64)},
  p=>{p.newEvidence[0]={...p.newEvidence[0],quote:'湿地浅水零散'}},
  p=>{p.prior.projectId='other'},p=>{p.prior.stale=true},p=>{p.prior.reviewPreview=false},
  p=>{p.compiledAsset.provenance.sourceHash='a'.repeat(64)},p=>{p.match.visionCalled=false},
  p=>{p.oldCard.state=p.newCard.state='reviewing'},p=>{p.match.pagePosition=4},
  p=>{p.oldCard.finding.conclusions[0].kind=p.newCard.finding.conclusions[0].kind='assumption'},
  p=>{p.evidencePhrase='芦苇群落'},p=>{p.evidencePhrase='合法红线'},
  p=>{p.prior.pages.push(p.prior.pages[0])},
 ]){
  const input=fixture();alter(input);assert.equal(carryArchivedPhotoCompanion(input),null,alter.toString())
 }
})
