import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWorkflowResult,workflowPrompt} from '../src/workflow-contract.mjs'
import {researchFindingHash} from '../src/report-research-refs.mjs'
import {compileResearchPlan} from '../src/research-matrix.mjs'
import {draft} from './fixtures/outline.mjs'

function fixture(){
 const data=draft('e8221326-e03b-4b7e-8a69-2fcd23216924')
 data.chapters.find(c=>c.id==='01').tasks=['入口与场地']
 data.chapters.find(c=>c.id==='02').tasks=['周边服务与到达']
 data.evidence=[
  {...data.evidence[0],quote:'南侧入口连接既有街道。'},
  {...data.evidence[0],filename:'周边服务.txt',quote:'入口周边有可利用的服务空间。'},
  {...data.evidence[0],filename:'绿化范围.txt',quote:'北侧街道保留连续绿化带。'},
 ]
 const outline={flow:['01','02'],version:3,status:'confirmed',draft:data,waivers:[],retainedWaivers:[]}
 const plan=compileResearchPlan(outline)
 const findings=plan.tasks.map((task,i)=>({taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',answer:data.evidence[i].quote,
  conclusions:[{kind:'fact',text:data.evidence[i].quote,evidenceIndexes:[i],assumptions:[]},
   ...(i?[{kind:'fact',text:data.evidence[2].quote,evidenceIndexes:[2],assumptions:[]}]:[])],gaps:[]}))
 const refs=[{taskId:'outline-02-1',conclusionIndexes:[0]}]
 const block={id:'outline-01-1',heading:'入口服务组织',sectionText:'首期服务拟沿南侧入口集中布置。',sectionEvidenceIndexes:[0,1],researchRefs:refs,
  items:[{title:'南侧入口服务',paragraphs:['南侧入口承接既有街道。','入口周边集中了可利用的服务空间。'],points:[],evidenceIndexes:[0,1],researchRefs:refs,
   pageIntent:{purpose:'说明首期服务集中布置的依据',relationship:'spatial',visualPriority:'text'},presentation:{layout:'columns',note:'两段连续说明入口条件与服务组织。'}}],internalNotes:[]}
 const options={requireStructured:true,requireReport:true,sectionPages:true,deepReport:true,existingResearchFindings:findings,existingResearchReviewed:true,scopedResearch:{}}
 const parse=(value=block,extra={})=>parseWorkflowResult(JSON.stringify({blocks:[value]}),outline,block.id,{...options,...extra})
 return {outline,plan,findings,block,options,parse}
}

test('正式页综合两项已审成果，连续正文无需附加并列要点，页面任务保持到输出',()=>{
 const {block,findings,parse}=fixture(),result=parse().blocks[0]
 assert.deepEqual(result.items[0].paragraphs,block.items[0].paragraphs)
 assert.deepEqual(result.items[0].points,[])
 assert.deepEqual(result.items[0].pageIntent,block.items[0].pageIntent)
 assert.equal(result.researchRefs[0].findingHash,researchFindingHash(findings[1]))
 assert.equal(result.items[0].researchRefs[0].findingHash,researchFindingHash(findings[1]))
})
test('没有声明结论引用，不能借用另一任务的证据',()=>{
 const {block,parse}=fixture();delete block.researchRefs;delete block.items[0].researchRefs
 assert.throws(()=>parse(),error=>error.editorialFeedback?.some(x=>x.field==='研究依据'))
})
test('节正文和每页分别声明来源，邻页或节引用不会扩大当前页权限',()=>{
 const {block,parse}=fixture()
 const sectionOnly=structuredClone(block);delete sectionOnly.items[0].researchRefs
 assert.throws(()=>parse(sectionOnly),error=>error.editorialFeedback?.some(x=>x.target==='outline-01-1-item-1'&&x.field==='研究依据'))
 const pageOnly=structuredClone(block);delete pageOnly.researchRefs
 assert.throws(()=>parse(pageOnly),error=>error.editorialFeedback?.some(x=>x.target===block.id&&x.field==='研究依据'))
 const wrongConclusion=structuredClone(block);wrongConclusion.items[0].evidenceIndexes=[0,2]
 assert.throws(()=>parse(wrongConclusion),error=>error.editorialFeedback?.some(x=>x.target==='outline-01-1-item-1'&&x.field==='研究依据'))
})
test('多专业引用拒绝未审交接与旧版本，并保留历史单卡行为',()=>{
 const {block,parse}=fixture()
 assert.throws(()=>parse(block,{existingResearchReviewed:false}),/审核/)
 const stale=structuredClone(block);stale.researchRefs[0].findingHash='b'.repeat(64)
 assert.throws(()=>parse(stale),/版本/)
 const legacy=structuredClone(block);delete legacy.researchRefs;delete legacy.items[0].researchRefs;delete legacy.items[0].pageIntent
 legacy.sectionEvidenceIndexes=[0];legacy.items[0].evidenceIndexes=[0];legacy.items[0].points=['服务空间沿既有街道组织。']
 assert.doesNotThrow(()=>parse(legacy))
})
test('写作提示给出可引用的原结论序号与版本，鼓励跨专业组织且不开放全局证据',()=>{
 const {outline,plan,findings}=fixture()
 const job={payload:{blockId:'outline-01-1',sectionPages:true,sectionAgents:true,deepReport:true,researchPlan:plan},
  sectionHandoff:{runJobId:'d8221326-e03b-4b7e-8a69-2fcd23216924',findings,evidence:[],webReads:[]}}
 const prompt=workflowPrompt({name:'入口组织测试'},outline,job)
 const input=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.equal(input.approvedConclusions.find(c=>c.taskId==='outline-02-1'&&c.conclusionIndex===1).text,findings[1].conclusions[1].text)
 assert.equal(input.approvedConclusions[0].findingHash,researchFindingHash(findings[0]))
 assert.match(prompt,/researchRefs/)
 assert.match(prompt,/pageIntent/)
 assert.doesNotMatch(prompt,/不因全局 evidence 中存在而跨节借用|普通版式还须提供上屏要点/)
})
test('继承已审成果时模型不能用新研究卡套用旧的审核状态',()=>{
 const {outline,plan,findings,block,options}=fixture()
 const forged=structuredClone(findings)
 forged[1].conclusions[0].text='未经审核的新判断。'
 const changed=structuredClone(block)
 changed.researchRefs[0].findingHash=researchFindingHash(forged[1])
 changed.items[0].researchRefs[0].findingHash=researchFindingHash(forged[1])
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[changed],researchFindings:forged}),outline,block.id,
  {...options,researchPlan:plan}),/已审核/)
})
test('继承写作目录继续保留公开来源范围，混合来源结论不会在修订时重新出现',()=>{
 const {outline,findings}=fixture()
 const inherited={reviewStatus:'approved',findings,reportReferenceScopes:{'outline-02-1':{groundingEvidence:false}}}
 const prompt=workflowPrompt({name:'入口组织测试'},outline,{payload:{blockId:'outline-01-1',sectionPages:true,deepReport:true,inheritedResearch:inherited}})
 const input=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.ok(input.approvedConclusions.some(c=>c.taskId==='outline-01-1'))
 assert.ok(!input.approvedConclusions.some(c=>c.taskId==='outline-02-1'))
})
test('旧稿没有来源范围时保留已审单卡修订，隐藏跨专业目录且拒绝新增引用和研究回写',()=>{
 const {outline,plan,findings,block,options,parse}=fixture()
 const inheritedResearch={reviewStatus:'approved',findings}
 const prompt=workflowPrompt({name:'历史入口成果'},outline,{payload:{blockId:block.id,sectionPages:true,deepReport:true,inheritedResearch}})
 const input=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.equal(input.approvedConclusions,undefined)
 assert.throws(()=>parse(block,{scopedResearch:undefined}),/未保存.*来源范围/u)
 const single=structuredClone(block)
 delete single.researchRefs;delete single.items[0].researchRefs
 single.sectionEvidenceIndexes=[0];single.items[0].evidenceIndexes=[0]
 assert.doesNotThrow(()=>parse(single,{scopedResearch:undefined}))
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[single],researchFindings:findings}),outline,block.id,
  {...options,researchPlan:plan,scopedResearch:undefined}),/已审核/u)
})
