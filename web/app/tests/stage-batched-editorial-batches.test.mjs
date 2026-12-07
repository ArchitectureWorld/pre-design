import test from 'node:test'
import a from 'node:assert/strict'
import {nextEditorialBatch} from '../src/stage-batched-editorial/batches.mjs'
const blocks=Array.from({length:7},(_,i)=>'outline-01-'+(i+1))
const issues=blocks.flatMap(id=>[{target:id,field:'节正文'},{target:id+'-item-1',field:'页结论'}])
const plan=()=>({ids:blocks,issues,headerKeys:[]})
test('keeps same-section edits together, stable and complete over the next batch',()=>{
 const {selected,deferred}=nextEditorialBatch(plan());a.deepEqual(selected,issues.slice(0,12));a.deepEqual(deferred,issues.slice(12))
 a.deepEqual(nextEditorialBatch({ids:blocks.slice(6),issues:deferred,headerKeys:[]}).selected,deferred)
})
test('keeps a lead and first-page structure coupled',()=>{
 const scoped=[...issues.slice(0,-2),{...issues.at(-2),field:'汇报结构'},issues.at(-1)]
 const out=nextEditorialBatch({ids:blocks,issues:scoped,headerKeys:['chapterLeads']})
 a.ok(out.selected.includes(scoped.at(-2)));a.ok(out.selected.includes(scoped.at(-1)));a.equal(out.selected.length,12)
})
test('rejects broken targets and cannot split oversized whole-report decisions',()=>{
 a.throws(()=>nextEditorialBatch({...plan(),issues:[...issues,{target:'other'}]}))
 a.throws(()=>nextEditorialBatch({...plan(),headerKeys:['decisionLedger'],issues:[...issues,{target:'标题',field:'整册分期决策'}]}))
 a.throws(()=>nextEditorialBatch(plan(),{maxBlocks:7}))
})
test('unknown issue with no block is not silently dropped',()=>{
 a.throws(()=>nextEditorialBatch({...plan(),issues:[...issues,{target:null}]}))
})
