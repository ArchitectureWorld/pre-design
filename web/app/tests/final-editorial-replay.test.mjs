import test from 'node:test'
import a from 'node:assert/strict'
import {relocateSourcePhrase} from '../src/final-editorial-replay.mjs'
const first='已知条件是一处概念场地；支撑判断的唯一图件为无比例合成红线示意图，红线仅作本轮拟议示意范围基线。面积、权属与通行尚未确认。'
const out='已知条件是一处概念场地；无比例合成红线示意图所示红线仅作本轮拟议示意范围基线。面积、权属与通行尚未确认。'
const b={id:'outline-01-3',sectionText:first,items:[{title:'限制与候选',table:{rows:[['A','待核']]}}],evidenceIndexes:[0,12]}
const f={target:b.id,field:'节正文',category:'资料解释',statement:first}
const call=(blocks=[b],feedback=[f])=>relocateSourcePhrase(JSON.stringify({blocks}),feedback)
test('change one section sentence and preserve every other frozen field',()=>{
 const untouched={id:'mock-id',sectionText:'不动',items:[]}
 const r=call([b,untouched]);a.deepEqual(JSON.parse(r).blocks,[{...b,sectionText:out},untouched])
})
test('unrelated design material with non-survey qualifier is also eligible',()=>{
 const t='支撑本轮判断的唯一图件为非测绘景观示意图，虚线仅作候选步行方向。'
 const r=call([{...b,sectionText:t}],[{...f,statement:t}]);a.equal(JSON.parse(r).blocks[0].sectionText,'非测绘景观示意图所示虚线仅作候选步行方向。')
})
test('refuses multiple matches, changed target, other fields and unsupported phrases',()=>{
 const t=first+first
 a.equal(call([{...b,sectionText:t}],[{...f,statement:t}]),null)
 a.equal(call([b],[{...f,statement:'不同'}]),null)
 a.equal(call([b],[{...f,field:'页结论'}]),null)
 a.equal(call([b],[f,f]),null)
 const u='支撑判断的唯一图件为总规图件，保护区已获审批。'
 a.equal(call([{...b,sectionText:u}],[{...f,statement:u}]),null)
 const x='支撑判断的唯一图件为无比例道路示意图，路线仅作已批准的实施路线。'
 a.equal(call([{...b,sectionText:x}],[{...f,statement:x}]),null)
})
