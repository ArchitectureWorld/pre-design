import test from 'node:test'
import a from 'node:assert/strict'
import {projectRetainedChronologies as run} from '../src/project-source-chronology-replay.mjs'
const i={title:'Test',paragraphs:['Traceable copy'],points:['Test'],evidenceIndexes:[0,4],timeline:{events:[{label:'2024',description:'Fact A'},{label:'2025-12',description:'Fact B'}]},presentation:{layout:'composition',note:'Read claim first'}}
const fixture=()=>({blocks:[{id:'retained-1',items:[structuredClone(i)]},{id:'retained-2',items:[structuredClone(i)]},{id:'edited-1',items:[{...i,timeline:undefined}]}]})
test('converts two unchanged and cited timeline pages losslessly; preserves edit and archive',()=>{
 const original=fixture(), merged=structuredClone(original);merged.blocks[2].items[0].paragraphs=['Approved edit']
 const before=structuredClone(merged)
 const r=run({original,merged,photoIds:new Set(),editedBlockIds:new Set(['edited-1'])})
 a.equal(r.positions.length,2);a.deepEqual(merged,before);a.deepEqual(r.draft.blocks[2],merged.blocks[2])
 for(const b of r.draft.blocks.slice(0,2)){
  const {timeline,...before}=i
  a.deepEqual(b.items[0],{...before,presentation:{layout:'table',note:i.presentation.note},
   table:{columns:['时间／阶段','事项'],rows:timeline.events.map(e=>[e.label,e.description])}})
 }
})
for(const [label,change] of Object.entries({
 'unverified photo':v=>{v.figure={materialId:'unknown'}},
 'explicit composition':v=>{v.presentation.composition={slots:[]}},
 'no references':v=>{v.evidenceIndexes=[]},
 'already has a table':v=>{v.table={columns:['a','b'],rows:[['c','d']]}},
 'extra event field':v=>{v.timeline.events[0].url='unverified'},
 'missing source layout':v=>{delete v.presentation},
 'non-native request':v=>{v.illustration={prompt:'test'}},
}))test('refuses '+label,()=>{
 const original=fixture();change(original.blocks[0].items[0])
 a.throws(()=>run({original,merged:structuredClone(original),editedBlockIds:new Set(),photoIds:new Set()}),{code:'SOURCE_ONLY_MEDIA_RECOVERY'})
})
test('refuses changing a retained block or targeting a block from the copy repair',()=>{
 const original=fixture(),merged=structuredClone(original)
 merged.blocks[0].items[0].paragraphs=['Unauthorized change']
 for(const args of [{merged,editedBlockIds:new Set()},{merged:original,editedBlockIds:new Set(['retained-1'])}])
  a.throws(()=>run({original,photoIds:new Set(),...args}),{code:'SOURCE_ONLY_MEDIA_RECOVERY'})
})
test('refuses zero or more than four findings',()=>{
 const original={blocks:Array.from({length:5},(_,index)=>({id:String(index),items:[structuredClone(i)]}))}
 for(const draft of [original,{blocks:[]}])a.throws(()=>run({original:draft,merged:draft,photoIds:new Set(),editedBlockIds:new Set()}),{code:'SOURCE_ONLY_MEDIA_RECOVERY'})
})
