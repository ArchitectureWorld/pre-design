import test from 'node:test'
import assert from 'node:assert/strict'
import {verifyCoverage} from '../src/coverage.mjs'
const expected=[
 {key:'elev',names:['高程','高程与地形']},{key:'object',names:['现状地物']},
 {key:'access',names:['通行与出入口','通行与出入']},{key:'infra',names:['基础设施']},{key:'environment',names:['自然环境']}
]
const labels=['高程与地形','现状地物','通行与出入','基础设施','自然环境']
const ids=expected.map(x=>x.key)
const rows=labels.map(x=>[x,'待核：待踏勘后判断'])
const bindings=ids.map((key,row)=>({key,row,column:0,status:'pending'}))
const good={mode:'complete',expected,bindings,target:{kind:'table',rows}}
test('five visible, explicit pending rows cover the declared source',()=>assert.equal(verifyCoverage(good).ok,true))
test('boundary line cannot silently replace environment',()=>{
 const v=verifyCoverage({...good,bindings:bindings.slice(0,4),target:{kind:'table',rows:[...rows.slice(0,4),['方位与拟议边界对照','待核']]}})
 assert.equal(v.ok,false);assert.deepEqual(v.missing,['environment'])
})
test('metadata cannot label a wrong physical cell as the missing item',()=>{
 const v=verifyCoverage({...good,target:{kind:'table',rows:[...rows.slice(0,4),['方位与拟议边界对照','待核']]}})
 assert.equal(v.ok,false);assert.deepEqual(v.missing,['environment'])
})
test('the mapped node has to exist and expose its pending state',()=>{
 const nodes=labels.map((label,i)=>({id:'n'+i,label:'待核：'+label}))
 const config={mode:'complete',expected,bindings:ids.map((key,i)=>({key,nodeId:'n'+i,status:'pending'})),target:{kind:'diagram',nodes}}
 assert.equal(verifyCoverage(config).ok,true)
 nodes[4].label='自然环境'
 assert.equal(verifyCoverage(config).ok,false)
})
test('a declared subset must point to a checked complete sibling',()=>{
 const x={mode:'subset',expected,bindings:bindings.slice(0,4),target:{kind:'table',rows:rows.slice(0,4),scopeText:'四项节选，完整清单见现场待核事项',fullListId:'full'},omitted:['environment']}
 assert.equal(verifyCoverage(x).ok,false)
 assert.equal(verifyCoverage({...x,full:{id:'full',title:'现场待核事项',bindings,target:{kind:'table',rows}}}).ok,true)
 assert.equal(verifyCoverage({...x,target:{...x.target,scopeText:'清单'}}).ok,false)
 assert.equal(verifyCoverage({...x,omitted:[]}).ok,false)
})
test('partial selection is not a default requirement for unrelated pages',()=>assert.deepEqual(verifyCoverage({mode:'independent'}),{ok:true,skipped:true}))
test('missing input, duplicate keys and duplicate physical bindings fail closed',()=>{
 assert.equal(verifyCoverage({...good,expected:[]}).ok,false)
 assert.equal(verifyCoverage({...good,expected:[...expected,expected[0]]}).ok,false)
 assert.equal(verifyCoverage({...good,bindings:[...bindings,bindings[0]]}).ok,false)
})
test('second domain uses its own names; no site-specific number is built in',()=>{
 const expected=[{key:'retain',names:['维持原位']},{key:'remote',names:['库外展陈']}]
 const target={kind:'table',rows:[['维持原位','有前提'],['库外展陈','拟议']]}
 const bindings=[{key:'retain',row:0,column:0,status:'mapped'},{key:'remote',row:1,column:0,status:'mapped'}]
 assert.equal(verifyCoverage({mode:'complete',expected,bindings,target}).ok,true)
})
const actionSources=[
 {key:'access',names:['通达'],action:{key:'check-access',names:['核对出入口']}},
 {key:'environment',names:['环境'],action:{key:'check-environment',names:['调查排水与植被']}},
]
const actionNodes=[
 {id:'access',label:'待核：通达'},{id:'environment',label:'待核：环境'},
 {id:'gate',label:'核对出入口'},{id:'survey',label:'调查排水与植被'},
]
const actionEdges=[{from:'access',to:'gate'},{from:'environment',to:'survey'}]
const actionBindings=[
 {key:'access',nodeId:'access',status:'pending',actionId:'gate'},
 {key:'environment',nodeId:'environment',status:'pending',actionId:'survey'},
]
const actionInput={mode:'complete',expected:actionSources,bindings:actionBindings,
 target:{kind:'diagram',nodes:actionNodes,edges:actionEdges}}
test('a trusted action proof detects a swapped arrow despite having all labels',()=>{
 const wrongEdges=[{from:'access',to:'survey'},{from:'environment',to:'gate'}]
 const got=verifyCoverage({...actionInput,target:{...actionInput.target,edges:wrongEdges}})
 assert.equal(got.ok,false);assert.deepEqual(got.missing,['access','environment'])
})
test('an orphaned category is not a verified handoff',()=>{
 const got=verifyCoverage({...actionInput,target:{...actionInput.target,edges:[actionEdges[0]]}})
 assert.equal(got.ok,false);assert.deepEqual(got.missing,['environment'])
})
test('reordering or annotated line-breaks do not invalidate the same relation',()=>{
 const nodes=actionNodes.toReversed().map(x=>({...x,label:x.label.replace('出入','出\n入')}))
 const got=verifyCoverage({...actionInput,bindings:actionBindings.toReversed(),target:{...actionInput.target,nodes,edges:actionEdges.toReversed()}})
 assert.equal(got.ok,true)
})
test('a forged action ID or additional wrong outgoing arrow cannot qualify',()=>{
 const bindings=[actionBindings[0],{...actionBindings[1],actionId:'gate'}]
 assert.equal(verifyCoverage({...actionInput,bindings}).ok,false)
 const edges=[...actionEdges,{from:'environment',to:'gate'}]
 assert.equal(verifyCoverage({...actionInput,target:{...actionInput.target,edges}}).ok,false)
})
test('a shared approved action is allowed with two visible links',()=>{
 const shared={key:'joint',names:['联合踏勘']}
 const expected=actionSources.map(x=>({...x,action:shared}))
 const nodes=[...actionNodes.slice(0,2),{id:'joint',label:'联合踏勘'}]
 const edges=nodes.slice(0,2).map(x=>({from:x.id,to:'joint'}))
 const bindings=actionBindings.map(x=>({...x,actionId:'joint'}))
 assert.equal(verifyCoverage({mode:'complete',expected,bindings,target:{kind:'diagram',nodes,edges}}).ok,true)
})
