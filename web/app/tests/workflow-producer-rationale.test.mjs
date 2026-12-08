import test from 'node:test'
import a from 'node:assert/strict'
import {publicCopyIssue} from '../src/workflow-public-copy.mjs'
const processCopy=[
 '本项目由流程验收性质的合成委托发起，业主要求把本轮成果限定为有边界的方向假设与调查重点。',
 '后续实施的判断在范围备注说明。',
 '本节用于验证出图效果，交付边界见演讲备注。',
 '港区的通行条件待确认；图示限制留在制作备注中。',
 '这份报告专为测试生成链路编写。',
]
const substantive=[
 '云岭山谷为概念演示，非实测或规划意见。',
 '新建排水设施通过工程验收后方可启用。',
 '加固工程完成后，运营恢复以结构安全验收为前提。',
 '工程验收流程包括隐蔽检查与分部验收。',
 '学校搬迁后的出入口仍受消防通行条件约束。',
 '运营规则见公示牌备注。'
]
test('reject internal production rationale and output cross-references on public copy',()=>{
 for(const s of processCopy)for(const strict of [false,true])a.equal(publicCopyIssue(s,{strict,transition:false})?.category,'制作者口吻',s)
})
test('keep transparency disclaimers and real project acceptance procedures',()=>{
 for(const s of substantive)for(const strict of [false,true])a.equal(publicCopyIssue(s,{strict,transition:false}),null,s)
})

import {workflowPrompt,parseWorkflowResult} from '../src/workflow-contract.mjs'
import {draft} from './fixtures/outline.mjs'
const outline={flow:['01'],version:3,status:'confirmed',draft:draft('e8221326-e03b-4b7e-8a69-2fcd23216924'),waivers:[],retainedWaivers:[]}
test('the real writer prompt separates checks for producing a report from facts relevant to the client',()=>{
 const p=workflowPrompt({name:'区位测试'},outline,{payload:{sectionPages:true,deepReport:true}})
 a.match(p,/不能解释为何测试生成流程/u)
 a.match(p,/概念演示属性和非实测边界照常明示/u)
 a.match(p,/工程验收和开放前提照常写/u)
})
test('the actual draft parser rejects leaked page copy while preserving internal notes',()=>{
 const row=(i,heading,sectionText,content)=>({id:'outline-01-'+i,heading,sectionText,sectionEvidenceIndexes:[0],items:[{
  title:heading,paragraphs:[content],points:[i===1?'行政归属为武汉市新洲区。':'少潭河是沙河的支流。'],
  presentation:{layout:'focus',note:'用两栏对照。'},evidenceIndexes:[0]
 }],internalNotes:['出图流程验收；未补到的事项在范围备注说明。']})
 const parse=(x,y)=>parseWorkflowResult(JSON.stringify({reportTitle:'少潭河区位与水系',editorial:{subtitle:'旧街街区位与沙河水系关系',chapters:[{id:'01',heading:'少潭河区位与水系',lead:'水库坐落在旧街街。'}]},blocks:[x,y]}),outline,undefined,{requireStructured:true,sectionPages:true,requireReport:true,deepReport:true})
 const v=row(1,'水库区位','少潭河水库位于湖北省武汉市新洲区旧街街。','水库坐落在旧街街。')
 const z=row(2,'水系归属','少潭河水库位于沙河支流少潭河上。','少潭河汇入沙河水系。')
 const clean=parse(v,z);a.match(clean.blocks[0].internalNotes[0],/范围备注/u)
 const bad=structuredClone(v);bad.items[0].paragraphs.push(processCopy[0])
 a.throws(()=>parse(bad,z),e=>e.editorialFeedback?.some(f=>f.category==='制作者口吻')??false)
})
