import test from 'node:test'
import a from 'node:assert/strict'
import {groupSignedAnswerIssues,applyGroupedAnswerEdits} from '../src/review-sentence-groups.mjs'
const answer='首段保持。原文载明有加工点、规模未明；三村当时无排水设施。区域统计约4.6万亩。访客与运营者应分别访问，仅见往年记录。尾段保持。'
const issues=[
 ['有加工点、规模未明',[0]],['三村当时无排水设施',[1]],['区域统计约4.6万亩。',[2]],
 ['访客与运营者应分别访问',[3]],['仅见往年记录',[3]],
].map(([original,evidenceIndexes])=>({target:'finding.answer',original,evidenceIndexes,problem:'复核资料口径'}))
const evidence=Array.from({length:4},(_,i)=>({kind:'content',quote:'原件记载的专业依据'+i}))
const make=(detail=issues,text=answer,ev=evidence)=>groupSignedAnswerIssues(text,detail,ev)
const edits=[
 {index:0,text:'原文载明有加工点，未记载规模；在文档记载时点，三村无排水设施'},
 {index:1,text:'文档所引区域统计约4.6万亩，段落未注明统计年份'},
 {index:2,text:'拟将访客和运营者列为不同调查对象；能否成立，仍需核验'},
]
test('combines repeated review comments in each sentence without touching surrounding parts',()=>{
 const grouped=make()
 a.deepEqual(grouped.map(g=>g.issues.length),[2,1,2])
 a.deepEqual(grouped.map(g=>g.evidenceIndexes),[[0,1],[2],[3]])
 const out=applyGroupedAnswerEdits(answer,grouped,edits)
 a.equal(out,'首段保持。'+edits.map(x=>x.text).join('。')+'。尾段保持。')
})
for(const [name,act] of Object.entries({
 duplicateSource:()=>make(issues,answer+'三村当时无排水设施。'),
 fakeCitation:()=>make(issues.map((x,i)=>i?x:{...x,evidenceIndexes:[98]})),
 mixture:()=>make(issues.map((x,i)=>i?x:{...x,target:'finding.gaps[0]'})),
 crossBoundary:()=>make([{...issues[0],original:'规模未明；三村当时无排水设施。区域统计约4.6万亩'}]),
 wrongEvidenceKind:()=>make(issues,answer,[{...evidence[0],kind:'external'},...evidence.slice(1)]),
 duplicateEdit:()=>applyGroupedAnswerEdits(answer,make(),[edits[0],edits[0],edits[2]]),
 skippedEdit:()=>applyGroupedAnswerEdits(answer,make(),edits.slice(1)),
 wrongUnit:()=>applyGroupedAnswerEdits(answer,make(),[edits[0],{index:1,text:'文档所引区域统计约4.6千亩'},edits[2]]),
 missingQuantity:()=>applyGroupedAnswerEdits(answer,make(),[edits[0],{index:1,text:'文档所引区域统计待核'},edits[2]]),
 addedDate:()=>applyGroupedAnswerEdits(answer,make(),[edits[0],edits[1],{index:2,text:'拟于2026年调查访客和运营者'}]),
 addedSentence:()=>applyGroupedAnswerEdits(answer,make(),[edits[0],edits[1],{index:2,text:'拟调查访客和运营者。多写一句'}]),
 staleAnswer:()=>applyGroupedAnswerEdits(answer.replace('区域','地方'),make(),edits),
}))test('refuses '+name,()=>a.equal(act(),null))
