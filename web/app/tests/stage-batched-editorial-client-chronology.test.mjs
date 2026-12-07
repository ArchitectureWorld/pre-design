import test from 'node:test'
import a from 'node:assert/strict'
import {prepareClientChronology} from '../src/stage-batched-editorial/client-chronology.mjs'
const photo=new Set()
function frame(pagePatch={}){
 const page={title:'水工建设沿革',paragraphs:['水工设施保留原管理定位。'],points:[],
  timeline:{events:[{label:'1920年',description:'历史记录'},{label:'1928年4月',description:'第二阶段'}]},
  presentation:{layout:'composition',note:'历史时点'},evidenceIndexes:[0,2],...pagePatch}
 return {blocks:[{id:'outline-01-1',items:[page,{title:'旁页原样'}]}]}
}
test('converts exactly one standalone archived timeline with intact dates, evidence and body',()=>{
 const before=frame(),after=prepareClientChronology(before,photo)
 const source=before.blocks[0].items[0],newPage=after.blocks[0].items[0]
 a.deepEqual(newPage.table.rows,source.timeline.events.map(e=>[e.label,e.description]))
 a.deepEqual(newPage.evidenceIndexes,source.evidenceIndexes);a.deepEqual(newPage.paragraphs,source.paragraphs)
 a.deepEqual(after.blocks[0].items[1],before.blocks[0].items[1])
 a.equal(newPage.presentation.layout,'table')
})
test('declines unsupported media, real composition, and ambiguous multiple timelines',()=>{
 for(const input of [frame({figure:{materialId:'actual-photo'}}),frame({presentation:{layout:'composition',composition:{items:[]}}}),frame({illustrations:[{id:'outside'}]})])
   a.throws(()=>prepareClientChronology(input,photo),{code:'SOURCE_ONLY_MEDIA'})
 const twice=frame();twice.blocks[0].items.push(structuredClone(twice.blocks[0].items[0]))
 a.throws(()=>prepareClientChronology(twice,photo),{code:'SOURCE_ONLY_MEDIA'})
})
