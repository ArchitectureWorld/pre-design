import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {compileResearchPlan,validateResearchFindings,researchPrompt} from '../src/research-matrix.mjs'
import {buildSectionTasks,sectionPrompt,sectionInputHash} from '../src/section-agents.mjs'
import {professionalMethodCatalog,professionalMethodsHash} from '../src/dossier/professional-methods.mjs'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {runSectionAgents} from '../src/agent-activity-sections.mjs'

const registry=JSON.parse(readFileSync(new URL('../src/dossier/capability-registry.json',import.meta.url)))
const section=id=>registry.sections.find(s=>s.id===id)
function outlineFor(ids){
 const flow=[...new Set(ids.map(id=>section(id).chapterId))]
 return {version:1,flow,draft:{conditions:[],evidence:[{kind:'content',quote:'已核项目条件。'}],
  chapters:flow.map(id=>({id,title:id,tasks:ids.filter(s=>section(s).chapterId===id).map(s=>section(s).title),
   dependsOn:[],gaps:[],cannotDo:[],basis:[],assessment:{level:'conditional'}}))}}
}
const supported=task=>({taskId:task.id,skillIds:task.skillIds,status:'supported',answer:'依据已核条件形成的判断。',
 conclusions:[{kind:'inference',text:'依据已核条件形成的判断。',evidenceIndexes:[0],assumptions:[]}],gaps:[]})

test('方向推荐依次消费比较与候选，问题识别的同名能力不冒充候选成果',()=>{
 const outline=outlineFor(['S03.05','S03.01','S03.04','S03.03'])
 const plan=compileResearchPlan(outline),tasks=buildSectionTasks(plan,outline)
 const bySection=new Map(tasks.map(t=>[t.sectionBinding.sectionId,t]))
 assert.deepEqual(tasks.map(t=>t.id),plan.tasks.map(t=>t.id),'调度不能改写已确认的汇报位置')
 assert.deepEqual(bySection.get('S03.04').dependsOn,[bySection.get('S03.03').id])
 assert.deepEqual(bySection.get('S03.05').dependsOn,[bySection.get('S03.04').id])
 assert.deepEqual(bySection.get('S03.03').dependsOn,[])
 assert.deepEqual(bySection.get('S03.01').dependsOn,[])
 const done=new Set(),levels=[]
 while(done.size<tasks.length){
  const ready=tasks.filter(task=>!done.has(task.id)&&task.dependsOn.every(id=>done.has(id)))
  assert.ok(ready.length,'必需成果图必须有可运行任务，不能死锁')
  levels.push(ready.map(t=>t.sectionBinding.sectionId))
  for(const task of ready)done.add(task.id)
 }
 assert.deepEqual(levels,[['S03.01','S03.03'],['S03.04'],['S03.05']])
})

test('需求、案例等普通引用保持可选，不生成相互等待或自动扩章',()=>{
 const outline=outlineFor(['S03.03','S03.04','S03.05','S04.01'])
 const plan=compileResearchPlan(outline),tasks=buildSectionTasks(plan,outline)
 const comparison=tasks.find(t=>t.sectionBinding.sectionId==='S03.04')
 assert.ok(comparison.optionalReferenceSkillIds.includes('C04.03'))
 assert.equal(comparison.requiredResults[0].skillId,'C03.01')
 assert.ok(comparison.dependsOn.every(id=>id.startsWith('outline-03-')))
 assert.deepEqual(plan.reportOrder,['03','04'])
 assert.equal(plan.tasks.length,4)
 assert.deepEqual(plan.feedback,[{from:['04'],to:'03',action:'review_direction',requiresNewVersion:true}])
})

test('缺选上游可形成有前提的设想，但不能冒充已完成的支持性推荐',()=>{
 const outline=outlineFor(['S03.05']),plan=compileResearchPlan(outline)
 const [task]=buildSectionTasks(plan,outline)
 assert.deepEqual(task.dependsOn,[],'不能自动加入用户没有选择的任务')
 assert.equal(task.requiredResults[0].state,'not_selected_requires_existing_result')
 const finding=supported(task)
 assert.throws(()=>validateResearchFindings([finding],plan,outline.draft.evidence),/必需的已审成果.*发展方向比较/u)
 finding.status='conditional'
 finding.conclusions[0].kind='proposal'
 finding.conclusions[0].assumptions=['须先完成候选方向比较，当前仅作为备选设想。']
 finding.gaps=['尚缺候选方向比较成果，推荐顺序尚不能确定。']
 assert.equal(validateResearchFindings([finding],plan,outline.draft.evidence)[0].status,'conditional')
 finding.gaps=[]
 assert.throws(()=>validateResearchFindings([finding],plan,outline.draft.evidence),/必需的已审成果/u)
 finding.status='insufficient';finding.conclusions=[];finding.gaps=['尚缺方向比较成果。']
 assert.equal(validateResearchFindings([finding],plan,outline.draft.evidence)[0].status,'insufficient')
})

test('本轮缺失、错误任务或资料不足的上游卡不能被当作已交接成果',()=>{
 const outline=outlineFor(['S03.03','S03.04','S03.05']),plan=compileResearchPlan(outline)
 const tasks=buildSectionTasks(plan,outline),comparison=tasks[1],recommendation=tasks[2],upstream=supported(comparison)
 const value=supported(recommendation),single={tasks:[recommendation]}
 assert.throws(()=>validateResearchFindings([value],single,outline.draft.evidence,{upstreamFindings:[]}),/必需的已审成果/u)
 assert.throws(()=>validateResearchFindings([value],single,outline.draft.evidence,{upstreamFindings:[{...upstream,taskId:'outline-03-12'}]}),/必需的已审成果/u)
 assert.throws(()=>validateResearchFindings([value],single,outline.draft.evidence,{upstreamFindings:[{...upstream,skillIds:['C03.01']}]}),/必需的已审成果/u)
 assert.throws(()=>validateResearchFindings([value],single,outline.draft.evidence,{upstreamFindings:[{...upstream,status:'insufficient',gaps:['尚无可用比较']}]}),/必需的已审成果/u)
 assert.equal(validateResearchFindings([value],single,outline.draft.evidence,{upstreamFindings:[upstream]})[0].status,'supported')
})

test('实际研究和独立审核都收到具体方法、必需成果与冻结上游版本',()=>{
 const outline=outlineFor(['S03.03','S03.04','S03.05']),plan=compileResearchPlan(outline)
 const tasks=buildSectionTasks(plan,outline),task=tasks[2],finding=supported(task),upstream=supported(tasks[1])
 const evidence=outline.draft.evidence,candidate={finding,candidateHash:'a'.repeat(64),evidence}
 const dependency={taskId:tasks[1].id,candidate:{finding:upstream,candidateHash:'b'.repeat(64),evidence}}
 const claim={spec:task,role:'research',feedback:[],dependencies:[dependency]}
 const job={payload:{researchPlan:plan}},context={baseEvidence:evidence,upstream:[upstream]}
 const research=sectionPrompt(claim,{name:'测试'},outline,job,[],context,'',false)
 const review=sectionPrompt({...claim,role:'review',candidate},{name:'测试'},outline,job,[],null,'',false)
 for(const prompt of [research,review]){
  const data=JSON.parse(prompt.split('\n任务数据：').at(-1))
  assert.deepEqual(data.professionalMethods.map(method=>method.skillId),['C03.03'])
  assert.ok(data.professionalMethods[0].inputs.length&&data.professionalMethods[0].steps.length&&data.professionalMethods[0].acceptance.length)
  assert.equal(data.professionalMethods[0].output.type,'positioning-decision')
  assert.equal(data.requiredResults[0].available,true)
  assert.deepEqual(data.requiredResults[0].sourceVersions,[{taskId:tasks[1].id,candidateHash:dependency.candidate.candidateHash}])
  assert.equal(data.methodCatalogHash,professionalMethodsHash)
  assert.equal(data.approvedDependencies[0].taskId,tasks[1].id)
 }
 assert.match(researchPrompt(plan),/不能自行另造候选替代/u)
})

test('新方法及成果依赖不注入无版本的历史冻结编排',()=>{
 const outline=outlineFor(['S03.03','S03.04','S03.05']),plan=compileResearchPlan(outline)
 const legacy={...plan}
 delete legacy.professionalMethodsVersion
 delete legacy.methodCatalog
 delete legacy.methodCatalogHash
 legacy.tasks=plan.tasks.map(({methodRefs,requiredResults,optionalReferenceSkillIds,...task})=>task)
 const tasks=buildSectionTasks(legacy,outline)
 assert.deepEqual(tasks.map(t=>t.dependsOn),[[],[],[]])
 const raw=sectionPrompt({spec:tasks[2],role:'research',feedback:[]},{name:'测试'},outline,{payload:{researchPlan:legacy}},[],
  {baseEvidence:outline.draft.evidence,upstream:[]},'',false)
 const data=JSON.parse(raw.split('\n任务数据：').at(-1))
 assert.equal(data.professionalMethods,undefined)
 assert.equal(data.requiredResults,undefined)
})

test('已发布单节证据复核保持范围，复制来的全量必需成果不变成重跑要求',()=>{
 const outline=outlineFor(['S03.03','S03.04','S03.05']),plan=compileResearchPlan(outline)
 const published={...plan.tasks[2],publishedSection:{draftId:'frozen-draft',sourceTaskId:plan.tasks[2].id}}
 const local={...plan,tasks:[published]}
 const [task]=buildSectionTasks(local,outline)
 assert.deepEqual(task.dependsOn,[])
 assert.deepEqual(task.requiredResults,[])
 assert.equal(validateResearchFindings([supported(task)],local,outline.draft.evidence)[0].status,'supported')
})

test('循环或重复任务在进入队列前拒绝，全部登记节仍可形成无环成果图',()=>{
 const outline=outlineFor(['S03.03','S03.04','S03.05']),plan=compileResearchPlan(outline)
 outline.draft.chapters[0].dependsOn=['03']
 assert.throws(()=>buildSectionTasks(plan,outline),/依赖成环/u)
 outline.draft.chapters[0].dependsOn=[]
 assert.throws(()=>buildSectionTasks({...plan,tasks:[plan.tasks[0],plan.tasks[0]]},outline),/重复任务/u)
 const all=outlineFor(registry.sections.map(s=>s.id))
 assert.equal(buildSectionTasks(compileResearchPlan(all),all).length,75)
})

test('方法目录独立冻结，实际方法变化进入输入指纹，不影响其它调用的目录',()=>{
 const a=professionalMethodCatalog(['C03.02']),b=professionalMethodCatalog(['C03.02'])
 a[0].steps[0]='外部局部修改'
 assert.notEqual(a[0].steps[0],b[0].steps[0])
 const outline=outlineFor(['S03.04']),plan=compileResearchPlan(outline)
 const job={payload:{inputFingerprint:'frozen',researchPlan:plan},policy_snapshot:{revision:1}}
 const before=sectionInputHash(job)
 plan.methodCatalog[0].version+=1
 assert.notEqual(sectionInputHash(job),before)
})

test('真实任务队列等待当前候选审核，比较和推荐使用同一冻结上游版本',
 {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),owner_id:'professional-result-test',name:'模拟方向比较'}
 const outline=outlineFor(['S03.05','S03.04','S03.03']),plan=compileResearchPlan(outline)
 const job={id:randomUUID(),policy_snapshot:{revision:1},payload:{researchPlan:plan,inputFingerprint:'confirmed-methods'}}
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[job.id,project.id])
 const store=await createSectionAgentStore(env.db),calls=[],reviewed=new Map()
 const workers={async runSectionAgent(_project,{attemptId,role,prompt}){
  const data=JSON.parse(prompt.split('\n任务数据：').at(-1)),task=plan.tasks.find(task=>task.id===data.task.id)
  calls.push(role+':'+task.sectionBinding.sectionId)
  for(const result of data.requiredResults??[]){
   assert.equal(result.available,true)
   for(const source of result.sourceVersions){
    assert.equal(source.candidateHash,reviewed.get(source.taskId),'必须交接刚刚审核的候选版本')
    assert.ok(data.approvedDependencies.some(f=>f.taskId===source.taskId))
   }
  }
  let response
  if(role==='review'){
   reviewed.set(task.id,data.candidateHash)
   response=JSON.stringify({taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]})
  }else response=JSON.stringify({finding:supported(task),materials:[],policySources:[],externalSources:[]})
  return {response,materialReads:[],webReads:[],execution:{attemptId,role,sessionId:'section-'+role+'-'+attemptId,
   outcome:'completed',parent:{requests:[{model:'test'}]},actualRoute:{provider:'test',model:'test'}}}
 }}
 const result=await runSectionAgents({store,workers,project,job,outline,materials:[],dossierText:'',
  signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.equal(result.status.status,'completed')
 assert.deepEqual(calls,['research:S03.03','review:S03.03','research:S03.04','review:S03.04','research:S03.05','review:S03.05'])
 assert.deepEqual(result.handoff.findings.map(f=>f.taskId),plan.tasks.map(task=>task.id))
})
