import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import * as repair from '../src/workflow-table-envelope.mjs'
const hash=s=>createHash('sha256').update(s).digest('hex'), base='outline-04-2', ids=[base+'-item-1',base+'-item-2']
const columns=['方向','条件','替代']
const sample=(id,i)=>({id,title:'可行性方向 '+i,paragraphs:['条件未核，仅为设想。'],table:{columns,rows:[['选项，'+i,'待核','不实施'],['选项 \"乙\"','须确认','暂缓']]}})
const doc={blocks:[{id:base,items:ids.map(sample)}]},good=JSON.stringify(doc)
const damage=s=>s.replaceAll(',"rows":[',',')
const req=s=>({response:s,responseHash:hash(s),blockId:base,itemIds:ids})
test('recovers the exact missing rows boundary, with no cell or wording modification',()=>{
 const bad=damage(good), out=repair.recoverBareTableRows(req(bad))
 assert.equal(typeof out?.response,'string')
 assert.deepEqual(JSON.parse(out.response),doc)
 assert.equal(out.response,good)
 assert.equal(out.repairedTables,2)
})
test('already valid, changed hash, wrong scope or malformed row width stays rejected',()=>{
 for(const r of [req(good),{...req(damage(good)),responseHash:hash(good)},{...req(damage(good)),blockId:'outline-04-3'},
 {...req(damage(good)),itemIds:[...ids].reverse()},req(damage(good).replace(',"不实施"]',']')),req(damage(good)+' trailing')]){
   assert.equal(repair.recoverBareTableRows(r),null)
 }
})
test('rejects arbitrary envelopes, unrelated format corruption and preexisting duplicate rows keys',()=>{
 const wrong=damage(good)
 assert.equal(repair.recoverBareTableRows(req('{"flag":1,'+wrong.slice(1))),null)
 assert.equal(repair.recoverBareTableRows(req(wrong.replace(',"title":"可行性方向 0"',',"broken":'))),null)
 const maskedRows=wrong.replace(']}},{"id"',']],"rows":[["改写","条件","替代"]]}},{"id"')
 assert.notEqual(maskedRows,wrong)
 assert.equal(repair.recoverBareTableRows(req(maskedRows)),null)
 const dup=good.replaceAll(',"rows":[',',"rows":[],"rows":[')
 assert.equal(repair.recoverBareTableRows(req(dup)),null)
})
