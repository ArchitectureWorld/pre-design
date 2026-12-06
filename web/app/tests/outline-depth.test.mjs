import test from 'node:test'
import assert from 'node:assert/strict'
import {draft,readFixture} from './fixtures/outline.mjs'
import {parseOutline,assertOutlineExecutable,outlinePrompt} from '../src/outline-contract.mjs'
import {chapterCapabilityLabel,outlineMarkup} from '../src/outline-view.js'
import {chapterPlanMarkup} from '../src/outline-planning-ui.js'
import {proposedPlan} from '../src/outline-planning.mjs'
import {canReplayOutlineDossier} from '../src/outline-store.mjs'

const file={id:'5d0bff32-5016-4b33-9c18-34252eee801e',filename:'任务书.txt',sha256:'e'.repeat(64),bytes:300,sourceRelativePath:'原始资料/任务书.txt'}
const parse=value=>parseOutline(JSON.stringify(value),[file],[readFixture(file)],{requireAssessment:true})
function assessment(){
 const d=draft(file.id)
 for(const c of d.chapters)c.assessment={level:'inventory',evidenceIndexes:[0]}
 const site=d.chapters.find(c=>c.id==='06')
 Object.assign(site,{reason:'先梳理现状资料和研究边界。',canDo:['按已知条件组织现场调查'],cannotDo:['确定工程容量'],unlockWhen:['提供实测现状和用地条件'],requires:[],assessment:{level:'conditional',evidenceIndexes:[0]}})
 return d
}
test('条件策划有独立的成果深度和原文依据，旧研究执行器不因此取得整章写入许可',()=>{
 const d=parse(assessment()),site=d.chapters.find(c=>c.id==='06')
 assert.equal(site.assessment.level,'conditional')
 assert.deepEqual(site.requires,[])
 assert.equal(chapterCapabilityLabel(site),'可做条件策划')
 const outline={version:1,status:'confirmed',flow:['06'],draft:d,waivers:[],retainedWaivers:[]}
 assert.throws(()=>assertOutlineExecutable(outline,'research',{moduleIds:['1.02']}),/场地现状/)
 outline.planning=proposedPlan(d,{source:null,dossier:null})
 const html=chapterPlanMarkup(outline,site,[file])
 for(const value of ['可做条件策划',site.canDo[0],site.cannotDo[0],file.filename,'第 1—1 行'])assert.ok(html.includes(value),value)
 assert.match(outlineMarkup(outline,[file]),/可做条件策划/)
})
test('真实内容引用、资料适用性和任务精度分别校验',()=>{
 const d=assessment(),site=d.chapters[5]
 site.assessment.evidenceIndexes=[62];assert.throws(()=>parse(d),/依据/)
 site.assessment.evidenceIndexes=[0];d.evidence[0].kind='inventory';assert.throws(()=>parse(d),/依据/)
 d.evidence[0].kind='content';site.assessment.level='quantitative';site.requires=['project_boundary']
 assert.throws(()=>parse(d),/前置条件/)
 d.conditions[1]={id:'project_boundary',status:'supported',detail:'本次委托书有明确边界。',evidenceIndexes:[0]}
 assert.equal(parse(d).chapters[5].assessment.level,'quantitative')
})
test('新任务必须逐章判定，历史草案按原规则读取',()=>{
 const d=assessment();delete d.chapters[6].assessment
 assert.throws(()=>parse(d),/深度/)
 for(const c of d.chapters)delete c.assessment
 assert.doesNotThrow(()=>parseOutline(JSON.stringify(d),[file],[readFixture(file)]))
 assert.match(outlinePrompt({history:[]}),/A03/)
})
test('章节按目录归位，已核验的相邻引文和明确引用的来源可恢复',()=>{
 const d=assessment()
 d.chapters.reverse()
 d.chapters.find(c=>c.id==='06').basis=[]
 const quote=d.evidence[0].quote
 const receipt={...readFixture(file),startLine:1,endLine:3,text:'小节标题\n'+quote+'\n另一节'}
 const parsed=parseOutline(JSON.stringify(d),[file],[receipt],{requireAssessment:true})
 assert.equal(parsed.chapters[5].id,'06')
 assert.deepEqual(parsed.chapters[5].basis,[file.id])
 assert.equal(parsed.evidence[0].locator,'第 2—2 行')
 assert.throws(()=>parseOutline(JSON.stringify(d),[file],[{...receipt,text:'无\n匹配\n引文'}]),/引文|原文/)
})
test('资料梳理就绪只覆盖约定的成果深度，不能放行不受深度约束的专业执行器',()=>{
 const d=assessment()
 Object.assign(d.chapters[0],{readiness:'ready',cannotDo:[]})
 const current={status:'confirmed',flow:['01'],draft:parse(d)}
 assert.throws(()=>assertOutlineExecutable(current,'research',{moduleIds:['1.01']}),/资料梳理/)
})
test('已核实条件不能作为缺资料重复追问，仍可问独立决策',()=>{
 const d=assessment()
 d.conditions[1]={id:'project_boundary',status:'supported',detail:'本次项目边界已另行明确。',evidenceIndexes:[0]}
 const q={id:'boundary',conditionId:'project_boundary',prompt:'请提供本次项目边界。',reason:'确定研究对象。',chapterIds:['06'],blocking:true}
 d.questions=[q];assert.throws(()=>parse(d),/重复询问/)
 d.questions=[{...q,intent:'decision',id:'survey',prompt:'已明确边界，是否追加界外走访？'}]
 assert.equal(parse(d).questions[0].id,'survey')
 d.questions=[{...q,intent:'clarification',openIssue:'还未确定能否进入东侧调查点。',prompt:'东侧调查点本周可否进入？'}]
 assert.equal(parse(d).questions[0].openIssue,'还未确定能否进入东侧调查点。')
 delete d.questions[0].openIssue
 assert.throws(()=>parse(d),/尚缺/)
})

test('同一未决条件已有明确缺项时，可从追问自己陈述的原句还原 openIssue 并保留待决事项',()=>{
 const d=assessment(),q={id:'corridor',conditionId:'study_area',intent:'clarification',prompt:'现有资料仅覆盖渡口和车场，未给出本次研究范围坐标。请确认本轮是否先按两点联系开展概念分析？',
  reason:'研究范围影响调查路线。',chapterIds:['02','06'],blocking:true}
 d.evidence[0].quote=d.evidence[0].summary='委托书标出了渡口和车场。'
 const inputs=[{...readFixture(file),text:d.evidence[0].quote}]
 d.questions=[q,{id:'depth',intent:'decision',prompt:'本轮是否需要增加现场测量？',reason:'决定精度。',chapterIds:['06'],blocking:true}]
 d.conditions[0]={id:'study_area',status:'unverified',detail:'仅有委托书所示位置，未给出本次研究范围坐标。',evidenceIndexes:[0]}
 const result=parseOutline(JSON.stringify(d),[file],inputs,{requireAssessment:true})
 assert.deepEqual(result.questions[0],{...q,openIssue:'现有资料仅覆盖渡口和车场，未给出本次研究范围坐标。'})
 assert.deepEqual(result.questions[1],d.questions[1])
 assert.deepEqual(result.conditions,d.conditions)
 for(const mutate of [value=>value.questions[0].conditionId='land_use',value=>value.conditions[0].status='supported',value=>value.questions[0].prompt='资料不足。请确认？']){
  const bad=structuredClone(d);mutate(bad)
  assert.throws(()=>parseOutline(JSON.stringify(bad),[file],inputs,{requireAssessment:true}),/尚缺/)
 }
 const unrelated=structuredClone(d)
 unrelated.conditions[0].detail='现有资料仅覆盖渡口和车场，研究范围尚待核验。'
 unrelated.questions[0].prompt='现有资料仅覆盖渡口和车场，未提供资本金认缴金额。请补充资金承诺书？'
 assert.throws(()=>parseOutline(JSON.stringify(unrelated),[file],inputs,{requireAssessment:true}),/尚缺/)
})

test('只有同时给出条件策划深度、实际依据和可做范围的 conditional 才可归入 limited',()=>{
 const d=assessment(),site=d.chapters[5]
 site.readiness='conditional'
 const result=parse(d).chapters[5]
 assert.equal(result.readiness,'limited')
 assert.deepEqual(result.assessment,site.assessment)
 for(const mutate of [c=>c.assessment.level='quantitative',c=>delete c.assessment,c=>c.assessment.evidenceIndexes=[],c=>c.cannotDo=[],c=>c.unlockWhen=[],c=>c.canDo=[]]){
  const bad=structuredClone(d);mutate(bad.chapters[5]);assert.throws(()=>parse(bad))
 }
})

test('具体请求未核条件的资料时，可照录同条件已有缺项并记录来源，继续保留零条内容证据',()=>{
 const d=assessment()
 const conditions=[
  ['study_area','业主只给出车站名称，未提供研究范围或边界。','项目只给出名称且无研究范围，是否先以车站作为研究范围的参照？','未提供研究范围或边界'],
  ['project_boundary','未提供项目红线图或闭合红线坐标。','能否提供项目红线图或闭合红线坐标，以便核对边界？','未提供项目红线图或闭合红线坐标'],
  ['land_use','未提供现状或规划用地性质资料，本轮只能整理缺项。','请提供现状与规划用地性质资料。','未提供现状或规划用地性质资料'],
  ['planning_controls','未提供规划管控线及适用条件。','可否补充规划管控线及适用条件资料？','未提供规划管控线及适用条件']
 ]
 d.conditions=conditions.map(([id,detail])=>({id,detail,status:'unverified',evidenceIndexes:[]}))
 d.questions=conditions.map(([conditionId,,prompt])=>({id:conditionId,intent:'clarification',conditionId,prompt,reason:'判断开展相关工作所需的资料。',chapterIds:['06'],blocking:false}))
 const audit=[],result=parseOutline(JSON.stringify(d),[file],[readFixture(file)],{requireAssessment:true,openIssueRecoveries:audit})
 assert.deepEqual(result.questions,d.questions.map((q,i)=>({...q,openIssue:conditions[i][3]})))
 assert.deepEqual(result.conditions,d.conditions)
 assert.deepEqual(audit.map(({questionId,source,conditionId,evidenceIndexes})=>[questionId,source,conditionId,evidenceIndexes]),conditions.map(([id])=>[id,'condition.detail',id,[]]))
 for(const mutate of [
  v=>v.questions[1].conditionId='study_area',v=>v.questions[1].prompt='能否补充相关资料？',
  v=>v.questions[1].prompt='项目红线已经提供，能否出示业主的投资授权书？',
  v=>v.questions[1].prompt='能否提供资产估值报告以便对照项目红线？',
  v=>v.questions[1].prompt='能否提供建设方资金来源与项目红线图？',
  v=>v.questions[0].prompt='项目只给出名称且无研究范围，是否批准本期投资？',
  v=>v.questions[3].prompt='能否提供用地性质和规划管控线资料？',
  v=>{v.conditions[1].status='supported';v.conditions[1].evidenceIndexes=[0]},
  v=>v.conditions[1].detail='材料已明确项目红线。'
 ]){
  const bad=structuredClone(d);mutate(bad)
  const rejectedAudit=[]
  assert.throws(()=>parseOutline(JSON.stringify(bad),[file],[readFixture(file)],{requireAssessment:true,openIssueRecoveries:rejectedAudit}),/尚缺/)
  assert.deepEqual(rejectedAudit,[])
 }
})

test('没有条件编号的解释选择仅在两个明确选项各自有同一已读原文的对应术语时保留，程序不替用户选',()=>{
 const d=assessment(),quote='本轮须区分日常运维和应急保障。'
 d.evidence[0].quote=d.evidence[0].summary=quote
 const read={...readFixture(file),text:quote}
 const prompt='由于业主尚在讨论，本轮将照片作为“日常运维”线索，还是用作应急保障的佐证？'
 const q={id:'maintenance',intent:'clarification',prompt,reason:'该决定影响“日常运维”和“应急保障”的判断口径。',chapterIds:['06','09'],blocking:true}
 d.questions=[q]
 const audit=[],result=parseOutline(JSON.stringify(d),[file],[read],{requireAssessment:true,openIssueRecoveries:audit})
 const options='本轮将照片作为“日常运维”线索，还是用作应急保障的佐证？'
 assert.deepEqual(result.questions,[{...q,openIssue:options}])
 assert.deepEqual(audit.map(({source,evidenceIndexes,terms})=>[source,evidenceIndexes,terms]),[['question.prompt',[0],['日常运维','应急保障']]])
 for(const [subject,question,reason] of [
  ['本轮只讨论日常运维。',prompt,q.reason],
  [quote,'可以继续还是等一等？',q.reason],
  [quote,'本轮用作建设融资佐证，还是记为用地性质？',q.reason],
  [quote,'本轮将照片作为日常运维，还是用作应急保障？','以上问题需要确认。']
 ]){
  const bad=structuredClone(d);bad.evidence[0].quote=subject;bad.questions[0].prompt=question;bad.questions[0].reason=reason
  assert.throws(()=>parseOutline(JSON.stringify(bad),[file],[{...read,text:subject}]),/尚缺/)
 }
})

test('重新推荐可随证据调整章组合，已提交的用户顺序继续沿用',async()=>{
 const store=await import('../src/outline-store.mjs')
 assert.equal(typeof store.nextOutlineFlow,'function')
 const d=assessment()
 for(const c of d.chapters)c.disposition=['01','06'].includes(c.id)?'include':'defer'
 const prior={flow:['03','01'],flowReviewed:false,planning:{source:null}}
 assert.deepEqual(store.nextOutlineFlow(prior,d,{planningMode:'recommend'}),['01','06'])
 const submitted={...prior,planning:{source:null,submittedFlow:true}}
 assert.deepEqual(store.nextOutlineFlow(submitted,d,{planningMode:'recommend'}),['03','01'])
 assert.deepEqual(store.nextOutlineFlow(prior,d,{planningMode:'check',flow:['06','01']}),['06','01'])
})
test('只追加入总档的失败写稿要求时，章节原回执可重新核验',()=>{
 const previous={sources:[{sourceId:'material:1'}],records:[{evidence:{sourceId:'material:1'},valueText:'原文'}],coverage:[{sourceId:'material:1'}]}
 const current=structuredClone(previous),sourceId='job:retry'
 current.sources.push({sourceId,jobId:'retry',kind:'conversation',intent:'requirement'})
 current.coverage.push({sourceId})
 current.records.push({evidence:{sourceId},informationClass:'user_requirement'})
 assert.equal(canReplayOutlineDossier(previous,current,['retry']),true)
 assert.equal(canReplayOutlineDossier(previous,current,[]),false)
 current.records[1].informationClass='source_fact'
 assert.equal(canReplayOutlineDossier(previous,current,['retry']),false)
 current.records[1].informationClass='user_requirement'
 current.records[0].valueText='新原文'
 assert.equal(canReplayOutlineDossier(previous,current,['retry']),false)
})

test('A03 生产提示要求逐项区分任务书的面积与未配准扫描图的观察',()=>{
 const brief='任务书注明本次实施地块面积为 12,345 平方米。'
 const scan='扫描图有红色轮廓及比例尺文字，未提供经核验的地理配准、控制点或测量数据。'
 const prompt=outlinePrompt({previous:null,history:[],text:brief+'\n'+scan})
 assert.ok(prompt.includes(brief)&&prompt.includes(scan))
 assert.match(prompt,/逐项标明数值或精度主张的来源/)
 assert.match(prompt,/原文记载值.{0,100}图面观察.{0,100}计算值/u)
 assert.match(prompt,/不得.{0,65}距离、面积或角点坐标/u)
 assert.match(prompt,/印刷比例尺.{0,60}不能替代/u)
})
