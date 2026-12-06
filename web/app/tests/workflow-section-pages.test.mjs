import test from 'node:test'
import assert from 'node:assert/strict'
import * as content from '../src/workflow-content.mjs'
import {workflowTargets,parseWorkflowResult,renderWorkflowArtifact} from '../src/workflow-contract.mjs'
import {clientReportHtml} from '../src/client-report.mjs'
import {workflowRecord,workflowPreviewMarkup} from '../src/workflow-ui.js'
import {visualPageMarkup} from '../src/workflow-visual-view.mjs'
import {draft} from './fixtures/outline.mjs'

const outline={flow:['01'],version:3,status:'confirmed',draft:draft('e8221326-e03b-4b7e-8a69-2fcd23216924'),waivers:[],retainedWaivers:[]}
const options={requireReport:true,requireStructured:true,sectionPages:true}
const section=(i,heading,sectionText)=>({id:'outline-01-'+i,heading,sectionText,sectionEvidenceIndexes:[0],
 items:[{title:i===1?'少潭河水库区位':'沙河支流',paragraphs:[i===1?'水库坐落在旧街街。':'少潭河汇入沙河水系。'],points:[i===1?'行政归属为武汉市新洲区。':'少潭河是沙河的支流。'],presentation:{layout:'focus',note:'用地名层级标出项目位置。'},evidenceIndexes:[0]}],
 internalNotes:['待核对项目实施边界。']})
const first=()=>section(1,'地理位置','少潭河水库位于湖北省武汉市新洲区旧街街。')
const second=()=>section(2,'水系归属','少潭河水库位于沙河支流少潭河上。')
const parse=(...blocks)=>parseWorkflowResult(JSON.stringify({reportTitle:'少潭河水库概况',blocks}),outline,undefined,options)

test('单个已确认研究任务可产生两节独立正文，每条页脚本另有结论、上屏内容和呈现方式',()=>{
 const targets=workflowTargets(outline,{sectionPages:true})
 assert.equal(targets.length,2);assert.equal(targets[0].sourceTaskId,targets[1].sourceTaskId)
 assert.throws(()=>parse(first()),/完整|两节/)
 assert.throws(()=>parse(first(),{...second(),heading:first().heading}),/不同|重复/)
 const {blocks}=parse(first(),second());assert.equal(blocks.length,2)
 assert.equal(blocks[1].sectionText,second().sectionText);assert.equal(blocks[1].items[0].presentation.layout,'focus')
 const doc={formatVersion:2,id:'draft',version:4,outlineVersion:3,flow:['01'],createdAt:'2026-11-14',clientReport:{title:'少潭河水库概况',sectionPages:true},chapters:[{id:'01',title:'项目基本情况'}],blocks,evidence:[{filename:'位置摘录.txt',locator:'第2行'}],limitations:[]}
 const project={outline,workflow:{current:doc}},b=blocks[0],rec=workflowRecord(project,b),page=workflowRecord(project,b,b.items[0])
 const sectionHtml=workflowPreviewMarkup(rec,{number:'1',name:b.title}),scriptHtml=workflowPreviewMarkup(page,{number:'1',name:page.title})
 assert.match(sectionHtml,/汇报正文/);assert(sectionHtml.includes(b.sectionText));assert(!sectionHtml.includes(b.items[0].points[0]))
 assert.match(scriptHtml,/本页结论/);assert.match(scriptHtml,/上屏内容/);assert(scriptHtml.includes(b.items[0].presentation.note));assert(!scriptHtml.includes(b.sectionText))
 const pdf=clientReportHtml(doc);assert(pdf.includes(b.sectionText));assert(!pdf.includes(b.items[0].points[0]));assert(!pdf.includes(b.items[0].presentation.note))
 assert.doesNotMatch(pdf,/<sup|资料来源|位置摘录.txt/)
 for(const fmt of ['md','html']){const output=renderWorkflowArtifact(doc,fmt);assert(output.includes(b.sectionText));assert(output.includes(b.items[0].points[0]));assert(output.includes('内部备注'))}
 const visual=visualPageMarkup({id:'visual',number:1,chapterTitle:'项目基本情况',sectionTitle:b.title,itemCount:1,item:b.items[0],layout:'focus'})
 assert(visual.includes(b.items[0].title));assert(visual.includes(b.items[0].points[0]));assert(!visual.includes(b.sectionText));assert(!visual.includes(b.items[0].presentation.note))
})
test('拦截截图中夹在事实后面的研究提示、空泛标题及逐字复制的页脚本',()=>{
 for(const leaked of ['少潭河水库位于新洲区；后续判断宜分别对应水系影响。','少潭河属于沙河水系，不能据此将整个水库划为项目范围。','建议先补充适用底图，再与委托方确认。']){
  assert.throws(()=>parse({...first(),sectionText:leaked},second()),/正文|备注/)
  const s=first();s.items[0].points=[leaked];assert.throws(()=>parse(s,second()),/正文|备注/)
 }
 for(const heading of ['本阶段的决策重点','区位联系与判断尺度'])assert.throws(()=>parse({...first(),heading},second()),/标题/)
 const s=first();s.items[0].paragraphs=[s.sectionText];assert.throws(()=>parse(s,second()),/复制|重复/)
 assert.throws(()=>parse({...first(),heading:'少潭河片区机会摸底',sectionText:'本阶段适合推进问题筛选。'},second()),/项目基本情况/)
 const copy=first();copy.sectionText=copy.items[0].points.join('。')
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[{id:copy.id,items:copy.items,internalNotes:[]}]}),outline,copy.id,{...options,itemId:copy.id+'-item-1',existingSectionText:copy.sectionText}),/复制|重复/)
})
test('编号按同级实际数量逐级跳过单项，首个并列项仍为1',()=>{
 assert.equal(typeof content.outlineNumber,'function')
 assert.equal(content.outlineNumber('',0,1),'');assert.equal(content.outlineNumber('',0,2),'1')
 assert.equal(content.outlineNumber('2',0,1),'2');assert.equal(content.outlineNumber('2',0,2),'2.1')
 assert.equal(content.outlineNumber('2.1',0,1),'2.1');assert.equal(content.outlineNumber('2.1',1,3),'2.1.2')
})
test('独立页脚本可以沿用节正文中的一条精确信息',()=>{
 const value=first()
 const point='湖北省武汉市新洲区旧街街道'
 value.sectionText='库区位于湖北省武汉市新洲区旧街街道，水系交通联系是区位综述的组成部分。'
 value.items[0].points=[point,'研究区位按行政归属和周边交通分别展示。']
 const result=parse(value,second())
 assert.deepEqual(result.blocks[0].items[0].points,value.items[0].points)
})

test('汇报校验区分场地陈述、图件说明、操作提示和转场问句',()=>{
 const phrases=[
  '原图保留了竞渡中心历史地块与陆侧道路、汨罗江之间的位置关系。',
  '图上要素据随附人工读图说明。',
  '原件为750×530像素的JPEG。',
  '点击原图可查阅完整附件。',
  '资料引用：第2行。',
  '尚需确认实际入口是否可达。',
  '东侧既有街巷为研究片区之间的日常往来提供了线索。',
  '本阶段安排下一轮研究顺序。',
  '具体研究范围与实施边界仍待划定。',
 ]
 for(const phrase of phrases){
  const block=first()
  block.items[0].points=[phrase]
  assert.throws(()=>parse(block,second()),/正文|备注/,phrase)
 }
 const a=first()
 a.items[0].paragraphs=['水库西侧临路，滨水地块沿岸线展开。']
 a.items[0].points=['滨水侧形成连续的开敞界面。','入口与滨水步行空间如何衔接？']
 assert.throws(()=>parse(a,second()),/正文|备注/)
 a.items[0].points.pop()
 a.items.push({pageRole:'transition',title:'入口与滨水空间如何衔接？',paragraphs:[],points:[],evidenceIndexes:[]})
 assert.equal(parse(a,second()).blocks[0].items[1].pageRole,'transition')
 a.items[1].title='请问能补充现场出入口资料吗？'
 assert.throws(()=>parse(a,second()),/正文|备注/)
})

test('只有内部核查内容的节保留为备注，外部报告无占位和引用',()=>{
 const notes={id:'outline-01-2',heading:'待核事项',publication:'notes-only',items:[],internalNotes:['待核对滨水入口是否开放。']}
 const {blocks}=parse(first(),notes)
 assert.equal(blocks[1].publication,'notes-only')
 const html=clientReportHtml({clientReport:{title:'滨水场地汇报'},flow:['01'],chapters:[{id:'01',title:'场地'}],blocks,createdAt:'2026-11-23',evidence:[{filename:'原图.jpg',locator:'第1页'}]})
 assert.match(html,/武汉市/)
 assert.doesNotMatch(html,/待核事项|待核对|<sup|资料来源|原图.jpg/)
})

test('缺数据的节保留报警和缺项，只有显式选择后才生成标明假设的对外内容',()=>{
 const source={id:'outline-01-2',heading:'到达人流规模',publication:'notes-only',items:[],internalNotes:['缺少校门人流记录。'],missingData:['高峰时段门口计数']}
 const {blocks}=parse(first(),source)
 const publicBlock=blocks[0]
 const doc={id:'draft',version:1,formatVersion:2,outlineVersion:3,clientReport:{title:'场地与到达'},blocks,flow:['01'],chapters:[{id:'01',title:'项目基本情况'}],createdAt:'2026-11-23',evidence:[],limitations:[]}
 const record=workflowRecord({workflow:{current:doc},outline},blocks[1])
 const panel=workflowPreviewMarkup(record,{name:'到达人流规模',number:'1.2'})
 assert.match(panel,/缺数据/)
 assert.match(panel,/高峰时段门口计数/)
 assert.match(panel,/采用情景假设/)
 assert.doesNotMatch(clientReportHtml(doc),/到达人流规模|门口计数/)
 const assumed={...second(),heading:'高峰到达规模',sectionText:'高峰十分钟到达120人。',sectionEvidenceIndexes:[],items:[{...second().items[0],title:'高峰人数',paragraphs:['入口在十分钟内到达120人。'],points:['人流检验采用十分钟时间窗。'],evidenceIndexes:[]}]}
 const revision=parseWorkflowResult(JSON.stringify({blocks:[assumed]}),outline,assumed.id,{...options,allowAssumptions:true}).blocks[0]
 assert.equal(revision.illustrative,true)
 assert.match(clientReportHtml({...doc,blocks:[publicBlock,revision]}),/情景假设｜高峰到达规模/)
 assert.throws(()=>parseWorkflowResult(JSON.stringify({blocks:[{...assumed,illustrative:true}]}),outline,assumed.id,options),/结构/)
})

test('研究卡只有缺项时，即使模型给了正文也把该节暂缓',()=>{
 const proposed=first()
 const {blocks}=parseWorkflowResult(JSON.stringify({blocks:[proposed]}),outline,proposed.id,{
  ...options,existingResearchFindings:[{taskId:proposed.id,status:'insufficient',conclusions:[],gaps:['场地实测边界']}],
 })
 assert.equal(blocks[0].publication,'notes-only')
 assert.deepEqual(blocks[0].missingData,['场地实测边界'])
 assert.equal(blocks[0].body,'')
 assert.deepEqual(blocks[0].items,[])
})

test('对外编辑逐项识别会中交流、甲方操作提示、调研安排和汇报占位',()=>{
 const internal=[
  ['会议共识', '会上形成初步共识，后续对具体做法继续沟通。'],
  ['委托方操作', '甲方可用两案对照选择下一步值得深化的使用方式。'],
  ['调研安排', '现场观察优先调查，谷外阅读列为备选。'],
  ['汇报说明', '本页为八项调查表的竞品部分。'],
  ['资料解释', '新增依据可以改变哪项判断'],
  ['汇报说明', '交付内容：判断前提与资料核查顺序'],
  ['空泛工作', '统筹协调，分步推进。'],
 ]
 for(const [category,statement] of internal){
  const block=first()
  block.items[0].points.push(statement)
  assert.throws(()=>parse(block,second()),error=>{
   const feedback=error.editorialFeedback?.find(row=>row.statement===statement)
   return feedback?.category===category&&typeof feedback.direction==='string'&&feedback.target==='outline-01-1-item-1'
  },statement)
 }
 const sectionHeading=second();sectionHeading.heading='委托方本轮取得的成果'
 assert.throws(()=>parse(first(),sectionHeading),error=>error.editorialFeedback?.some(row=>row.field==='节标题'))
 const figure=first()
 figure.items[0].illustration={kind:'example',caption:'本页为八项调查表的竞品部分',prompt:'滨水街巷和附近的建设用地'}
 assert.throws(()=>parse(figure,second()),error=>error.editorialFeedback?.some(row=>row.field==='插图图注'))
})

test('对外编辑保留有据的判断、明确提案和实质约束',()=>{
 const block=first()
 const points=[
  '推荐将活动室布置在原装卸场东侧。',
  '提议步行入口与货运通道分别设置。',
  '暂缓新增建设，待用地性质与实施边界明确后再确定开工范围。',
  '展品搬运须以通道宽度2.4米、楼板承载3千牛每平方米为前提。',
  '南侧巷道仅在农忙高峰按单向通行考虑。',
 ]
 block.items[0].points=points
 assert.deepEqual(parse(block,second()).blocks[0].items[0].points,points)
})

test('识别混在现场结论中的验收汇报说明和核查图件栏目',async ()=>{
 const {publicCopyIssue}=await import('../src/workflow-public-copy.mjs')
 assert.equal(publicCopyIssue('条件性结论和核查顺序构成本轮成果。')?.category,'汇报说明')
 assert.equal(publicCopyIssue('每侧条件对应的核对图件')?.category,'汇报说明')
 assert.equal(publicCopyIssue('宗地北侧须保留消防通道。'),null)
 assert.equal(publicCopyIssue('对应调查')?.category,'调研安排')
 assert.equal(publicCopyIssue('合成核对单与标识对应')?.category,'资料解释')
 assert.equal(publicCopyIssue('B核对管理单位陈述与登记依据')?.category,'调研安排')
 assert.equal(publicCopyIssue('建设启动以权利关系明确和审批通过为前提。'),null)
 assert.equal(publicCopyIssue('地块A出图时尚未踏勘')?.category,'资料解释')
 assert.equal(publicCopyIssue('备选地块B缺规划约束资料，实施边界也不明确。')?.category,'资料解释')
 assert.equal(publicCopyIssue('三步核查与其回答的问题')?.category,'调研安排')
 assert.equal(publicCopyIssue('核查先定对象，再核管控条件，最后核实施条件。')?.category,'调研安排')
 assert.equal(publicCopyIssue('现有依据')?.category,'资料解释')
 assert.equal(publicCopyIssue('尚无配置或组织能力证明')?.category,'资料解释')
 assert.equal(publicCopyIssue('提交记录对应实际送交版本')?.category,'调研安排')
 assert.equal(publicCopyIssue('赛事活动须具备专业场地和运营团队。'),null)
 assert.equal(publicCopyIssue('施工前须完成用地审批和消防安全复核。'),null)
 assert.equal(publicCopyIssue('十五分钟内可步行抵达两处公交站。'),null)
})

test('关联研究卡以外的真实资料只能触发返修，不能绑定到公开稿',()=>{
 const context=structuredClone(outline)
 context.draft.evidence.push({...context.draft.evidence[0],locator:'第2行',quote:'片区另有道路记录。'})
 const wrong=second()
 wrong.items[0].evidenceIndexes=[1]
 const existingResearchFindings=[{taskId:'outline-01-1',status:'supported',conclusions:[{evidenceIndexes:[0]}]}]
 const write=block=>parseWorkflowResult(JSON.stringify({reportTitle:'少潭河水库概况',blocks:[first(),block]}),context,undefined,{...options,existingResearchFindings})
 assert.throws(()=>write(wrong),error=>error.editorialFeedback?.some(row=>row.target==='outline-01-2-item-1'&&row.field==='研究依据'&&row.direction.includes('编号 0')))
 assert.deepEqual(write(second()).blocks[1].items[0].evidenceIndexes,[0])
})

test('深化稿可以沿用节的核心判断，重复全部内容则退回具体页',()=>{
 const a=first(),b=second()
 a.items[0].paragraphs=[a.sectionText]
 const data={reportTitle:'水库区位和水系',editorial:{subtitle:'行政区位和河流联系',chapters:[{id:'01',heading:'水库区位与沙河水系',lead:a.sectionText}]},blocks:[a,b]}
 const review=()=>parseWorkflowResult(JSON.stringify(data),outline,undefined,{...options,deepReport:true})
 assert.equal(review().blocks[0].items[0].points[0],a.items[0].points[0])
 a.items[0].points=[a.sectionText]
 assert.throws(review,error=>error.editorialFeedback?.some(issue=>
  issue.target===a.id+'-item-1'&&issue.field==='页内正文'&&issue.instruction.includes('具体条件')))
})

test('同一节能够生成并修订超过八页的完整汇报分析',()=>{
 const block=first(),template=block.items[0]
 block.items=Array.from({length:10},(_,index)=>({...template,title:'水库区位专题'+(index+1)}))
 const {blocks}=parse(block,second())
 assert.equal(blocks[0].items.length,10)
 const itemId='outline-01-1-item-10'
 assert.equal(blocks[0].items[9].id,itemId)
 const edited={...blocks[0].items[9],title:'街道与水库的相邻关系'}
 const draft=parseWorkflowResult(JSON.stringify({blocks:[{id:block.id,items:[edited],internalNotes:[]}]}),outline,block.id,{...options,itemId})
 assert.equal(draft.blocks[0].items[0].id,itemId)
 assert.equal(draft.blocks[0].items[0].title,edited.title)
})

test('公开图片链接和摘录可识别为网络图，仍要求真实来源回执',()=>{
 const block=first(),url='https://www.gooood.cn/sample.htm'
 const quote='保留厂房的前厅白天开放给居民开展活动。'
 block.items[0].figures=[{publicationUrl:url,evidenceExcerpt:quote,caption:'社区活动前厅'}]
 const input=JSON.stringify({reportTitle:'少潭河水库概况',blocks:[block,second()]})
 assert.throws(()=>parseWorkflowResult(input,outline,undefined,options),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
 const result=parseWorkflowResult(input,outline,undefined,{...options,webReads:[{url,text:quote}]})
 assert.equal(result.blocks[0].items[0].figures[0].source,'web')
})

test('深化稿里的长页标题按具体位置进入返修，合格内容仍可局部沿用',()=>{
 const block=first(),lead=block.items[0].paragraphs[0]
 block.items[0].title='请逐项列出这里要呈现的所有区位、原件、核对过程、实施条件和沟通安排并逐一说明。'
 const report={reportTitle:'少潭河水库概况',editorial:{subtitle:'水系与周边村镇',chapters:[{id:'01',heading:'区位与水系',lead}]},blocks:[block,second()]}
 assert.throws(()=>parseWorkflowResult(JSON.stringify(report),outline,undefined,{...options,deepReport:true}),error=>{
  const issue=error.editorialFeedback?.find(issue=>issue.field==='条标题')
  return issue?.target==='outline-01-1-item-1'&&issue.instruction.includes('36')
 })
})

test('多图的呈现提示归并为原生组合，仍保留每张图并核验来源',()=>{
 const block=first(),quote='社区活动与公共服务在同一片区保持连续。'
 const urls=['1','2'].map(key=>'https://www.gooood.cn/item'+key+'.htm')
 block.items[0].presentation.layout='images'
 block.items[0].figures=urls.map(publicationUrl=>({source:'web',publicationUrl,evidenceExcerpt:quote,caption:'社区活动和公共服务'}))
 const input=JSON.stringify({reportTitle:'少潭河水库概况',blocks:[block,second()]})
 const doc=parseWorkflowResult(input,outline,undefined,{...options,webReads:urls.map(url=>({url,text:quote}))})
 const page=doc.blocks[0].items[0]
 assert.equal(page.presentation.layout,'composition')
 assert.deepEqual(page.figures.map(figure=>figure.publicationUrl),urls)
})
