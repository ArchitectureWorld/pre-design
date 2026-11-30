import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import test from 'node:test'
import {compileResearchPlan,validateResearchFindings} from '../src/research-matrix.mjs'
import {buildSectionTasks,runSectionAgents,sectionCandidate,sectionPrompt} from '../src/section-agents.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {parseOutline,outlinePrompt} from '../src/outline-contract.mjs'
import {bindSubmittedTasks,chooseTask,proposedPlan} from '../src/outline-planning.mjs'
import {draft} from './fixtures/outline.mjs'

const registryBytes=readFileSync(new URL('../src/dossier/capability-registry.json',import.meta.url))
const registry=JSON.parse(registryBytes)
const section=id=>registry.sections.find(s=>s.id===id)
const excerpt={kind:'content',materialId:'intake',quote:'片区经济以已登记的仓储服务为主。'}
const evidence=[excerpt]
function confirmed(groups){
 const chapters=Object.entries(groups).map(([id,tasks])=>({id,tasks,dependsOn:[],assessment:{level:'conditional'}}))
 return {version:8,flow:chapters.map(c=>c.id),draft:{chapters,evidence,conditions:[]}}
}
function card(task,skillIds){
 return {taskId:task.id,skillIds,status:'supported',answer:excerpt.quote,
  conclusions:[{kind:'fact',text:excerpt.quote,evidenceIndexes:[0],assumptions:[]}],gaps:[]}
}

test('同章两节各取自己的主责和协同，跨章主责保留；引用、审核与交付分别留在正式角色内',()=>{
 const plan=compileResearchPlan(confirmed({'02':[section('S02.05').title,section('S02.06').title]}))
 const [industry,nature]=plan.tasks
 assert.deepEqual([industry.skillIds,nature.skillIds],[['C04.01'],['C06.02']])
 assert.equal(industry.sectionBinding.sectionId,'S02.05')
 assert.deepEqual(industry.sectionBinding.roles.support,['R01','R02','R04','A02'])
 assert.ok(industry.sectionBinding.roles.reference.includes('C02.01'))
 assert.ok(industry.sectionBinding.roles.review.includes('Q02'))
 assert.ok(industry.sectionBinding.roles.deliver.includes('V06'))
 assert.equal(plan.registryHash,createHash('sha256').update(registryBytes).digest('hex'))
 const matrixUses=compileResearchPlan(confirmed({'09':[section('S09.05').title]})).tasks[0]
 assert.deepEqual(matrixUses.skillIds,['C09.03','C09.02'])
 assert.deepEqual(validateResearchFindings([card(matrixUses,['C09.03'])],{tasks:[matrixUses]},evidence)[0].skillIds,['C09.03'])
 for(const id of ['C09.01','R06','Q01','V06']){
  assert.throws(()=>validateResearchFindings([card(matrixUses,[id])],{tasks:[matrixUses]},evidence))
 }
})

test('75 个模板保持登记的七种角色；只有所选任务进入计划，不把能力登记当作模型回执',()=>{
 const outline=confirmed(Object.fromEntries(registry.chapters.map(c=>[c.id,c.sectionIds.map(id=>section(id).title)])))
 const plan=compileResearchPlan(outline)
 assert.equal(plan.tasks.length,75)
 for(const task of plan.tasks){
  const matched=registry.sections.find(s=>s.chapterId===task.chapterId&&s.title===task.title)
  assert.equal(task.sectionBinding?.sectionId,matched.id)
  for(const role of Object.keys(registry.roles)){
   const ids=registry.relations.filter(r=>r.sectionId===matched.id&&r.role===role).map(r=>r.skillId)
   assert.deepEqual(task.sectionBinding.roles[role],ids)
  }
 }
 assert.equal(compileResearchPlan(confirmed({'06':[section('S06.06').title]})).tasks.length,1)
})

test('按已采用条目的原文追踪改名与重排；重复、改成另一模板和自由任务保留章级方法及原因',()=>{
 const original=section('S02.05').title,another=section('S02.06').title,renamed='已确认的片区产业观察'
 const d=draft()
 d.chapters[1].tasks=[original,another,'只研究委托中三个站点的接送节奏']
 let planning=proposedPlan(d,{source:null,dossier:null})
 planning=chooseTask(planning,{chapterId:'02',index:0,action:'adopt',text:renamed})
 planning.entries['02'].reverse()
 const o={version:3,flow:['02'],draft:bindSubmittedTasks(d,planning,['02']),planning}
 let tasks=compileResearchPlan(o).tasks
 assert.deepEqual(tasks.map(t=>t.title),['只研究委托中三个站点的接送节奏',another,renamed])
 assert.deepEqual(tasks.map(t=>t.sectionBinding?.sectionId??null),[null,'S02.06','S02.05'])
 assert.equal(tasks[0].sectionBinding.basis,'chapter_default')
 assert.ok(tasks[0].sectionBinding.reason)
 assert.deepEqual(tasks[0].skillIds,['C02.01','C02.02','C02.03'])
 planning.entries['02'].push({original:'另一条已确认的自由任务',text:renamed,state:'adopted'})
 assert.equal(compileResearchPlan(o).tasks[2].sectionBinding.basis,'chapter_default')
 o.planning=chooseTask(planning,{chapterId:'02',index:1,action:'adopt',text:original})
 bindSubmittedTasks(d,o.planning,['02'])
 tasks=compileResearchPlan(o).tasks
 assert.equal(tasks.find(t=>t.title===original).sectionBinding.basis,'chapter_default')
 const free=compileResearchPlan(confirmed({'02':['请补充'+original,section('S08.02').title,'西区调查 S02.05.pdf']}))
 assert.ok(free.tasks.every(t=>t.sectionBinding.basis==='chapter_default'))
})

test('资料总档主责及仅引用既有研究的模板能记录零个专业方法；其他模板、自定义及旧卡继续验证实际方法',()=>{
 for(const id of ['S01.05','S03.02','S04.06']){
  const s=section(id),plan=compileResearchPlan(confirmed({[s.chapterId]:[s.title]})),task=plan.tasks[0]
  assert.deepEqual(task.skillIds,[])
  const insufficient={...card(task,[]),status:'insufficient',conclusions:[],gaps:['缺少冻结的已有研究。']}
  assert.deepEqual(validateResearchFindings([insufficient],plan,evidence)[0].skillIds,[])
  for(const wrong of ['D09','R06','C05.04'])assert.throws(()=>validateResearchFindings([{...insufficient,skillIds:[wrong]}],plan,evidence))
 }
 for(const name of [section('S01.01').title,'自由任务']){
  const plan=compileResearchPlan(confirmed({'01':[name]})),task=plan.tasks[0]
  assert.throws(()=>validateResearchFindings([card(task,[])],plan,evidence))
  const {sectionBinding,...legacy}=task
  assert.throws(()=>validateResearchFindings([card(task,[])],{tasks:[legacy]},evidence))
 }
})

test('资料总档取用节可以报告来源已记载的事实和缺口，不能新增依赖假设的专业建议',()=>{
 const plan=compileResearchPlan(confirmed({'01':[section('S01.05').title]})),task=plan.tasks[0]
 const facts=card(task,[])
 assert.deepEqual(validateResearchFindings([facts],plan,evidence)[0],facts)
 const recommendation={...facts,status:'conditional',conclusions:[{kind:'proposal',text:'按增长假设新建产业基地。',evidenceIndexes:[0],assumptions:['市场会增长。']}]}
 assert.throws(()=>validateResearchFindings([recommendation],plan,evidence),/资料|总档/)
})

test('自由任务与正式节编号可混用，进入既有确认编辑器时一律得到可编辑标题',()=>{
 const d=draft()
 d.chapters[1].tasks=['码头夜班接送安排',{sectionId:'S02.05'}]
 const parsed=parseOutline(JSON.stringify(d),[])
 assert.deepEqual(parsed.chapters[1].tasks,['码头夜班接送安排',section('S02.05').title])
 assert.deepEqual(parsed.chapters[1].taskTemplates,[{sectionId:'S02.05',title:section('S02.05').title}])
 const [custom,bound]=compileResearchPlan({version:1,flow:['02'],draft:parsed}).tasks
 assert.equal(bound.sectionBinding.basis,'section_id')
 assert.equal(bound.sectionBinding.sectionId,'S02.05')
 assert.equal(custom.sectionBinding.basis,'chapter_default')
 assert.deepEqual(parseOutline(JSON.stringify(parsed),[]).chapters[1].taskTemplates,parsed.chapters[1].taskTemplates)
 parsed.chapters[1].taskTemplates[0].title='码头夜班接送安排'
 assert.throws(()=>parseOutline(JSON.stringify(parsed),[]))
 assert.ok(outlinePrompt({history:[]}).includes('S02.05'))
 for(const invalid of [{sectionId:'S08.02'},{sectionId:'S02.88'},{sectionId:'S02.05',title:'随便的自由任务'}]){
  d.chapters[1].tasks=[invalid]
  assert.throws(()=>parseOutline(JSON.stringify(d),[]))
 }
})

test('逐节研究按跨章主责提供方法，审核只收到实际研究方法和注册审核分工',()=>{
 const o=confirmed({'02':[section('S02.05').title]}),plan=compileResearchPlan(o)
 const [spec]=buildSectionTasks(plan,o),job={payload:{researchPlan:plan}}
 const research=sectionPrompt({spec,role:'research',feedback:[]},{name:'测试'},o,job,[],{upstream:[],baseEvidence:evidence},'',false)
 const payload=JSON.parse(research.split('任务数据：').at(-1))
 assert.deepEqual(payload.skills,[{id:'C04.01',name:'人口经济与需求基础'}])
 assert.match(payload.chapterMethod,/人口、行为、支付能力/)
 const candidate=sectionCandidate(JSON.stringify({finding:card(spec,['C04.01'])}),{task:spec,baseEvidence:evidence,materials:[],materialReads:[],webReads:[]})
 const review=sectionPrompt({spec,candidate,role:'review',dependencies:[],feedback:[]},{name:'测试'},o,job,[],null,'',false)
 const reviewData=JSON.parse(review.split('任务数据：').at(-1))
 assert.deepEqual(reviewData.task.skillIds,['C04.01'])
 assert.equal(reviewData.task.sectionBinding.sectionId,'S02.05')
 assert.ok(reviewData.reviewSkills.some(s=>s.id==='Q02'&&s.name==='数量与空间结果复核'))
})

test('引用节只能使用实际取得的对应专业卡和引文，缺卡后可交接具体缺口',()=>{
 const o=confirmed({'03':[section('S03.02').title],'05':[section('S05.05').title]})
 const plan=compileResearchPlan(o),[reference,producer]=plan.tasks
 const source=card(producer,['C05.03']),cited=card(reference,[])
 const other={...excerpt,materialId:'observations',quote:'一条没有交给上游使用的原文。'}
 const baseEvidence=[excerpt,other]
 const params={task:reference,baseEvidence,materials:[],materialReads:[],webReads:[]}
 const response=JSON.stringify({finding:cited})
 assert.throws(()=>sectionCandidate(response,params),/已有研究|引用/)
 assert.throws(()=>sectionCandidate(response,{...params,upstreamFindings:[{...source,skillIds:['C02.01']}]}),/已有研究|引用/)
 const uncovered=structuredClone(cited)
 uncovered.conclusions[0].evidenceIndexes=[1]
 assert.throws(()=>sectionCandidate(JSON.stringify({finding:uncovered}),{...params,upstreamFindings:[source]}),/已有研究|引用/)
 const result=sectionCandidate(response,{...params,upstreamFindings:[source]})
 assert.deepEqual(result.finding.skillIds,[])
 assert.equal(result.evidence[0].quote,excerpt.quote)
 const proposed={...source,status:'conditional',conclusions:[{...source.conclusions[0],kind:'proposal',assumptions:['原方案待现场核实。']}]}
 assert.throws(()=>sectionCandidate(response,{...params,upstreamFindings:[proposed]}),/事实|引用/)
 const reuseProposal={...cited,conclusions:[{...cited.conclusions[0],kind:'proposal'}]}
 assert.throws(()=>sectionCandidate(JSON.stringify({finding:reuseProposal}),{...params,upstreamFindings:[source]}),/已有研究|引用/)
 const retained=sectionCandidate(JSON.stringify({finding:reuseProposal}),{...params,upstreamFindings:[proposed]}).finding
 assert.equal(retained.status,'conditional')
 assert.deepEqual(validateResearchFindings([cited,source],plan,baseEvidence)[0],cited)
 assert.throws(()=>validateResearchFindings([uncovered,source],plan,baseEvidence),/已有研究|引用/)
 const missing={...cited,status:'insufficient',answer:'尚缺能够复核的案例研究。',conclusions:[],gaps:['缺少已完成的案例筛选及其来源。']}
 assert.deepEqual(sectionCandidate(JSON.stringify({finding:missing}),params).finding,missing)
})

test('引用节经真实队列收到已审研究卡，不重启上游研究或网络检索', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const o=confirmed({'03':[section('S03.02').title],'05':[section('S05.05').title]})
 o.draft.chapters.find(c=>c.id==='05').dependsOn=['03']
 const plan=compileResearchPlan(o),dbEnv=await createTestDb()
 t.after(dbEnv.close)
 await createBaseTables(dbEnv.db)
 const store=await createSectionAgentStore(dbEnv.db)
 const project={id:randomUUID(),name:'案例引用测试',owner_id:'tester'}
 const job={id:randomUUID(),payload:{researchPlan:plan,publicResearch:true,inputFingerprint:'confirmed'},policy_snapshot:{revision:1}}
 await dbEnv.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 await dbEnv.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[job.id,project.id])
 const calls=[]
 const workers={async runSectionAgent(_project,{attemptId,role,prompt,allowWebRead}){
  const data=JSON.parse(prompt.split('任务数据：').at(-1))
  calls.push({task:data.task.id,role,allowWebRead,upstream:data.approvedDependencies.map(f=>f.taskId)})
  const response=role==='review'?{taskId:data.task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}:
   {finding:card(data.task,data.task.skillIds)}
  return {response:JSON.stringify(response),execution:{role,attemptId,sessionId:randomUUID(),outcome:'completed',parent:{requests:[{model:'test'}]},actualRoute:{provider:'test',model:'test'}}}
 }}
 const execute=job=>runSectionAgents({store,workers,project,outline:o,job,materials:[],dossierText:'',signal:new AbortController().signal,
  stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 const result=await execute(job)
 assert.equal(result.status.status,'completed')
 assert.deepEqual(calls.filter(c=>c.role==='research'),[
  {task:'outline-05-1',role:'research',allowWebRead:true,upstream:[]},
  {task:'outline-03-1',role:'research',allowWebRead:false,upstream:['outline-05-1']},
 ])
 assert.deepEqual(result.handoff.findings.map(f=>f.skillIds),[[],['C05.03']])
 const nextJob={...job,id:randomUUID()}
 await dbEnv.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[nextJob.id,project.id])
 const reused=await execute(nextJob)
 assert.equal(reused.handoff.runJobId,job.id)
 assert.equal(calls.length,4,'同一冻结版本的研究和独立审核应全部复用')
})

test('已选的竞品案例节先产出，纯引用节后读取；保留初步方向及其余真实前置和用户顺序',()=>{
 const o=confirmed({'03':[section('S03.02').title,section('S03.01').title],
  '04':[section('S04.02').title,section('S04.06').title],
  '05':[section('S05.05').title,section('S05.03').title]})
 o.draft.chapters.find(c=>c.id==='04').dependsOn=['03']
 o.draft.chapters.find(c=>c.id==='05').dependsOn=['01','02','03','04']
 const plan=compileResearchPlan(o),tasks=buildSectionTasks(plan,o)
 assert.deepEqual(tasks.map(t=>t.id),['outline-03-1','outline-03-2','outline-04-1','outline-04-2','outline-05-1','outline-05-2'])
 const deps=Object.fromEntries(tasks.map(t=>[t.id,t.dependsOn]))
 assert.deepEqual(deps['outline-05-2'],['outline-03-2','outline-04-1'])
 assert.deepEqual(deps['outline-05-1'],['outline-03-2','outline-04-1'])
 assert.deepEqual(deps['outline-04-1'],['outline-03-2'])
 assert.deepEqual(deps['outline-03-1'],['outline-05-1','outline-05-2'])
 assert.ok(deps['outline-04-2'].includes('outline-05-2'))
 assert.deepEqual(tasks.at(-1).externalDependencies,['01','02'])
 const only=confirmed({'03':[section('S03.02').title]})
 assert.deepEqual(buildSectionTasks(compileResearchPlan(only),only).map(t=>[t.id,t.dependsOn]),[['outline-03-1',[]]])
})
