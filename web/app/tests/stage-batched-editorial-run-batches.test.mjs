import test from 'node:test'
import a from 'node:assert/strict'
import {runEditorialBatches} from '../src/stage-batched-editorial/run-batches.mjs'
const row=i=>({id:'outline-02-'+(i+1),sectionText:'现状航拍对应记录',sectionEvidenceIndexes:[i],items:[{paragraphs:['场景概念列出拟议体验。'],figure:{sourceId:'actual-'+i}}]})
const original=JSON.stringify({blocks:Array.from({length:7},(_,i)=>row(i))})
const check=response=>JSON.parse(response).blocks.flatMap(b=>[
 ...(/现状航拍/u.test(b.sectionText)?[{target:b.id,field:'节正文',category:'汇报用语',statement:b.sectionText}]:[]),
 ...(/场景概念/u.test(b.items[0].paragraphs[0])?[{target:b.id+'-item-1',field:'页结论',category:'汇报用语',statement:b.items[0].paragraphs[0]}]:[])
])
const makePlan=(_,issues)=>({ids:[...new Set(issues.map(x=>x.target.replace(/-item-1$/,'')))],issues,headerKeys:[]})
const revise=async slots=>({response:JSON.stringify({edits:slots.map(s=>({id:s.id,text:s.text.replace('现状航拍','鸟瞰影像').replace('场景概念','构想')}))})})
test('rechecks entire output after every batch, then returns full original structure',async()=>{
 const r=await runEditorialBatches({original,makePlan,check,revise})
 a.equal(r.modelCalls,2);a.deepEqual(check(r.response),[])
 a.deepEqual(JSON.parse(r.response).blocks.map(x=>[x.sectionEvidenceIndexes,x.items[0].figure]),JSON.parse(original).blocks.map(x=>[x.sectionEvidenceIndexes,x.items[0].figure]))
})
test('stops before a model call for unsupported problem category',async()=>{
 let called=false
 await a.rejects(runEditorialBatches({original,makePlan,check:s=>[...check(s),{target:'outline-02-1',field:'判定',category:'其他'}],revise:()=>{called=true}}),{code:'SOURCE_ONLY_EDITORIAL'})
 a.equal(called,false)
})
test('rejects new or changed unrelated findings instead of releasing partial result',async()=>{
 let checkCount=0
 await a.rejects(runEditorialBatches({original,makePlan,check:s=>{
  const v=check(s);if(++checkCount===2)v[0].statement+='不应被收下';return v
 },revise}),{code:'SOURCE_ONLY_EDITORIAL'})
 a.equal(checkCount,2)
})
