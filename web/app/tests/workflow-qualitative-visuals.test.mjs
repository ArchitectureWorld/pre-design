import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {parseWorkflowResult,workflowPrompt} from '../src/workflow-contract.mjs'
import {compileResearchPlan} from '../src/research-matrix.mjs'
import {researchFindingHash} from '../src/report-research-refs.mjs'
import {isQualitativePresentationTable,pageVisualIssue} from '../src/presentation-page-policy.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {renderNativePage} from '../src/layout-library/render.mjs'
import {draft} from './fixtures/outline.mjs'
import {compositionPackage} from './fixtures/composition.mjs'

function fixture(kind='comparison'){
 const data=draft('e8221326-e03b-4b7e-8a69-2fcd23216924')
 const chapter=data.chapters.find(chapter=>chapter.id==='07')
 chapter.tasks=['服务组织方案','开放活动方案'];chapter.cannotDo=[]
 const outline={flow:['07'],version:3,status:'confirmed',draft:data,waivers:[],retainedWaivers:[]}
 const plan=compileResearchPlan(outline)
 const proposals=[
  {kind:'proposal',text:'入口服务拟采用驻点组织。',assumptions:['以运营团队能够持续驻场为前提。']},
  {kind:'inference',text:'开放活动可作为轻量服务的候选方向。',assumptions:['以活动时段与日常通行相容为前提。']},
 ]
 const findings=plan.tasks.map((task,index)=>({taskId:task.id,skillIds:[task.skillIds[0]],status:'conditional',answer:proposals[index].text,
  conclusions:[{...proposals[index],evidenceIndexes:[]}],gaps:[...proposals[index].assumptions]}))
 const handoff={runJobId:'d8221326-e03b-4b7e-8a69-2fcd23216924',findings,evidence:[],webReads:[]}
 const refs=findings.map(finding=>({taskId:finding.taskId,conclusionIndexes:[0]}))
 const first={id:'outline-07-1',heading:'入口服务组织',sectionText:'入口服务的组织方式取决于运行安排和通行条件。',sectionEvidenceIndexes:[],researchRefs:refs,
  items:[{title:'入口服务的组织选择',paragraphs:['入口服务可以比较驻点组织与开放活动各自的成立条件。'],points:[],evidenceIndexes:[],researchRefs:refs,
   presentation:{layout:kind==='comparison'?'table':'composition',note:'把采用的方向与全部成立条件对应呈现。',visualAnchor:'入口服务',qualitativeBasis:{version:1,kind}}}],internalNotes:[]}
 const second={id:'outline-07-2',heading:'开放活动条件',sectionText:'开放活动的适用性仍取决于日常通行与活动时段是否相容。',sectionEvidenceIndexes:[],
  items:[{title:'开放活动与日常通行',paragraphs:['开放活动拟以可调整的时段衔接日常通行。'],points:[],evidenceIndexes:[],
   pageIntent:{purpose:'说明开放活动的成立条件',relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'连续正文说明使用条件。'}}],internalNotes:[]}
 const response={reportTitle:'入口服务组织方案',editorial:{subtitle:'服务方式与运行条件',chapters:[{id:'07',heading:'服务组织',lead:first.items[0].paragraphs[0]}]},blocks:[first,second]}
 const options={requireReport:true,requireStructured:true,sectionPages:true,deepReport:true,requirePageVisuals:true,researchPlan:plan,sectionHandoff:handoff,requireSectionHandoff:true,scopedResearch:{}}
 const parse=(value=response,extra={})=>parseWorkflowResult(JSON.stringify(value),outline,undefined,{...options,...extra})
 return {outline,plan,findings,handoff,response,first,options,parse}
}

function rendered(item,role){
 const pkg=compositionPackage(),page={id:item.id,number:1,chapterTitle:'服务组织',sectionTitle:'入口服务组织',item}
 pkg.layouts[0].slots=[
  {id:'heading',role:'title',rect:{x:.04,y:.04,w:.92,h:.12}},
  {id:'thesis',role:'claim',rect:{x:.04,y:.19,w:.92,h:.12}},
  {id:'relationship',role,rect:{x:.04,y:.35,w:.92,h:.52}},
  {id:'source',role:'source',rect:{x:.04,y:.93,w:.92,h:.04}},
 ]
 return new JSDOM(renderNativePage(page,resolvePage({page,globalPackage:pkg})))
}

test('正式全稿路径允许无直接引文的已审条件性对照，原生表格完整展示判断与前提',()=>{
 const {parse,findings,first}=fixture(),item=parse().blocks[0].items[0]
 assert.equal(first.items[0].table,undefined,'模型仅选择已审来源，平台负责投影')
 assert.equal(isQualitativePresentationTable(item),true)
 assert.equal(isQualitativePresentationTable({...first.items[0],table:item.table}),false,'原模型字段未经过来源版本绑定，不能作为最终视觉凭据')
 assert.equal(pageVisualIssue(item),null)
 const dom=rendered(item,'table'),doc=dom.window.document
 assert.equal(doc.querySelectorAll('table').length,1)
 assert.equal(doc.querySelectorAll('img').length,0,'有效定性对照不需要装饰照片')
 assert.deepEqual([...doc.querySelectorAll('tbody tr')].map(row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent)),findings.map(finding=>[finding.conclusions[0].text,finding.conclusions[0].assumptions[0]]))
 for(const ref of item.researchRefs)assert.equal(ref.findingHash,researchFindingHash(findings.find(finding=>finding.taskId===ref.taskId)))
 dom.window.close()
})

test('概念依赖图只连接真实已审前提与对应判断，正式renderer显示所有节点和关系',()=>{
 const {parse,findings}=fixture('dependencies'),item=parse().blocks[0].items[0]
 assert.equal(pageVisualIssue(item),null)
 const dom=rendered(item,'diagram'),doc=dom.window.document
 const labels=[...doc.querySelectorAll('[data-diagram-node]')].map(node=>node.textContent)
 for(const finding of findings)for(const text of [finding.conclusions[0].text,...finding.conclusions[0].assumptions])assert(labels.includes(text))
 assert.deepEqual([...doc.querySelectorAll('[data-diagram-edge]')].map(edge=>edge.getAttribute('data-diagram-edge')),['condition1:proposal1','condition2:proposal2'])
 assert.equal(doc.querySelectorAll('[data-diagram-relation]').length,2)
 assert.match(doc.body.textContent,/成立前提/u)
 dom.window.close()
})

test('一个有效引用不能为任意单元格、反向关系或删掉条件授权',()=>{
 for(const kind of ['comparison','dependencies']){
  const {parse,response}=fixture(kind),saved=parse().blocks[0].items[0]
  const manual=structuredClone(response)
  manual.blocks[0].items[0]={...saved};delete manual.blocks[0].items[0].id
  assert.doesNotThrow(()=>parse(manual),'复制既有受控图件仍可修订')
  if(kind==='comparison')manual.blocks[0].items[0].table.rows[0][1]='现场已经具备运营条件。'
  else [manual.blocks[0].items[0].diagram.edges[0].from,manual.blocks[0].items[0].diagram.edges[0].to]=[manual.blocks[0].items[0].diagram.edges[0].to,manual.blocks[0].items[0].diagram.edges[0].from]
  assert.throws(()=>parse(manual),/单元格、节点和连线/u)
 }
})

test('定性投影保留受限审核增加的成立条件，不把scope review条件洗掉',()=>{
 const {handoff,parse,findings}=fixture()
 const condition='以入口组织不侵占应急通道为前提。'
 handoff.scopeReviews=[{taskId:findings[0].taskId,remainingGaps:findings[0].gaps,conditions:[condition],scopeHash:'a'.repeat(64),sourceCandidateHash:'b'.repeat(64)}]
 const item=parse().blocks[0].items[0]
 assert.match(item.table.rows[0][1],/不侵占应急通道/u)
 assert.ok(item.table.rows[0][1].includes(findings[0].conclusions[0].assumptions[0]))
})

test('事实、未审、错误版本、内部项和未知来源不能以定性投影绕过审核',()=>{
 for(const mutate of [
  f=>{f.handoff.findings[0].conclusions[0]={kind:'fact',text:'入口服务已开放。',evidenceIndexes:[0],assumptions:[]};f.handoff.findings[0].status='supported'},
  f=>{f.first.items[0].researchRefs[0].findingHash='f'.repeat(64)},
  f=>{f.first.items[0].researchRefs[0].taskId='outline-08-1'},
  f=>{f.first.items[0].researchRefs[0].conclusionIndexes=[99]},
 ]){const f=fixture();mutate(f);assert.throws(()=>f.parse())}
 const f=fixture()
 assert.throws(()=>f.parse(f.response,{sectionHandoff:undefined,requireSectionHandoff:false,researchPlan:undefined,existingResearchFindings:f.findings,existingResearchReviewed:false}),/审核/u)
 assert.throws(()=>f.parse(f.response,{scopedResearch:{'outline-07-1':{groundingEvidence:false}}}),/确认范围/u)
})

test('定性例外不解锁数值、真实照片、图表或时间轴，普通事实表仍须真实引文',()=>{
 for(const text of ['预计接待120人。','拟容纳两百人。','投资约五万元。','预计提升百分之十。']){
  const f=fixture();f.findings[0].conclusions[0].text=text
  assert.throws(()=>f.parse(),/数量、比例/u)
 }
 const visuals=[
  {chart:{type:'bar',categories:['驻点','活动'],series:[{name:'客流',values:[120,220]}]}},
  {timeline:{events:[{label:'启动'},{label:'开放'}]}},
  {figure:{materialId:'00000000-0000-4000-8000-000000000001',caption:'入口服务现场'}},
 ]
 for(const media of visuals){const f=fixture();Object.assign(f.first.items[0],media);assert.throws(()=>f.parse(),/真实图片、数据图表或时间轴/u)}
 const f=fixture();delete f.first.items[0].presentation.qualitativeBasis
 f.first.items[0].table={columns:['设施','数量'],rows:[['服务点','120']]}
 assert.throws(()=>f.parse(),/实际来源依据/u)
})

test('写稿输入明确受控投影及容量边界，模型不重复制作图件数据',()=>{
 const {outline,plan,handoff}=fixture()
 const prompt=workflowPrompt({name:'入口服务'},outline,{payload:{sectionPages:true,sectionAgents:true,deepReport:true,researchPlan:plan},sectionHandoff:handoff})
 assert.match(prompt,/qualitativeBasis/u)
 assert.match(prompt,/不必重复填写图件/u)
 assert.match(prompt,/数字、比例、日期、照片/u)
 const f=fixture();f.findings[0].conclusions[0].text='拟采用入口驻点组织'.repeat(60)
 assert.throws(()=>f.parse(),/容量|结构/u)
})
