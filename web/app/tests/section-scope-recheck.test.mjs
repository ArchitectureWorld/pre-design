import test from 'node:test'
import assert from 'node:assert/strict'
import {checkedScopeFinding} from '../src/section-scope-recheck.mjs'

test('改口径后按原判断顺序逐项核查，缺项留在原研究卡备注',()=>{
 const scope={claims:['判断甲','判断乙']},doc={finding:{answer:'核实结果',gaps:['价格待核实'],conclusions:[{originalIndex:0,text:'甲'},{originalIndex:1,text:'乙'}]}}
 const out=checkedScopeFinding(doc,scope)
 assert.deepEqual(out.finding.conclusions,[{text:'甲'},{text:'乙'}])
 assert.deepEqual(out.finding.gaps,doc.finding.gaps)
 for(const indices of [[0],[1,0],[0,0],[0,1,2]])assert.throws(()=>checkedScopeFinding({finding:{...doc.finding,conclusions:indices.map(originalIndex=>({originalIndex}))}},scope))
 assert.deepEqual(doc.finding.conclusions.map(c=>c.originalIndex),[0,1])
})
test('核证回执内的公开指标进入结论，未核实的条目保持原位并仅供内部使用',async()=>{
 const {reconciledScopeFinding}=await import('../src/section-scope-recheck.mjs')
 const doc={answer:'客流为节日时点。',assessments:[{originalIndex:0,statement:'节日记录显示客流。',evidenceIndexes:[0],internalNote:''},{originalIndex:1,statement:'',evidenceIndexes:[],internalNote:'缺少年度经营原始记录。'}]}
 const options={claims:['甲','乙'],skillIds:['C05.01'],taskId:'outline-05-1',publicEvidence:[{quote:'节日记录'}]}
 const v=reconciledScopeFinding(doc,options)
 assert.deepEqual(v.internalOnly,[1]);assert.deepEqual(v.finding.gaps,[doc.assessments[1].internalNote]);assert.equal(v.finding.conclusions.length,2)
 for(const patch of [{statement:'无证据事实'},{evidenceIndexes:[99]},{originalIndex:0}]){
  const bad=structuredClone(doc);Object.assign(bad.assessments[1],patch)
  assert.throws(()=>reconciledScopeFinding(bad,options))
 }
})
test('原任务核证允许引用已读原件提出带条件的方案，元数据不能充当场地依据',async()=>{
 const {reconciledScopeFinding}=await import('../src/section-scope-recheck.mjs')
 const scope={claims:['任务'],taskId:'outline-08-1',skillIds:['C08.01'],groundingEvidence:[{kind:'content',quote:'原件提及一处入口。'}]}
 const raw={answer:'可考虑从入口组织。',assessments:[{originalIndex:0,kind:'proposal',statement:'可考虑从入口组织。',assumptions:['须核实通行条件'],evidenceIndexes:[0],internalNote:'待核实通行条件。'}]}
 const out=reconciledScopeFinding(raw,scope);assert.equal(out.finding.conclusions[0].kind,'proposal')
 assert.deepEqual(out.finding.conclusions[0].assumptions,['须核实通行条件'])
 assert.throws(()=>reconciledScopeFinding(raw,{...scope,groundingEvidence:[{kind:'metadata'}]}))
})
test('原回复未列专业方法时由新一轮模型按核准目录声明',async()=>{
 const {reconciledScopeFinding}=await import('../src/section-scope-recheck.mjs')
 const scope={taskId:'outline-09-1',claims:['判断'],allowedSkills:['C09.01','C09.02'],groundingEvidence:[{kind:'content',quote:'原文'}]}
 const d={answer:'运营安排',assessments:[{originalIndex:0,kind:'proposal',statement:'建议安排。',assumptions:['条件'],evidenceIndexes:[0],internalNote:''}]}
 assert.throws(()=>reconciledScopeFinding(d,scope))
 assert.deepEqual(reconciledScopeFinding({...d,skillIds:['C09.02']},scope).finding.skillIds,['C09.02'])
 assert.throws(()=>reconciledScopeFinding({...d,skillIds:['C01.01']},scope))
})
test('逐项核证收到多条内部备注时逐条保留，账面有几条仍可回查',async()=>{
 const {reconciledScopeFinding}=await import('../src/section-scope-recheck.mjs')
 const r=reconciledScopeFinding({answer:'按原件。',assessments:[{originalIndex:0,statement:'可核实。',evidenceIndexes:[0],internalNote:['待核甲','待核乙']}]},
  {claims:['原判断'],taskId:'outline-05-1',skillIds:['C05.01'],publicEvidence:[{quote:'原件'}]})
 assert.deepEqual(r.finding.gaps,['待核甲','待核乙'])
})
test('真实摘要已留档时只由模型补齐逐项记录，保留原摘要与每个判断',async()=>{
 const {reconciledScopeFinding}=await import('../src/section-scope-recheck.mjs')
 const scope={taskId:'outline-11-1',claims:['核查甲'],allowedSkills:['C11.01'],groundingEvidence:[{kind:'content',quote:'原件'}],
   savedAnswer:{answer:'已归档的综合答案。'}}
 const raw={skillIds:['C11.01'],assessments:[{originalIndex:0,kind:'fact',statement:'原件情况。',evidenceIndexes:[0],assumptions:[],internalNote:''}]}
 assert.equal(reconciledScopeFinding(raw,scope).finding.answer,scope.savedAnswer.answer)
 assert.throws(()=>reconciledScopeFinding({...raw,answer:'另一个未经核对的答案。'},scope))
 assert.throws(()=>reconciledScopeFinding({...raw,assessments:[]},scope))
})
