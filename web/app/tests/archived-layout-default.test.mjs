import test from 'node:test'
import a from 'node:assert/strict'
import {archivedLayoutDefault} from '../src/archived-layout-default.mjs'
const id='outline-02-3',plan={ids:[id],headerKeys:[],blocks:[{id,publication:'notes-only',items:[]}],issues:[{target:id,field:'已审成果',category:'report-structure'}]}
const raw={blocks:[{id,heading:'调度条件',sectionText:'水位仍待核实。',sectionEvidenceIndexes:[1],
 items:[{id:id+'-item-1',title:'水位与复核条件',paragraphs:['水位记录来自历史汇总。'],points:[],evidenceIndexes:[1]}],internalNotes:['保留历史写法。']}]}
const recover=(patch,opts=plan)=>archivedLayoutDefault(opts,JSON.stringify(patch))
test('add one presentation object and keep every existing byte-semantic fact and reference',()=>{
 const after=JSON.parse(recover(raw))
 a.equal(after.blocks[0].items[0].presentation.layout,'focus')
 delete after.blocks[0].items[0].presentation
 a.deepEqual(after,raw)
})
test('do not reinterpret existing layouts, other shapes or changed scope',()=>{
 for(const variant of [
  x=>x.blocks[0].items[0].presentation={},x=>x.blocks[0].items[0].id='outline-02-3-item-2',
  x=>x.blocks[0].items.push({...x.blocks[0].items[0]}),x=>x.blocks[0].items[0].paragraphs=[],
  x=>x.reportTitle='额外标题',x=>delete x.blocks[0].sectionText,x=>x.blocks[0].publication='publish',
 ]){const patch=structuredClone(raw);variant(patch);a.throws(()=>recover(patch))}
 a.throws(()=>recover(raw,{...plan,issues:[{target:id,field:'其它'}]}))
})
