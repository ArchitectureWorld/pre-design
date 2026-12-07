import test from 'node:test'
import assert from 'node:assert/strict'
import {bindReviewedAnswerSpans as bind,applyReviewedAnswerSpans as apply} from '../src/answer-spans.mjs'

const a='section 😀Historical statement incomplete. Retain unrelated evidence here. Scope wording is overbroad. End.'
const card={finding:{answer:a},evidence:[{kind:'content',materialId:'initial-doc',quote:'The historic record stated a value in 2020.'},{kind:'context',materialId:'external',quote:'not evidence'}]}
const i1={target:'finding.answer',original:'Historical statement incomplete.',problem:'Add the historical date, not a current statement.',evidenceIndexes:[0]}
const i2={target:'finding.answer',original:'Scope wording is overbroad.',problem:'Distinguish the open choice from confirmed conditions.'}
const r={decision:'revise',issueDetails:[i2,i1]}
test('two independent review anchors, untouched middle and tail, UTF-16 match',()=>{
 const b=bind(card,r)
 assert.deepEqual(b.evidenceIndexes,[0])
 assert.equal(apply(a,b.spans,[{index:1,text:'Choice remains open.'},{index:0,text:'The 2020 record states the value.'}]),
  'section 😀The 2020 record states the value. Retain unrelated evidence here. Choice remains open. End.')
})
test('proof, decision, location and target fail closed',()=>{
 for(const rr of [{...r,decision:'pass'},{...r,issueDetails:[i2]},{...r,issueDetails:[{...i1,evidenceIndexes:[1]}]},
  {...r,issueDetails:[{...i1,evidenceIndexes:[0,0]}]},{...r,issueDetails:[{...i1,target:'finding.gaps[0]'}]},
  {...r,issueDetails:[{...i1,original:'not present'}]},{...r,issueDetails:[i1,{...i1,original:'statement incomplete.'}]}])assert.equal(bind(card,rr),null)
 assert.equal(bind({...card,finding:{answer:a+' '+a}},r),null)
})
test('partial reply, whole-document reply or changed source cannot be applied',()=>{
 const b=bind(card,r)
 for(const edits of [[{index:0,text:'edited'}],[{index:0,text:'edited'},{index:0,text:'again'}],
  [{index:0,text:'edited',answer:'whole document'},{index:1,text:'edited'}],
  [{index:0,text:i1.original},{index:1,text:'edited'}]])assert.equal(apply(a,b.spans,edits),null)
 assert.equal(apply(a.replace('Historical','Present-day'),b.spans,[{index:0,text:'edited'},{index:1,text:'edited'}]),null)
})

import {bindReviewedAnswerSentences as sentences,decodeBoundAnswerPatch as decode} from '../src/answer-spans.mjs'
test('short anchor inside a comma-delimited list covers its sentence but neither neighbor',()=>{
 const literal='已证事实应注明历史基准。早期文件对观察值与管理目标分别记载。本轮暂缓管控边界与水质管理目标适用口径的认定。其余待核边界另有记录。'
 const sc=sentences({...card,finding:{answer:literal}},{decision:'revise',issueDetails:[
  {...i1,original:'已证事实应注明历史基准。'},
  {...i2,original:'水质管理目标适用口径'}]})
 assert.deepEqual(sc.spans.map(x=>x.original),['已证事实应注明历史基准','本轮暂缓管控边界与水质管理目标适用口径的认定'])
 const patch={taskId:'t',candidateHash:'old',edits:[{index:0,text:'所载观察值采用2020基准'},{index:1,text:'本轮不确认管控边界；适用的水质管理目标仍待核'}]}
 assert.equal(decode(patch,'t','old',literal,sc),'所载观察值采用2020基准。早期文件对观察值与管理目标分别记载。本轮不确认管控边界；适用的水质管理目标仍待核。其余待核边界另有记录。')
 for(const bad of [{...patch,taskId:'other'},{...patch,candidateHash:'new'},{...patch,gaps:[]},{...patch,edits:[{index:0,text:'句子。越界'},{index:1,text:'其他'}]}])
  assert.equal(decode(bad,'t','old',literal,sc),null)
})
test('reject two anchors in the same sentence, excessive scope, or cross-sentence anchors',()=>{
 const make=(answer,issueDetails)=>sentences({...card,finding:{answer}},{decision:'revise',issueDetails})
 assert.equal(make('第一处审核原文短语，另外一处审核原文短语。',[{...i1,original:'第一处审核原文短语'},{...i2,original:'另外一处审核原文短语'}]),null)
 assert.equal(make('填'.repeat(650)+'第一处审核原文短语。',[{...i1,original:'第一处审核原文短语'}]),null)
 assert.equal(make('首句审核原文短语。其次审核原文短语。',[{...i1,original:'首句审核原文短语。其次审核原文短语'}]),null)
})
