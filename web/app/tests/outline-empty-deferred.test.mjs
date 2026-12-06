import test from 'node:test'
import assert from 'node:assert/strict'
import { draft,readFixture } from './fixtures/outline.mjs'
const material={id:'a3a94266-8b52-4ffb-bfef-9377f98e497d',filename:'任务书.txt',sha256:'a'.repeat(64),bytes:12,sourceRelativePath:'原始资料/a/任务书.txt'}
import * as outline from '../src/outline-contract.mjs'
test('不做的章可以没有任务；纳入和确认的章仍必须有真实任务',()=>{
 const input=draft(material.id),parse=()=>outline.parseOutline(JSON.stringify(input),[material],[readFixture(material)])
 for(const disposition of ['defer','exclude']){
  input.chapters[3].disposition=disposition
  input.chapters[3].readiness='limited'
  input.chapters[3].cannotDo=['现有资料不能确认需求规模']
  input.chapters[3].unlockWhen=['取得同口径的需求调查后复核']
  input.chapters[3].tasks=[]
  assert.deepEqual(parse().chapters[3].tasks,[])
 }
 input.chapters[3].disposition='include'
 assert.throws(parse,e=>e.code==='OUTLINE_INVALID'&&e.outlineSchemaIssues.some(x=>x.path==='chapters.3.tasks'))
 const state={version:2,inputHash:'a'.repeat(64),status:'draft',flow:['04'],flowReviewed:true,draft:{...input,questions:[]}}
 assert.throws(()=>outline.assertOutlineConfirmable(state,{version:2,inputHash:state.inputHash}),/任务/)
})
