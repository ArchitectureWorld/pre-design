import test from 'node:test'
import a from 'node:assert/strict'
import {bindDatedConclusion} from '../src/dated-conclusion-scope.mjs'
const original='本章各项记载均为2020年基准的历史记录'
const candidate={finding:{answer:'部分事项年来仍待核。',conclusions:[{kind:'inference',text:original+'，不用于确认现状。'}]},evidence:[
 {kind:'content',materialId:'same',quote:'设施于 2016 年安装。'},{kind:'content',materialId:'same',quote:'经 2017 的整治已关停。'},
 {kind:'content',materialId:'same',quote:'2021 年新列入管理名录。'}]}
const detail={target:'finding.conclusions[0]',original,evidenceIndexes:[0,1,2],
 problem:'历史事项有多个时点，不应把各项都归为2020年基准，应分别保留引用年份。'}
const review={decision:'revise',modelDecision:'revise',issueDetails:[detail],issues:['date'],modelIssues:['date']}
test('only the repeated temporal attribution is editable',()=>{
 a.deepEqual(bindDatedConclusion(candidate,review),{targets:[0],allowAnswer:false})
})
for(const [name,c,r] of [
 ['not a dates issue',candidate,{...review,issueDetails:[{...detail,problem:'改成蓝色。'}]}],
 ['duplicate citation count',{...candidate,evidence:[candidate.evidence[0],candidate.evidence[0],candidate.evidence[0]]},review],
 ['summary is also ambiguous',{...candidate,finding:{...candidate.finding,answer:original}},review],
 ['untrusted citation',{...candidate,evidence:[...candidate.evidence.slice(0,2),{...candidate.evidence[2],kind:'project_record'}]},review],
 ['no source-year difference',{...candidate,evidence:candidate.evidence.map(e=>({...e,quote:'2020年记载。'}))},review],
 ['reviewer requested multiple fields',candidate,{...review,issueDetails:[detail,{...detail,target:'finding.answer'}]}],
 ['another source',{...candidate,evidence:[...candidate.evidence.slice(0,2),{...candidate.evidence[2],materialId:'foreign'}]},review]
])test('reject '+name,()=>a.equal(bindDatedConclusion(c,r),null))
