import test from 'node:test'
import assert from 'node:assert/strict'
import {sectionPrompt,sectionCandidate} from '../src/section-agents.mjs'
import {workflowPrompt} from '../src/workflow-contract.mjs'
import {draft} from './fixtures/outline.mjs'
import {createHash} from 'node:crypto'

const rule='把并列证据与包含关系分开'
const task={id:'outline-02-1',chapterId:'02',title:'范围与联系',skillIds:['C02.01'],depth:'inventory'}
const text='规划区面积60公顷。场外联络线由园区出口至市区车站，全长8公里。'
const file={sourceId:'a',name:'范围资料.txt',path:'原始资料/a',kind:'material',sha256:createHash('sha256').update(text).digest('hex')}
const materialRead={contentHash:file.sha256,sourceRelativePath:file.path,status:'ok',kind:'text',startLine:1,endLine:1,text}
const record={finding:{taskId:task.id,skillIds:['C02.01'],status:'supported',answer:text,
 conclusions:[{kind:'fact',text,evidenceIndexes:[0],assumptions:[]}],gaps:[]},
 materials:[{materialId:file.sourceId,quote:text,summary:text,startLine:1,endLine:1}]}
const j={payload:{researchPlan:{skillCatalog:[{id:'C02.01',name:'区域联系'}]}}},p={name:'项目'},o={draft:{conditions:[]}}
const context={baseEvidence:[],upstream:[],fileReadiness:[]}
test('research and independent review receive the same separate-scope rule and it preserves conditional exploration',()=>{
 const candidate=sectionCandidate(JSON.stringify(record),{task,baseEvidence:[],materials:[file],materialReads:[materialRead],webReads:[]})
 const research=sectionPrompt({spec:task,role:'research'},p,o,j,[file],context,'',false)
 const review=sectionPrompt({spec:task,candidate,role:'review'},p,o,j,[],null,'',false)
 for(const prompt of [research,review]){
  assert.ok(prompt.includes(rule))
  assert.match(prompt,/在区内|属于|穿越/u)
  assert.match(prompt,/证据充分的包含关系照常保留/u)
  assert.match(prompt,/不阻断可独立表达的事实和条件性设想/u)
 }
});
test('final writer verifies relation and time both in adjacent text and table cells',()=>{
 const state={version:6,inputHash:'hash',confirmedAt:'2026-11-04T06:00:00Z',status:'confirmed',flow:['03','01'],draft:draft('e8221326-e03b-4b7e-8a69-2fcd23216924'),waivers:[],retainedWaivers:[]}
 const prompt=workflowPrompt(p,state,{payload:{}})
 assert.ok(prompt.includes(rule))
 assert.match(prompt,/跨表头、单元格和正文/u)
 assert.match(prompt,/记录时点不能转嫁/u)
 assert.doesNotMatch(prompt,/25\.98|少潭河|4\.6公里/u)
});
