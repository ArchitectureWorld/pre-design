import test from 'node:test'
import assert from 'node:assert/strict'
import {omitUnsupportedDeferredExample as omit} from '../src/scope-aside.mjs'
const quote='（含排放口位置、现状审批时间表）'
const answer='已知统计以历史记载为准。现状设施与审批状态的确认'+quote+'，本轮按任务范围暂缓，不列为待核补做事项；适用要求仍待查。'
const card={finding:{taskId:'x',answer,gaps:['适用要求仍待查'],conclusions:[{text:'沿用已核历史统计'}]},evidence:[{kind:'content',quote:'历史资料'}]}
const task={id:'x',scope:{cannotDo:['确认任何现状设施或审批状态']}}
const issue={target:'finding.answer',original:quote,problem:'这两个对象无直接原文；删除该括注，不改变任务范围暂缓结论。'}
const review={decision:'revise',modelDecision:'revise',issues:['引用边界'],modelIssues:['引用边界'],issueDetails:[issue]}
test('exact current scope declaration stays unchanged and only its unsupported illustrations are omitted',()=>{
 const x=omit(card,review,task)
 assert.equal(x.finding.answer,answer.replace(quote,''))
 assert.deepEqual(x.finding.conclusions,card.finding.conclusions)
 assert.deepEqual(x.finding.gaps,card.finding.gaps)
 assert.equal(x.receipt.explicitDeferredScope,task.scope.cannotDo[0])
})
test('reject unstated scope, wrong occurrence, trailing affirmation and missing explicit native edit',()=>{
 for(const r of [{...review,decision:'pass'},{...review,modelDecision:'blocked'},{...review,platformGate:{x:1}},
  {...review,issueDetails:[{...issue,target:'finding.gaps[0]'}]},
  {...review,issueDetails:[{...issue,evidenceIndexes:[0]}]},
  {...review,issueDetails:[{...issue,problem:'修改例子即可。'}]},
  {...review,issueDetails:[]}])assert.equal(omit(card,r,task),null)
 assert.equal(omit(card,review,{...task,scope:{cannotDo:['核实租金与收益']}}),null)
 assert.equal(omit({...card,finding:{...card.finding,answer:answer+quote}},review,task),null)
 assert.equal(omit({...card,finding:{...card.finding,answer:answer.replace('本轮按任务范围暂缓','本轮可以确定')}},review,task),null)
})
test('no removing numerical facts, qualifications, timing or denial',()=>{
 for(const word of ['含2020年统计','含以审批为准的范围','含不得误作项目用地','含已确认的具体口径']){
  const q='（'+word+'以及其他信息）'
  assert.equal(omit({...card,finding:{...card.finding,answer:answer.replace(quote,q)}},
   {...review,issueDetails:[{...issue,original:q}]},task),null)
 }
})

test('a neighboring independently deferred topic does not authorize dropping its qualifications',()=>{
 const special={...card,finding:{...card.finding,answer:answer.replace('现状设施与审批状态的确认','用地范围、面积与权属的核实，以及现状设施与审批状态的确认')}}
 const both={...task,scope:{cannotDo:['核实用地范围、面积与权属','确认任何现状设施或审批状态']}}
 assert.equal(omit(special,review,both).receipt.explicitDeferredScope,both.scope.cannotDo[1])
})
