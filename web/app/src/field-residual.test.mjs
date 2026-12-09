import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareResidual,mergeResidual} from './field-residual.mjs'
const plan={source:{text:'预算为10万元。',cell:'旧说明',title:'保留原标题'},edits:[
 {slot:'s1',path:['text'],previous:'预算为10万元。'},{slot:'s2',path:['cell'],previous:'旧说明'}
]}
const reply=(text,cell)=>JSON.stringify({edits:[{slot:'s1',value:text},{slot:'s2',value:cell}]})
const issue=(projected,paths)=>({source:JSON.parse(projected),edits:paths.map(k=>({path:[k]}))})
test('retain acceptable cells, repair only bad quantity slot, preserve unrelated fields',async()=>{
 const r=await prepareResidual(plan,reply('预算为10亿元。','公开说明'),async j=>issue(j,['text']))
 assert.deepEqual(r.plan.edits.map(e=>e.slot),['s1'])
 assert.deepEqual(JSON.parse(mergeResidual(r,JSON.stringify({edits:[{slot:'s1',value:'治理预算10万元。'}]}))),{text:'治理预算10万元。',cell:'公开说明',title:'保留原标题'})
})
test('original scope survives feedback; cannot rewrite an untouched title or resend accepted slot',async()=>{
 await assert.rejects(prepareResidual(plan,reply('预算为10亿元。','公开说明'),async j=>issue(j,['title'])))
 const r=await prepareResidual(plan,reply('治理预算10万元。','仍是原件'),async j=>issue(j,['cell']))
 assert.deepEqual(r.plan.edits.map(e=>e.slot),['s2'])
 assert.throws(()=>mergeResidual(r,reply('治理预算10万元。','公开说明')))
})
test('bad archive shape and total replay are rejected before any retained state',async()=>{
 await assert.rejects(prepareResidual(plan,'{"edits":[]}',async j=>issue(j,[])))
 await assert.rejects(prepareResidual(plan,reply('预算为10亿元。','旧说明'),async j=>issue(j,['text','cell'])))
})
