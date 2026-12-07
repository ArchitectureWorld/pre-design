import assert from 'node:assert/strict'
import test from 'node:test'
import {carryPinnedSourcePhoto,quarantineNonDecisionArea} from '../src/source-only-archive-publication.mjs'

const clause='山前林地「可开发面积4,000亩」仅为宣传说法，不构成用地与权属依据'
const original={blocks:[{id:'outline-02-3',sectionText:'林地分布连续。'+clause+'；可达条件尚不具备。',
 items:[{title:'片区条件',paragraphs:['开放须满足三项条件：地形、季节与管控；'+clause+'。'],points:['现状保护面积4000亩保持不变'],evidenceIndexes:[0]}],
 internalNotes:['旧备注']},{id:'outline-06-1',publication:'notes-only',items:[]}]}

test('report-only area is rephrased only when explicitly not evidence; exact historical caution goes to notes',()=>{
 const result=quarantineNonDecisionArea(original)
 const [b]=result.doc.blocks
 assert.equal(result.receipts.length,2)
 assert.equal(b.sectionText,'林地分布连续。山前林地可开发范围尚未核定，不作为用地与权属判断依据；可达条件尚不具备。')
 assert.ok(b.items[0].paragraphs[0].includes('三项条件：地形、季节与管控'))
 assert.deepEqual(b.items[0].points,original.blocks[0].items[0].points)
 assert.deepEqual(b.items[0].evidenceIndexes,[0])
 assert.equal(b.internalNotes.filter(note=>note.includes(clause)).length,1)
 assert.deepEqual(result.doc.blocks[1],original.blocks[1])
 assert.equal(original.blocks[0].internalNotes.length,1)
})
test('unrecognized table, factual quantity, or unsupported qualifiers are neither changed nor silently published by repair',()=>{
 for(const mutate of [
  x=>x.blocks[0].items[0].table={rows:[[clause]]},
  x=>x.blocks[0].items[0].title=clause,
  x=>x.blocks[0].items[0].paragraphs.push('林地「可建设面积520公顷」仅为推介说法，但可以作为上限。'),
  x=>x.blocks[0].internalNotes={unrecognized:true},
  x=>{x.blocks[0].sectionText='实际勘测用地面积4,000亩。';x.blocks[0].items[0].paragraphs=[]},
 ]){const f=structuredClone(original);mutate(f);assert.equal(quarantineNonDecisionArea(f),null)}
})

const material='d8221326-e03b-4b7e-8a69-2fcd23216921',pid='d8221326-e03b-4b7e-8a69-2fcd23216922',
 candidateId='d8221326-e03b-4b7e-8a69-2fcd23216923',reviewId='d8221326-e03b-4b7e-8a69-2fcd23216924',hash='a'.repeat(64),blockId='outline-06-1'
const evidence=[{kind:'material',materialId:material,page:2,summary:'库区群山环绕。'}]
function provenPhoto(){
 const match={status:'paired',stage:'layout-fit',visionCalled:true,blockId,materialId:material,sourceHash:hash,pagePosition:1}
 const oldCard={taskId:blockId,state:'approved',candidateId,reviewId,candidateHash:'b'.repeat(64)}
 const prior={projectId:pid,reviewPreview:true,evidence:structuredClone(evidence),pages:[{blockId,itemId:blockId+'-item-1',item:{
   paragraphs:['库区群山环绕、水体狭长。'],evidenceIndexes:[0],
   figure:{source:'project',materialId:material,caption:'库区群山环绕、水体狭长',textAnchor:'库区群山环绕、水体狭长'}}}]}
 const renderedAsset={source:'project',materialId:material,sourceHash:hash,provenance:{source:'project',materialId:material,sourceHash:hash}}
 const doc={blocks:[{id:blockId,items:[{title:'场地总览',paragraphs:['库区群山环绕，水面呈狭长形。'],
  evidenceIndexes:[0],pageIntent:{relationship:'spatial',purpose:'说明地貌。',visualPriority:'text'},presentation:{layout:'focus',note:'概述地形。'}},
  {title:'公共界面',paragraphs:['该片区已有出库通道。'],evidenceIndexes:[0]}]}]}
 return {projectId:pid,doc,prior,match,oldCard,newCard:structuredClone(oldCard),newEvidence:structuredClone(evidence),asset:{id:material,projectId:pid,sha256:hash},renderedAsset}
}
test('reuse only an exact narrower object with unchanged independently reviewed source and actually shared evidence',()=>{
 const x=provenPhoto(),result=carryPinnedSourcePhoto(x)
 assert.equal(result.receipt.anchor,'库区群山环绕')
 assert.equal(result.doc.blocks[0].items[0].figure.caption,result.receipt.anchor)
 assert.deepEqual(result.doc.blocks[0].items[0].paragraphs,x.doc.blocks[0].items[0].paragraphs)
 assert.deepEqual(result.doc.blocks[0].items[1],x.doc.blocks[0].items[1])
 assert.equal(x.doc.blocks[0].items[0].figure,undefined)
})
test('no reuse if same number refers to a different source, another review, altered raster, ambiguous target, or unsupported image role',()=>{
 for(const mutate of [
  x=>x.newEvidence[0].page=3,x=>x.newCard.reviewId=material,x=>x.prior.stale=true,x=>x.match.visionCalled=false,
  x=>x.renderedAsset.provenance.sourceHash='c'.repeat(64),
  x=>x.doc.blocks[0].items[1].paragraphs=['库区群山环绕，另一页重复相同词。'],
  x=>x.doc.blocks[0].items[0].table={rows:[['保留内容']]},
  x=>x.asset.projectId=material,x=>x.doc.blocks[0].items[0].paragraphs=['不同画面，无法沿用。'],
 ]){const f=provenPhoto();mutate(f);assert.equal(carryPinnedSourcePhoto(f),null)}
})
