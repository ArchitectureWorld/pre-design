import test from 'node:test'
import assert from 'node:assert/strict'
import {projectArchiveTimeline} from './source-timeline-replay.mjs'
const base=()=>({reportTitle:'Existing report',blocks:[{id:'b',sectionText:'Exact facts.',sectionEvidenceIndexes:[2,9],items:[
 {title:'Milestones',paragraphs:['Exact approved copy.'],points:[],evidenceIndexes:[2,9],timeline:{events:[
  {label:'1955年2月',description:'节点一'},{label:'1960年',description:'节点二'},{label:'2001年元月',description:'节点三'}
 ]}},{title:'Keep chart',chart:{type:'bar',series:[2,3]}}
]}]})
test('keep exact ordered milestones and evidence, and untouched chart, while changing only the carrier',()=>{
 const v=base(),source=structuredClone(v),next=projectArchiveTimeline(JSON.stringify(v)),changed=next.blocks[0].items[0]
 assert.equal(changed.timeline,undefined)
 assert.deepEqual(changed.table,{columns:['时间','事项'],rows:[['1955年2月','节点一'],['1960年','节点二'],['2001年元月','节点三']]})
 const ref=structuredClone(source); delete ref.blocks[0].items[0].timeline;delete changed.table
 assert.deepEqual(next,ref)
 assert.deepEqual(v,source)
})
test('reject unknown and multiple media rather than discard content or hide a disallowed asset',()=>{
 for(const mutate of [x=>x.timeline.source='web',x=>x.timeline.events[0].image='remote',x=>x.illustration={},x=>x.figure={},x=>x.table={rows:[]},x=>x.timeline.events[1].label='unspecified',x=>x.timeline.events[1].description='https://example.com/image']){
  const v=base();mutate(v.blocks[0].items[0]);assert.throws(()=>projectArchiveTimeline(JSON.stringify(v)),{code:'SOURCE_ONLY_MEDIA'})
 }
 const v=base();v.blocks[0].items.push(structuredClone(v.blocks[0].items[0]));assert.throws(()=>projectArchiveTimeline(JSON.stringify(v)),{code:'SOURCE_ONLY_MEDIA'})
})
