import test from 'node:test'
import a from 'node:assert/strict'
import {evidenceBoundaryHints} from '../src/evidence-boundary.mjs'
const run=(text,quotes)=>evidenceBoundaryHints({conclusions:[{kind:'inference',text,evidenceIndexes:quotes.map((_,i)=>i)}]},quotes.map(quote=>({kind:'content',quote})))
test('historic scope does not establish present failure',()=>{
 const q=['现有材料只反映资料当期的记录和口径，未提供当前调查数据。']
 a.equal(run('五类条件当前均未满足。',q)[0].reason,'unknown-is-not-unmet')
 a.equal(run('五类条件当前均未满足。',['没有提供踏勘记录、当前土地状态或实时交通。'])[0].reason,'unknown-is-not-unmet')
 a.deepEqual(run('各项条件未核实，暂不宜进入实施性工作。',q),[])
 a.deepEqual(run('若各项条件当前均未满足，先核实依赖条件。',q),[])
 a.deepEqual(run('五类条件当前均未满足。',[...q,'专项核查确认五类条件当前均未满足。']),[])
})
test('adjacency does not imply measured loss; measured or conditional scenarios stay',()=>{
 const q=['西院空场北缘有消防通道，通道沿西院北侧边缘通过。']
 a.equal(run('可落位范围小于台账概数。',q)[0].reason,'adjacency-is-not-footprint-loss')
 a.deepEqual(run('若实测重叠，则按实核减；可落位范围待核。',q),[])
 a.deepEqual(run('可落位范围小于台账概数。',[...q,'现状测绘叠合确认占用20平方米。']),[])
})
