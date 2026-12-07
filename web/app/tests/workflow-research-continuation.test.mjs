import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {parseWorkflowResult,workflowPrompt,workflowTargets,renderWorkflowArtifact} from '../src/workflow-contract.mjs'
import {compileResearchPlan} from '../src/research-matrix.mjs'
import {draft} from './fixtures/outline.mjs'

const registry=JSON.parse(readFileSync(new URL('../src/dossier/capability-registry.json',import.meta.url)))
const sectionTitle=id=>registry.sections.find(section=>section.id===id).title

function fixture(){
 const data=draft('e8221326-e03b-4b7e-8a69-2fcd23216924')
 for(const chapter of data.chapters){chapter.tasks=['所在地与入口','水系与环境'];chapter.cannotDo=[]}
 data.evidence=[
  {...data.evidence[0],quote:'场地入口位于南侧街道。'},
  {...data.evidence[0],quote:'北侧溪流沿场地边缘流过。'},
  {...data.evidence[0],quote:'未采用的候选材料声称案例已取得长期收益。'},
 ]
 const outline={flow:['01','05','10'],version:3,status:'confirmed',draft:data,waivers:[],retainedWaivers:[]}
 const plan=compileResearchPlan(outline)
 const findings=plan.tasks.filter(task=>task.chapterId==='01').map((task,index)=>({taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',answer:data.evidence[index].quote,
  conclusions:[{kind:'fact',text:data.evidence[index].quote,evidenceIndexes:[index],assumptions:[]}],gaps:[]}))
 const deferredTasks=plan.tasks.filter(task=>task.chapterId!=='01').map((task,index)=>({taskId:task.id,title:task.title,reason:index===0?'missing_input':'dependency',
  gaps:index===0?Array.from({length:10},(_,i)=>'尚缺案例原始信息及现场条件说明'+i+'：'+'原始记录中的具体限制'.repeat(15)):['前置任务尚无通过审核的结果。'],dependsOn:[]}))
 const handoff={runJobId:'d8221326-e03b-4b7e-8a69-2fcd23216924',researchContinuationVersion:1,completion:'partial',findings,deferredTasks,
  sourceVersions:findings.map((finding,index)=>({taskId:finding.taskId,candidateHash:String(index+1).repeat(64)})),evidence:[],webReads:[]}
 const paragraphs=['南侧入口与街道直接相邻。','溪流沿北侧边缘延伸。']
 const blocks=workflowTargets(outline,{sectionPages:true}).map(target=>{
  if(target.chapterId!=='01')return {id:target.id,heading:'模型自定暂缓题名',publication:'notes-only',items:[],missingData:['模型自行缩减的缺口'],internalNotes:['模型补写的内部判断']}
  const index=target.taskIndex
  return {id:target.id,heading:index?'溪流环境':'入口区位',sectionText:index?'溪流构成场地北侧的环境联系。':'场地南侧与入口街道相邻。',sectionEvidenceIndexes:[index],
   items:[{title:index?'北侧溪流联系':'南侧入口位置',paragraphs:[paragraphs[index]],points:[],evidenceIndexes:[index],
    pageIntent:{purpose:'说明场地已知条件',relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'用正文清楚陈述已核实关系。'}}],internalNotes:[]}
 })
 const response={reportTitle:'场地条件阶段成果',editorial:{subtitle:'入口与溪流联系',chapters:[{id:'01',heading:'场地条件',lead:paragraphs[0]}]},blocks}
 const options={requireReport:true,requireStructured:true,sectionPages:true,deepReport:true,requirePageVisuals:true,requireDecisionLedger:true,
  researchPlan:plan,sectionHandoff:handoff,requireSectionHandoff:true,researchContinuationVersion:1,scopedResearch:{}}
 const parse=(value=response,extra={})=>parseWorkflowResult(JSON.stringify(value),outline,undefined,{...options,...extra})
 return {outline,plan,findings,handoff,response,blocks,options,parse}
}

test('部分已审交接正常成稿，原任务全部保留，暂缓缺口由服务器完整固定',()=>{
 const {parse,plan,handoff,response}=fixture(),before=structuredClone({plan,handoff,response}),result=parse()
 assert.deepEqual(result.blocks.map(block=>block.sourceTaskId),plan.tasks.map(task=>task.id))
 assert.equal(result.blocks.filter(block=>block.publication!=='notes-only').length,2)
 assert.deepEqual(result.researchFindings,handoff.findings,'暂缓任务不伪造为研究卡')
 for(const deferred of handoff.deferredTasks){
  const block=result.blocks.find(block=>block.sourceTaskId===deferred.taskId)
  assert.equal(block.title,deferred.title)
  assert.equal(block.publication,'notes-only');assert.equal(block.body,'')
  assert.deepEqual(block.items,[]);assert.deepEqual(block.evidenceIndexes,[])
  assert.deepEqual(block.missingData,deferred.gaps)
  assert.ok(deferred.gaps.every(gap=>block.internalNotes.includes(gap)))
  assert.ok(!block.internalNotes.includes('模型补写的内部判断'))
 }
 assert.equal(result.blocks.find(block=>block.id==='outline-05-1').missingData.length,10,'缺口不受模型8条/100字显示限制而丢失')
 assert.deepEqual({plan,handoff,response},before,'不重写冻结计划或已审卡')
 assert.deepEqual(result.editorial.chapters.map(chapter=>chapter.id),['01'],'暂缓案例和实施章不强编首句、caseCoverage或决策表')
})

test('旧版本、未知版本、不完整覆盖和无已审成果不能启用部分成果写稿',()=>{
 const f=fixture()
 for(const researchContinuationVersion of [undefined,0,2,'1'])assert.throws(()=>f.parse(f.response,{researchContinuationVersion}),/版本/u)
 for(const mutate of [
  h=>{h.researchContinuationVersion=2},
  h=>{h.deferredTasks.pop()},
  h=>{h.deferredTasks.push(h.deferredTasks[0])},
  h=>{h.completion='completed'},
  h=>{h.findings=[];h.sourceVersions=[]},
  h=>{h.sourceVersions[0].taskId=h.deferredTasks[0].taskId},
 ]){const value=fixture();mutate(value.handoff);assert.throws(()=>value.parse())}
})

test('暂缓节不能借正文、跨专业引用、情景假设或局部修订重新获得发布权限',()=>{
 for(const mutate of [
  block=>{block.researchRefs=[{taskId:'outline-01-1',conclusionIndexes:[0]}]},
  block=>{block.sectionEvidenceIndexes=[0]},
  block=>{delete block.publication;delete block.missingData;block.sectionText='候选方案已经可实施。';block.items=[{title:'拟实施方案',paragraphs:['候选方案已经具备全部条件。'],points:[],evidenceIndexes:[0]}]},
 ]){const f=fixture();mutate(f.response.blocks.find(block=>block.id==='outline-05-1'));assert.throws(()=>f.parse(f.response,{allowAssumptions:true}))}
 const f=fixture(),target=f.response.blocks.find(block=>block.id==='outline-05-1')
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[target]}),f.outline,target.id,{...f.options,itemId:target.id+'-item-1'}),/暂缓/u)
 const missing=structuredClone(f.response);missing.blocks=missing.blocks.filter(block=>block.id!=='outline-05-1')
 assert.throws(()=>f.parse(missing),/完整/u)
})

test('已审节仍不能使用暂缓任务或可见的未采用全局证据',()=>{
 const f=fixture()
 const unsafe=structuredClone(f.response);unsafe.blocks[0].items[0].evidenceIndexes=[2]
 assert.throws(()=>f.parse(unsafe),error=>error.editorialFeedback?.some(issue=>issue.field==='研究依据'))
 unsafe.blocks[0].items[0].researchRefs=[{taskId:'outline-05-1',conclusionIndexes:[0]}]
 assert.throws(()=>f.parse(unsafe),/不在本轮已审成果/u)
 unsafe.researchFindings=f.findings
 assert.throws(()=>f.parse(unsafe),/原样保存/u)
})

test('已有可公开结论的新版节不能全藏为备注，受限来源没有公开结论时保留旧选择',()=>{
 const f=fixture(),response=structuredClone(f.response)
 response.blocks[0]={id:'outline-01-1',heading:'入口区位',publication:'notes-only',items:[],internalNotes:['省略已审结论。']}
 response.editorial.chapters[0].lead=response.blocks[1].items[0].paragraphs[0]
 assert.throws(()=>f.parse(response),error=>error.editorialFeedback?.some(issue=>issue.target==='outline-01-1'&&issue.field==='已审成果'))
 assert.doesNotThrow(()=>f.parse(response,{scopedResearch:{'outline-01-1':{groundingEvidence:false}}}),'确认范围内没有可公开结论时不强制发布')
})

test('部分成果的提示词保留原选择范围，只向写作者开放已审结论与公开章',()=>{
 const {outline,plan,handoff}=fixture()
 const prompt=workflowPrompt({name:'阶段成果'},outline,{payload:{sectionPages:true,sectionAgents:true,deepReport:true,researchPlan:plan,researchContinuationVersion:1},sectionHandoff:handoff})
 const input=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.deepEqual(input.flow,outline.flow)
 assert.equal(input.tasks.length,plan.tasks.length)
 assert.deepEqual(input.reportableChapterIds,['01'])
 assert.equal(input.tasks.find(task=>task.id==='outline-01-1').requiredPublication,'public')
 assert.deepEqual(input.tasks.filter(task=>task.publication==='notes-only').map(task=>task.sourceTaskId),handoff.deferredTasks.map(task=>task.taskId))
 assert.deepEqual(new Set(input.approvedConclusions.map(conclusion=>conclusion.taskId)),new Set(handoff.findings.map(finding=>finding.taskId)))
 assert.match(prompt,/暂缓任务仍须原位返回/u)
 assert.match(prompt,/其余已审任务正常写稿/u)
 assert.throws(()=>workflowPrompt({name:'历史任务'},outline,{payload:{sectionPages:true,sectionAgents:true,researchPlan:plan},sectionHandoff:handoff}),/版本/u)
})

test('后续修订继承原计划与暂缓边界，已审节能改写且不会回写成新未审研究',()=>{
 const {outline,plan,handoff,response,findings}=fixture()
 const inherited={...handoff,plan,reviewStatus:'approved',reportReferenceScopes:{}}
 const options={requireReport:true,requireStructured:true,sectionPages:true,deepReport:true,requirePageVisuals:true,researchPlan:plan,researchContinuationVersion:1,
  existingResearchFindings:findings,existingResearchReviewed:true,existingResearchContinuation:inherited,scopedResearch:{}}
 const result=parseWorkflowResult(JSON.stringify({blocks:[response.blocks[0]]}),outline,'outline-01-1',options)
 assert.equal(result.researchFindings,undefined)
 assert.equal(result.blocks[0].items.length,1)
 const deferred=structuredClone(response.blocks[2])
 deferred.publication=undefined;deferred.missingData=undefined;deferred.sectionText='已具备建设条件。';deferred.sectionEvidenceIndexes=[0]
 deferred.items=structuredClone(response.blocks[0].items)
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[deferred]}),outline,deferred.id,options),/暂缓/u)
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[response.blocks[0]]}),outline,'outline-01-1',{...options,researchPlan:undefined}),/原计划/u)
 const prompt=workflowPrompt({name:'阶段成果修订'},outline,{payload:{blockId:'outline-01-1',sectionPages:true,deepReport:true,researchPlan:plan,researchContinuationVersion:1,inheritedResearch:inherited}})
 const input=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.equal(input.tasks.length,1)
 assert.match(prompt,/研究未重跑/u)
 assert.doesNotMatch(prompt,/请先形成每个任务的 researchFindings/u)
})

test('旧完整交接和旧已审修订继续兼容，导出仅为新版部分成果增加范围说明',()=>{
 const f=fixture(),outline={...f.outline,flow:['01']},plan={...f.plan,tasks:f.plan.tasks.filter(task=>task.chapterId==='01')}
 const handoff={runJobId:f.handoff.runJobId,findings:f.findings,evidence:[],webReads:[]}
 const response={...f.response,blocks:f.response.blocks.slice(0,2)}
 assert.doesNotThrow(()=>parseWorkflowResult(JSON.stringify(response),outline,undefined,{...f.options,researchPlan:plan,sectionHandoff:handoff,researchContinuationVersion:undefined}))
 assert.doesNotThrow(()=>parseWorkflowResult(JSON.stringify({blocks:[response.blocks[0]]}),outline,'outline-01-1',{
  requireStructured:true,sectionPages:true,deepReport:true,existingResearchReviewed:true,existingResearchFindings:f.findings,existingResearchContinuation:{findings:f.findings,reviewStatus:'approved'},scopedResearch:{}}))
 const result=f.parse(),doc={id:'draft',projectName:'场地阶段成果',version:1,outlineVersion:3,createdAt:'2026-12-07',flow:f.outline.flow,
  chapters:f.outline.draft.chapters,blocks:result.blocks,evidence:result.evidence,limitations:[],research:{...f.handoff,plan:f.plan}}
 for(const format of ['md','html']){
  assert.match(renderWorkflowArtifact(doc,format),/阶段成果 · 2 项专题成果，4 项待深化/u)
  assert.doesNotMatch(renderWorkflowArtifact({...doc,research:undefined},format),/项待深化/u)
 }
})

test('新版已审部分可在公开检索没有来源时成稿，状态明确记为未取得来源',()=>{
 const f=fixture(),result=f.parse(f.response,{publicResearch:true,automaticPublicResearch:false})
 assert.deepEqual(result.publicResearchStatus,{requested:true,status:'unavailable',sourceCount:0})
 assert.equal(result.blocks.filter(block=>block.publication!=='notes-only').length,2)
 f.handoff.evidence.push({kind:'official_public',quote:'公开发布原文。',url:'https://example.test/report',topic:'site'})
 assert.deepEqual(f.parse(f.response,{publicResearch:true}).publicResearchStatus,{requested:true,status:'verified',sourceCount:1})
 const legacy={runJobId:f.handoff.runJobId,findings:f.findings,evidence:[],webReads:[]}
 const outline={...f.outline,flow:['01']},plan={...f.plan,tasks:f.plan.tasks.filter(task=>task.chapterId==='01')}
 assert.throws(()=>parseWorkflowResult(JSON.stringify({...f.response,blocks:f.response.blocks.slice(0,2)}),outline,undefined,
  {...f.options,researchPlan:plan,sectionHandoff:legacy,researchContinuationVersion:undefined,publicResearch:true}),/未取得可核对的外部公开资料/u)
})

test('已审设施盘点不会因另一个暂缓案例方法而被强迫补造案例实景',()=>{
 const data=draft('e8221326-e03b-4b7e-8a69-2fcd23216924'),chapter=data.chapters.find(chapter=>chapter.id==='05')
 chapter.tasks=[sectionTitle('S05.01'),sectionTitle('S05.03')];chapter.cannotDo=[]
 data.evidence[0].quote='当地服务点沿既有街道布置。'
 const outline={flow:['05'],version:3,status:'confirmed',draft:data,waivers:[],retainedWaivers:[]},plan=compileResearchPlan(outline)
 const finding={taskId:plan.tasks[0].id,skillIds:['C05.01'],status:'conditional',answer:'本地服务比较拟围绕既有街道组织。',
  conclusions:[{kind:'inference',text:'本地服务比较拟围绕既有街道组织。',evidenceIndexes:[0],assumptions:['以服务覆盖范围一致为前提。']}],gaps:['各服务点的覆盖条件尚未全部核实。']}
 const deferred={taskId:plan.tasks[1].id,title:plan.tasks[1].title,reason:'missing_input',gaps:['缺少可核实的案例运营原文。'],dependsOn:[]}
 const handoff={runJobId:'d8221326-e03b-4b7e-8a69-2fcd23216924',researchContinuationVersion:1,completion:'partial',findings:[finding],deferredTasks:[deferred],
  sourceVersions:[{taskId:finding.taskId,candidateHash:'a'.repeat(64)}],evidence:[],webReads:[]}
 const item={title:'本地服务比较范围',paragraphs:['服务点的比较拟围绕既有街道组织，并保留覆盖条件差异。'],points:[],evidenceIndexes:[0],
  pageIntent:{purpose:'说明本地盘点范围',relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'说明盘点范围与限制。'}}
 const response={reportTitle:'本地服务盘点阶段成果',editorial:{subtitle:'服务供给与比较范围',chapters:[{id:'05',heading:'本地服务',lead:item.paragraphs[0]}]},blocks:[
  {id:finding.taskId,heading:'本地服务范围',sectionText:'本地服务盘点以既有街道的服务点为基础。',sectionEvidenceIndexes:[0],items:[item],internalNotes:[]},
  {id:deferred.taskId,publication:'notes-only',items:[],internalNotes:['暂缓。']},
 ]}
 const options={requireReport:true,requireStructured:true,sectionPages:true,deepReport:true,requirePageVisuals:true,researchPlan:plan,sectionHandoff:handoff,requireSectionHandoff:true,researchContinuationVersion:1}
 assert.doesNotThrow(()=>parseWorkflowResult(JSON.stringify(response),outline,undefined,options))
 const prompt=workflowPrompt({name:'本地服务'},outline,{payload:{sectionPages:true,sectionAgents:true,deepReport:true,researchPlan:plan,researchContinuationVersion:1},sectionHandoff:handoff})
 assert.match(prompt,/已审主责只是本地设施盘点/u)
 assert.equal(JSON.parse(prompt.split('任务数据：').at(-1)).tasks.length,2)
 // When the case method itself is adopted, its original case evidence and image
 // requirements still apply; partial completion is not a blanket case waiver.
 const reversed=structuredClone(handoff),caseId=plan.tasks[1].id
 reversed.findings=[{...finding,taskId:caseId,skillIds:['C05.02']}]
 reversed.deferredTasks=[{...deferred,taskId:plan.tasks[0].id,title:plan.tasks[0].title}]
 reversed.sourceVersions=[{taskId:caseId,candidateHash:'b'.repeat(64)}]
 const altered=structuredClone(response)
 altered.blocks=[{...response.blocks[1],id:plan.tasks[0].id},{...response.blocks[0],id:caseId}]
 assert.throws(()=>parseWorkflowResult(JSON.stringify(altered),outline,undefined,{...options,sectionHandoff:reversed}),error=>error.editorialFeedback?.some(issue=>issue.field==='案例展开'))
})

test('新版handoff复验真实上游候选版本与受限前提，引用型综述能继续写稿',()=>{
 const data=draft('e8221326-e03b-4b7e-8a69-2fcd23216924')
 data.chapters.find(chapter=>chapter.id==='03').tasks=[sectionTitle('S03.02')]
 data.chapters.find(chapter=>chapter.id==='05').tasks=[sectionTitle('S05.05')]
 const outline={flow:['03','05'],version:3,status:'confirmed',draft:data,waivers:[],retainedWaivers:[]},plan=compileResearchPlan(outline)
 const producer=plan.tasks.find(task=>task.chapterId==='05'),reference=plan.tasks.find(task=>task.chapterId==='03')
 const proposal={kind:'proposal',text:'拟比较周末市集与社区课堂的组织方式。',evidenceIndexes:[],assumptions:['以取得适用场地与运行主体为前提。']}
 const source={taskId:producer.id,skillIds:['C05.03'],status:'conditional',answer:proposal.text,conclusions:[proposal],gaps:['使用需求尚未核实。']}
 const sourceHash=createHash('sha256').update(JSON.stringify({finding:source,evidence:[]})).digest('hex')
 const condition='以日常通行保持连续为前提。'
 const inherited={taskId:reference.id,skillIds:[],status:'conditional',answer:proposal.text,
  conclusions:[{...proposal,assumptions:[...proposal.assumptions,condition],upstreamRef:{taskId:producer.id,conclusionIndex:0,candidateHash:sourceHash}}],gaps:source.gaps}
 const handoff={runJobId:'d8221326-e03b-4b7e-8a69-2fcd23216924',researchContinuationVersion:1,completion:'completed',findings:[source,inherited],deferredTasks:[],
  sourceVersions:[{taskId:source.taskId,candidateHash:sourceHash},{taskId:inherited.taskId,candidateHash:'b'.repeat(64)}],evidence:[],webReads:[],
  scopeReviews:[{taskId:source.taskId,conditions:[condition],remainingGaps:source.gaps,scopeHash:'c'.repeat(64),sourceCandidateHash:sourceHash}]}
 const block={id:reference.id,heading:'功能组织备选',sectionText:'功能组织可比较周末市集与社区课堂的适用条件。',sectionEvidenceIndexes:[],
  items:[{title:'市集与课堂的组织取舍',paragraphs:['周末市集与社区课堂拟分别回应集中活动与日常使用。',condition],points:[],evidenceIndexes:[],
   pageIntent:{purpose:'说明已审备选方向',relationship:'comparison',visualPriority:'text'},presentation:{layout:'focus',note:'保留方向的性质和成立前提。'}}],internalNotes:[]}
 const parse=()=>parseWorkflowResult(JSON.stringify({blocks:[block]}),outline,reference.id,{requireStructured:true,sectionPages:true,deepReport:true,requirePageVisuals:true,researchPlan:plan,sectionHandoff:handoff,requireSectionHandoff:true,researchContinuationVersion:1})
 assert.doesNotThrow(parse)
 handoff.findings[1].conclusions[0].assumptions.pop()
 assert.throws(parse,/全部适用前提/u)
})

test('source-only phase drops only a unique unpublished orphan, but never substitutes for a selected task',()=>{
 const f=fixture(),baseline=f.parse(f.response,{sourceOnlyEditorial:true})
 const orphan={id:'outline-01-6',heading:'未选择的废弃题名',publication:'notes-only',items:[],internalNotes:['不保留这条。']}
 const responseWith=(...rows)=>({...f.response,blocks:[...f.response.blocks,...rows]})
 assert.deepEqual(f.parse(responseWith(orphan),{sourceOnlyEditorial:true}),baseline)
 assert.throws(()=>f.parse(responseWith(orphan)),/任务不完整/u)
 for(const row of [ {...orphan,researchRefs:[{taskId:'outline-01-1',conclusionIndexes:[0]}]},
                    {...orphan,sectionEvidenceIndexes:[]},
                    {...f.response.blocks[0],id:orphan.id} ]){
  assert.throws(()=>f.parse(responseWith(row),{sourceOnlyEditorial:true}),/任务不完整/u)
 }
 assert.throws(()=>f.parse(responseWith(orphan,orphan),{sourceOnlyEditorial:true}),/任务不完整/u)
 assert.throws(()=>f.parse({...f.response,blocks:[...f.response.blocks.slice(1),orphan]},{sourceOnlyEditorial:true}),/任务不完整/u)
})

test('a discarded orphan heading cannot invalidate a unique in-scope published heading',()=>{
 const f=fixture(),heading=f.response.blocks[0].heading
 const orphan={id:'outline-01-6',heading,publication:'notes-only',items:[],internalNotes:['不归入当前任务。']}
 const next={...f.response,blocks:[...f.response.blocks,orphan]}
 const opts={sourceOnlyEditorial:true}
 assert.deepEqual(f.parse(next,opts),f.parse(f.response,opts))
})
