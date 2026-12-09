import test from 'node:test'
import assert from 'node:assert/strict'
import {preservesCopyOnlyPage} from '../src/copy-only-revision.mjs'
const item=title=>({id:'p1',title,paragraphs:['县道衔接仍需核实。','既有步道长300米。'],points:[],evidenceIndexes:[0],presentation:{layout:'points',note:'internal'}})
const doc=x=>({blocks:[{id:'outline-01-1',items:[x],internalNotes:['同一已审资料']}]})
const safe=(before,after)=>preservesCopyOnlyPage(doc(before),doc(after),'outline-01-1','p1')
test('remove only the count of drafting agenda questions from a process title',()=>{
 const next=item('山谷利用的候选方向与成立前提')
 assert.equal(safe(item('本次策划要回答的三个问题'),next),true)
 assert.equal(safe(item('本轮设计需要解决的3项问题'),next),true)
})
test('do not drop a count of real options, risks, project requirements, or measurements',()=>{
 for(const title of ['三项候选方向','本次规划要回答的3项消防问题','三个现场问题','300米步道现状'])
  assert.equal(safe(item(title),item('山谷利用的候选方向与成立前提')),false,title)
})
test('agenda edit cannot introduce a fact count, change numeric facts elsewhere, or change binding',()=>{
 const before=item('本次策划要回答的三个问题')
 assert.equal(safe(before,item('山谷利用的两个可选方向')),false)
 assert.equal(safe(before,{...item('候选方向'),paragraphs:['县道衔接仍需核实。','既有步道长500米。']}),false)
 assert.equal(safe(before,{...item('候选方向'),evidenceIndexes:[1]}),false)
 assert.equal(safe(before,item('山谷已经获得规划许可')),false)
})
