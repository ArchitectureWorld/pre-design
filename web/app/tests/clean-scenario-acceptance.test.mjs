import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as acceptance from '../../../scripts/run-clean-scenario-acceptance.mjs'
import {workflowDraftMutation} from '../src/workflow-ui.js'
import {calculateWorksheet,registerCalculationRead} from '../src/section-calculation.mjs'
import {digest} from '../src/dossier/contract.mjs'
import {compileResearchPlan} from '../src/research-matrix.mjs'
import {workflowFingerprint} from '../src/workflow-contract.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {renderNativeDocument} from '../src/layout-library/render.mjs'
import {sectionScopeBasis,applySectionScopeReview} from '../src/section-agents.mjs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

function roundRequest(runId,sourceId,step){
  return 'fresh-'+createHash('sha256').update(JSON.stringify([runId,sourceId,step])).digest('hex').slice(0,40)
}
import {assertSourceOnly, validateScenarioSources} from '../../../scripts/run-clean-scenario-acceptance.mjs'

test('场景清单必须锁定 18 个当前启用的合成项目', () => {
  const ledger=Array.from({length:18},(_,i)=>{
    const code='S'+String(i+1).padStart(2,'0')
    return {code,name:`流程验收 ${code}｜场景｜合成实例`,projectId:`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`}
  })
  const active=[...ledger.map(row=>({name:row.name,id:row.projectId})),{id:'business',name:'少潭河水库'}]
  const selected=validateScenarioSources(ledger,active)
  assert.equal(selected.length,18)
  assert(!selected.some(row=>row.sourceId==='business'))
  assert.throws(()=>validateScenarioSources(ledger.slice(1),active))
  assert.throws(()=>validateScenarioSources(ledger.map((row,i)=>i===0?{...row,projectId:ledger[1].projectId}:row),active))
  assert.throws(()=>validateScenarioSources(ledger,active.map((row,i)=>i===0?{...row,name:'少潭河水库'}:row)))
})

test('清零核验拒绝素材漂移或任意一种历史状态', () => {
  const files=[{filename:'原件.pdf',relativePath:'原始资料/原件.pdf',sha256:'abc',bytes:14}]
  const clean={materials:[...files],jobs:[],annotations:[],outline:{version:0},core:{proposals:[]},
    workflow:{current:null,history:[],visuals:{current:null,history:[]}}}
  assert.doesNotThrow(()=>assertSourceOnly(clean,files))
  assert.throws(()=>assertSourceOnly({...clean,materials:[{...files[0],sha256:'new'}]},files))
  assert.throws(()=>assertSourceOnly({...clean,jobs:[{}]},files))
  assert.throws(()=>assertSourceOnly({...clean,annotations:[{}]},files))
  assert.throws(()=>assertSourceOnly({...clean,outline:{version:1}},files))
  assert.throws(()=>assertSourceOnly({...clean,workflow:{...clean.workflow,history:[{}]}},files))
  assert.throws(()=>assertSourceOnly({...clean,workflow:{...clean.workflow,visuals:{current:null,history:[{}]}}},files))
})

test('目录推荐分段可在同批检查点重开，留下真实任务和目录版本供选择', async t => {
  assert.equal(typeof acceptance.scopedRunner, 'function', '需要可执行分段入口')
  const dir=await mkdtemp(join(tmpdir(),'scenario-acceptance-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const projectId='10000000-0000-0000-0000-000000000001'
  const sourceId='10000000-0000-0000-0000-000000000002'
  const dossierId='10000000-0000-0000-0000-000000000003'
  const recommendId='10000000-0000-0000-0000-000000000004'
  const scenario={code:'S01',name:'流程验收 S01｜区位｜合成实例',sourceId,materials:[]}
  const folder=join(dir,'S01')
  await mkdir(folder)
  await writeFile(join(folder,'checkpoint.json'),JSON.stringify({sourceId,projectId,
    archivedAt:'2026-11-25T01:01:00Z',cleanAt:'2026-11-25T01:00:00Z',
    requests:Object.fromEntries(['create','dossier'].map(k=>[k,{body:{requestId:roundRequest('use-recommend',sourceId,k)}}])),jobs:{dossier:dossierId}}))
  const state={id:projectId,name:scenario.name,revision:1,materials:[],workflow:{current:null,agentRun:null,visuals:{current:null}},
    jobs:[{id:dossierId,kind:'dossier',status:'completed'}],outline:{status:'empty',version:0,draft:null}}
  let submissions=0
  const api={async json(path,body) {
    if(path===`/projects/${projectId}/state`&&!body)return structuredClone(state)
    if(path===`/projects/${projectId}/dossier`&&!body)return {revision:1,hasUnmergedInputs:false}
    if(path===`/projects/${projectId}/outline/draft`&&body?.planningMode==='recommend'){
      submissions++
      state.jobs.push({id:recommendId,kind:'outline',status:'completed',result:{version:1}})
      state.outline={status:'draft',version:1,lastJob:{id:recommendId,status:'completed'},flow:['01'],flowReviewed:false,
        inputHash:'frozen',draft:{chapters:[{id:'01',tasks:['现状梳理']}],questions:[]},planning:{revision:0,entries:{'01':[{text:'现状梳理'}]}}}
      return {id:recommendId}
    }
    throw Error('该阶段不应提交 '+path)
  }}
  const run=()=>acceptance.scopedRunner({api,dir,runId:'use-recommend',scenario,waitMinutes:1,until:'recommend'})('run')
  await run()
  await run()
  assert.equal(submissions,1)
  const receipt=JSON.parse(await readFile(join(folder,'outline-recommend.json'),'utf8'))
  assert.equal(receipt.projectId,projectId)
  assert.equal(receipt.jobId,recommendId)
  assert.equal(receipt.outline.version,1)
  assert.equal(receipt.outline.planning.entries['01'][0].text,'现状梳理')
})

test('保留旧实例时，已核对的新项目独立命名且不会归档来源',async t=>{
  assert.equal(typeof acceptance.scopedRunner,'function')
  const dir=await mkdtemp(join(tmpdir(),'keep-scenario-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const folder=join(dir,'S01')
  await mkdir(folder)
  const projectId='10000000-0000-0000-0000-000000000001',sourceId='10000000-0000-0000-0000-000000000002'
  const scenario={code:'S01',name:'流程验收 S01｜区位｜合成实例',sourceId,materials:[],metadata:{}}
  let newName
  const state={id:projectId,materials:[],jobs:[],annotations:[],outline:{version:0},workflow:{current:null,history:[],visuals:{current:null,history:[]}}}
  const api={async json(path,body){
    if(path==='/projects'&&body){newName=body.name;return {id:projectId,name:newName}}
    if(path==='/projects')return [{id:sourceId,name:scenario.name}]
    if(path===`/projects/${projectId}/state`)return {...state,name:newName}
    if(path===`/projects/${projectId}/dossier`||path===`/projects/${projectId}/layout-bindings`)return {revision:0}
    if(path===`/projects/${projectId}/artifacts`)return []
    throw Error('不应修改来源 '+path)
  }}
  const options={api,dir,runId:'nov25',scenario,waitMinutes:1,keepPrior:true}
  await acceptance.scopedRunner(options)('reset')
  const saved=JSON.parse(await readFile(join(folder,'checkpoint.json'),'utf8'))
  assert.match(newName,/nov25/)
  assert.equal(saved.projectId,projectId)
  assert.ok(saved.cleanAt&&saved.keepPrior)
  assert.equal(saved.archivedAt,undefined)
  await assert.rejects(acceptance.scopedRunner({...options,keepPrior:false})('reset'),/保留|替换/)
})

const exampleChoice={sourceBoundary:'仅核对本轮委托和原始资料中的指标',expected:['delivery','business-hold'],flow:['01','09'],confirmOutline:true}
const exampleQuestion={id:'q-scale',chapterIds:['09'],blocking:true,intent:'evidence',prompt:'能提供盖章的营业面积表吗？',reason:'没有面积无法核算租金'}
const outlineWithQuestions={status:'draft',version:3,inputHash:'original-v3',flow:['01','09'],flowReviewed:true,waivers:[],
  draft:{questions:[exampleQuestion,{...exampleQuestion,id:'q-direction',intent:'decision',prompt:'选择哪项方向？'}, {...exampleQuestion,id:'q-unused',chapterIds:['10']}]}}

test('目录授权只暂缓本场景逐项指明的原问题，区分待补原件和待选择',()=>{
  assert.equal(typeof acceptance.questionActions,'function')
  const outline=structuredClone(outlineWithQuestions)
  const explicit={questionId:'q-direction',prompt:'选择哪项方向？',reason:'委托允许保留两种方向，仅比较二者。'}
  let decisions=acceptance.questionActions(outline,{...exampleChoice,deferQuestions:[explicit]})
  assert.deepEqual(decisions.deferred,[explicit])
  assert.deepEqual(decisions.pending,[exampleQuestion])
  assert.equal(decisions.outcome,'business-hold')
  decisions=acceptance.questionActions(outline,exampleChoice)
  assert.equal(decisions.deferred.length,0)
  assert.deepEqual(decisions.pending.map(q=>q.id),['q-scale','q-direction'])
  assert.equal(decisions.outcome,'awaiting-decision')
  assert.throws(()=>acceptance.questionActions(outline,{...exampleChoice,deferQuestions:[{...explicit,prompt:'上轮旧问题'}]}),/问题/)
  assert.throws(()=>acceptance.questionActions(outline,{...exampleChoice,deferQuestions:[{...explicit,questionId:'q-unused'}]}),/问题/)
})

test('核对目录先按原建议定位所选章和任务，拒绝挪位、重复及跨场景选择',()=>{
  assert.equal(typeof acceptance.scenarioChoice,'function')
  const task={chapterId:'09',index:1,expectedText:'计算收支',action:'defer'}
  const book={runId:'round1',scenarios:{S09:{...exampleChoice,taskChoices:[task]}}}
  assert.throws(()=>acceptance.scenarioChoice(book,'round2','S09'),/批次/)
  assert.throws(()=>acceptance.scenarioChoice(book,'round1','S01'),/S01/)
  const choice=acceptance.scenarioChoice(book,'round1','S09')
  assert.equal(choice.authorization.kind,'scenario-test')
  const outline={flow:['01','10'],draft:{chapters:[{id:'01'},{id:'09'},{id:'10'}]},planning:{entries:{'09':[{text:'运营概况'},{text:'计算收支'}]}}}
  assert.deepEqual(acceptance.selectedFlow(outline,choice),['01','09'])
  assert.deepEqual(acceptance.selectedFlow(outline,{...choice,flow:'recommended'}),['01','10'])
  assert.doesNotThrow(()=>acceptance.verifyTaskSelection(outline,task))
  assert.throws(()=>acceptance.verifyTaskSelection(outline,{...task,index:0}),/原建议/)
  assert.throws(()=>acceptance.scenarioChoice({...book,scenarios:{S09:{...exampleChoice,taskChoices:[task,task]}}},'round1','S09'),/重复/)
})

test('网页与批量验收均启动当前目录的逐节独立研究及整套深化',()=>{
  assert.equal(typeof acceptance.scenarioPresentationMutation,'function')
  const project={revision:12,outline:{status:'confirmed',version:4}}
  const {baseRevision,text,...params}=acceptance.scenarioPresentationMutation(project,exampleChoice)
  assert.equal(baseRevision,12)
  assert.ok(text.includes(exampleChoice.sourceBoundary))
  assert.deepEqual(params,workflowDraftMutation(project))
  assert.deepEqual(params,{outlineVersion:4,sectionAgents:true,researchMatrix:true,deepReport:true})
  assert.throws(()=>acceptance.scenarioPresentationMutation({...project,outline:{status:'draft',version:4}},exampleChoice),/确认/)
})

const uuid=n=>'10000000-0000-0000-0000-'+String(n).padStart(12,'0')
function sectionFixture(){
  const jobId=uuid(5),projectId=uuid(1),taskId='outline-09-1',route={provider:'example',model:'read'},skillIds=['C09.1']
  const finding={taskId,status:'supported',answer:'营业面积按交接表计。',skillIds,
    conclusions:[{text:'交接表载有营业面积。',kind:'fact',evidenceIndexes:[0],assumptions:[]}],gaps:[]}
  const evidence=[{kind:'content',materialId:uuid(8),quote:'营业面积',startLine:1,endLine:1}]
  const title='营业面积与经营测算'
  const attempts=['research','review'].map((role,i)=>{
    const id=uuid(i+6),sessionId='actual-session-'+i
    return {id,jobId,taskId,role,status:'saved',revision:0,
      execution:{scope:'section-agent',sessionId,attemptId:id,role,requestedRole:i?'vision':'text',requestedPolicyRevision:8,outcome:'completed',
        parent:{status:'recorded',requests:[{sessionId,...route,evidence:'request/header'}]},calls:[{sessionId,...route,evidence:'llm/stream'}],actualRoute:route},
      ...(i?{review:{decision:'pass',issues:[]}}:{candidate:{finding,evidence,candidateHash:'c'.repeat(64)}})}
  })
  const task={taskId,chapterId:'09',title,status:'approved',revision:0,allowedSkillIds:['C09.1','C09.2'],dependsOn:[],candidateId:uuid(6),reviewId:uuid(7)}
  const job={id:jobId,projectId,kind:'workflow',status:'completed',requestId:'this-request',policyRevision:8,
    payload:{sectionAgents:true,researchMatrix:true,deepReport:true,generatePresentation:true,outlineVersion:3,outlineInputHash:'confirmed-input',
      sectionContractHash:'b'.repeat(64),reportSkillHash:'d'.repeat(64),
      researchPlan:{skillHash:'e'.repeat(64),tasks:[{id:taskId,title,chapterId:'09',skillIds:task.allowedSkillIds}]}}}
  const audit={job,run:{jobId,projectId,status:'completed',policyRevision:8,outlineVersion:3,inputHash:'frozen-study',sourceJobId:null},sections:[task],attempts}
  const project={id:projectId,materials:[{id:uuid(8),sha256:'a'.repeat(64)}],jobs:[{id:jobId,kind:'workflow',status:'completed',result:{}}],
    outline:{status:'confirmed',flow:['09'],version:3,inputHash:'confirmed-input',currentInputHash:'confirmed-input',draft:{chapters:[{id:'09',tasks:[title]}]}},
    workflow:{agentRun:{jobId,outlineVersion:3,inputHash:'frozen-study',status:'completed',counts:{total:1,approved:1,blocked:0,active:0},
      sections:[{taskId,chapterId:'09',title,status:'approved',attempts:2,skillIds,allowedSkillIds:task.allowedSkillIds,finding:{status:'supported',answer:finding.answer}}]}}}
  job.payload.inputFingerprint=workflowFingerprint(project.outline)
  return {project,audit,jobId,projectId,taskId,finding,expected:{projectId,jobId,requestId:'this-request'}}
}
test('已审核研究须具备本项目本批独立会话、真实尝试和本节申报 Skill',()=>{
  assert.equal(typeof acceptance.verifySectionEvidence,'function')
  const f=sectionFixture()
  const result=acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  assert.equal(result.outcome,'research-approved')
  assert.deepEqual(result.sections[0].declaredSkillIds,['C09.1'])
  assert.equal(result.sections[0].review.decision,'pass')
  assert.deepEqual(result.attempts.map(a=>a.sessionId),['actual-session-0','actual-session-1'])
  for(const corrupt of [
    next=>{next.audit.job.projectId=uuid(99)},next=>{next.expected.requestId='other-batch'},
    next=>{next.project.workflow.agentRun.jobId=uuid(77)},next=>{next.audit.run.sourceJobId=uuid(77)},
    next=>{next.audit.attempts=[]},next=>{next.audit.attempts[1].execution.sessionId=next.audit.attempts[0].execution.sessionId},
    next=>{next.audit.attempts[0].execution.calls=[]},next=>{next.audit.attempts[0].execution.attemptId=uuid(9)},
    next=>{next.audit.attempts[0].execution.requestedPolicyRevision++},next=>{next.audit.job.payload.sectionAgents=false},
    next=>{next.audit.job.payload.sectionAgents='false'},next=>{delete next.audit.job.payload.sectionContractHash},
    next=>{next.audit.job.payload.inputFingerprint='1'.repeat(64)},
    next=>{next.audit.attempts[0].candidate.finding.skillIds=['C10.9']},next=>{next.audit.attempts[1].review.decision='revise'},
    next=>{next.audit.attempts[0].candidate.evidence[0].materialId=uuid(99)},
  ]){
    const next=sectionFixture();corrupt(next)
    assert.throws(()=>acceptance.verifySectionEvidence(next.project,next.audit,next.expected))
  }
})
test('真实缺件须关联候选、独立阻断审核与具体缺项，失败调用保留技术失败',()=>{
  assert.equal(typeof acceptance.verifySectionEvidence,'function')
  const f=sectionFixture(),a=f.audit,p=f.project
  a.job.status=p.jobs[0].status='failed'
  a.run.status=p.workflow.agentRun.status='blocked'
  a.sections[0].status=p.workflow.agentRun.sections[0].status='blocked'
  a.sections[0].blockReason='review'
  p.workflow.agentRun.counts={total:1,approved:0,blocked:1,active:0}
  p.jobs[0].result={sectionRunId:f.jobId,counts:p.workflow.agentRun.counts}
  delete p.workflow.agentRun.sections[0].finding
  const gap='缺少盖章的营业面积表'
  Object.assign(a.attempts[0].candidate.finding,{status:'insufficient',conclusions:[],gaps:[gap]})
  a.attempts[1].review={decision:'blocked',issues:[gap]}
  assert.equal(acceptance.verifySectionEvidence(p,a,f.expected).outcome,'business-hold')
  a.attempts[0].candidate.finding.status='conditional'
  assert.equal(acceptance.verifySectionEvidence(p,a,f.expected).outcome,'awaiting-business-review')
  Object.assign(a.sections[0],{blockReason:'review_failed',reviewId:null})
  Object.assign(a.attempts[1],{status:'failed',review:null,failure:{code:'SECTION_MODEL_FAILED',message:'连接中断'}})
  assert.equal(acceptance.verifySectionEvidence(p,a,f.expected).outcome,'technical-failure')
})

test('按旧作业号显式重试只消费一次，保留旧请求、回执，运行中或终态不明不复投',async()=>{
  assert.equal(typeof acceptance.prepareStageRetry,'function')
  const projectId=uuid(1),jobId=uuid(3),replacement=uuid(4),retry={step:'dossier',jobId}
  const make=()=>({projectId,jobs:{dossier:jobId},requests:{dossier:{path:'/projects/'+projectId+'/dossier/sync',body:{requestId:'first'}}}})
  const current={id:projectId,workflow:{},jobs:[{id:jobId,kind:'dossier',status:'interrupted',error:'需检查'}]}
  const evidence={projectId,jobId,retryable:true,code:'MODEL_RATE_LIMIT',evidence:'dsh-turn-end'}
  const run=make()
  assert.equal(await acceptance.prepareStageRetry(run,current,retry,async()=>evidence),true)
  assert.equal(run.jobAttempts.dossier[0].jobId,jobId)
  assert.equal(run.jobAttempts.dossier[0].request.body.requestId,'first')
  assert.deepEqual(run.jobAttempts.dossier[0].retryEvidence,evidence)
  assert.equal(run.jobs.dossier,undefined)
  assert.equal(run.requests.dossier,undefined)
  run.jobs.dossier=replacement
  assert.equal(await acceptance.prepareStageRetry(run,current,retry,()=>{throw Error('不能重复验证并转单')}),false)
  assert.equal(run.jobs.dossier,replacement)
  for(const status of ['running','completed','cancelled']){
    await assert.rejects(acceptance.prepareStageRetry(make(),{...current,jobs:[{...current.jobs[0],status}]},retry,()=>evidence),/终态|运行|重试/)
  }
  for(const invalid of [{...evidence,retryable:false},{...evidence,jobId:replacement},{...evidence,evidence:'error-message'},{...evidence,projectId:uuid(99)}]){
    const unmodified=make()
    await assert.rejects(acceptance.prepareStageRetry(unmodified,current,retry,async()=>invalid),/收执|核实/)
    assert.equal(unmodified.jobs.dossier,jobId)
  }
  await assert.rejects(acceptance.prepareStageRetry({...make(),jobs:{dossier:jobId,recommend:replacement}},current,retry,()=>evidence),/下游/)
})

function publicationFixture(){
  const f=sectionFixture(),draftId=uuid(21),visualId=uuid(22)
  const item={id:'outline-09-1-item-1',title:'面积与口径',presentation:{visualException:'calculation'}}
  const draft={id:draftId,version:2,outlineVersion:3,inputHash:'confirmed-input',jobId:f.jobId,generationMode:'one-pass',stale:false,
    approval:null,flow:['09'],blocks:[{id:f.taskId,chapterId:'09',items:[item]}],evidence:f.audit.attempts[0].candidate.evidence,
    research:{jobId:f.jobId,reviewStatus:'approved',findings:[structuredClone(f.finding)]}}
  const deck={id:visualId,version:3,draftId,draftVersion:2,stale:false,pages:[{id:'visual-page-'+item.id,itemId:item.id,blockId:f.taskId,item}]}
  Object.assign(f.project.workflow,{current:draft,visuals:{current:deck}})
  const result={workflowDraftId:draftId,workflowVersion:2,visualId,visualVersion:3,pageCount:1}
  f.project.jobs[0].result=result
  return {...f,deck,draft,result,baseline:{draftVersion:1,visualVersion:2,draftId:uuid(18),visualId:uuid(19)},
    artifacts:[{id:'workflow-'+draftId+'-pdf',kind:'client-report',draftId,version:2,outlineVersion:3},
      {id:'workflow-visual-'+visualId+'-html',kind:'workflow-visual',version:3,draftVersion:2,pageCount:1}]}
}
test('成果绑定本次父作业、已审研究、实际页面和新版本，历史 PDF 不能通过',()=>{
  assert.equal(typeof acceptance.verifyPublication,'function')
  const verify=f=>acceptance.verifyPublication(f.project,{sourceJobId:f.jobId,deliveryJobId:f.jobId,baseline:f.baseline},
    acceptance.verifySectionEvidence(f.project,f.audit,f.expected),f.artifacts)
  assert.equal(verify(publicationFixture()).pages,1)
  for(const corrupt of [f=>f.draft.jobId=uuid(99),f=>f.result.visualId=uuid(98),f=>f.deck.draftVersion=1,
    f=>f.draft.research.jobId=uuid(96),f=>f.draft.research.findings[0].answer='另一个作业的结论',
    f=>f.draft.outlineVersion=2,f=>f.baseline.draftVersion=2,f=>f.artifacts.splice(0,1),
    f=>f.deck.pages[0].itemId='old-page',f=>{f.draft.research.calculations=[{taskId:f.taskId,receipts:[{callId:'orphan'}]}]},
    f=>{f.draft.research.scopeReviews=[{taskId:f.taskId,scopeHash:'unrelated'}]}]){
    const f=publicationFixture();corrupt(f);assert.throws(()=>verify(f))
  }
})

test('仅排版须提交并验证真实来源作业、检查点稿件和最终发布作业',()=>{
  assert.equal(typeof acceptance.layoutContinuation,'function')
  const f=publicationFixture(),source=f.project.jobs[0],deliveryId=uuid(24)
  source.status='failed'
  const checkpoint={sourceJobId:f.jobId,draftId:f.draft.id,outlineVersion:3}
  f.project.workflow.layoutCheckpoint=checkpoint
  const params=acceptance.layoutContinuation(f.project,f.jobId,f.jobId)
  assert.equal(params.sourceJobId,f.jobId)
  assert.equal(params.outlineVersion,3)
  assert.throws(()=>acceptance.layoutContinuation(f.project,f.jobId,uuid(88)))
  delete f.project.workflow.layoutCheckpoint
  const research=acceptance.verifySectionEvidence({...f.project,jobs:[{...source,status:'completed'}]},f.audit,f.expected)
  f.project.jobs.push({id:deliveryId,kind:'workflow',status:'completed',result:{...f.result,resumedFromJobId:f.jobId}})
  const receipt=acceptance.verifyPublication(f.project,{sourceJobId:f.jobId,deliveryJobId:deliveryId,layoutDraftId:f.draft.id,baseline:f.baseline},research,f.artifacts)
  assert.equal(receipt.deliveryJobId,deliveryId)
  assert.equal(receipt.sourceJobId,f.jobId)
  f.project.jobs[1].result.resumedFromJobId=uuid(88)
  assert.throws(()=>acceptance.verifyPublication(f.project,{sourceJobId:f.jobId,deliveryJobId:deliveryId,layoutDraftId:f.draft.id,baseline:f.baseline},research,f.artifacts))
})

test('阶段节流参考本场景本批上次实际结束时刻，观察和恢复同一请求不等待',()=>{
  assert.equal(typeof acceptance.remainingStageGap,'function')
  const now=Date.parse('2026-11-25T12:01:00Z')
  const run={jobs:{dossier:uuid(3)},requests:{dossier:{body:{requestId:'old'}}},jobAttempts:{dossier:[{jobId:uuid(2)}]}}
  const rows=[{id:uuid(2),status:'failed',finished_at:'2026-11-25T11:58:00Z'},
    {id:uuid(3),status:'completed',finished_at:'2026-11-25T12:00:40Z'},
    {id:uuid(62),status:'completed',finished_at:'2026-11-25T12:00:59Z'}]
  assert.equal(acceptance.remainingStageGap(run,rows,'recommend',65,now),45000)
  assert.equal(acceptance.remainingStageGap(run,rows,'recommend',10,now),0)
  assert.equal(acceptance.remainingStageGap(run,rows,'dossier',65,now),0)
  assert.equal(acceptance.remainingStageGap({...run,requests:{...run.requests,recommend:{body:{requestId:'already-pinned'}}}},rows,'recommend',65,now),0)
  assert.equal(acceptance.remainingStageGap(run,rows,'layout',65,now),0)
  const replayed={jobs:{dossier:uuid(3)},requests:{dossier:{body:{resumeDossierJobId:uuid(2)}}},jobAttempts:{dossier:[{jobId:uuid(2),request:{body:{}}}]}}
  assert.equal(acceptance.remainingStageGap(replayed,rows,'recommend',65,now),0,'零模型调用的总档回放不能重置模型休息计时')
})

test('只有本节实际研究尝试和候选共同留存的计算收执，可从原件复算为 R04 执行',()=>{
  assert.equal(typeof acceptance.verifyCalculations,'function')
  const text='规划收益为 42 万元，成本为 17 万元。'
  const sourceId=uuid(8),contentHash=createHash('sha256').update(text).digest('hex')
  const inputs=[['revenue','收益','42'],['cost','成本','17']].map(([id,label,literal])=>({id,label,literal,quote:text,sourceId,unit:'万元',basis:'source'}))
  const sources=[{sourceId,contentHash,text}]
  const worksheet=calculateWorksheet({title:'收支核验',inputs,steps:[{id:'net',label:'余额',operation:'difference',operands:['revenue','cost'],unit:'万元'}]},sources)
  const calc={...worksheet,callId:'call-real'},f=sectionFixture(),a=f.audit.attempts[0]
  a.execution.calculations=[calc];a.candidate.calculations=[structuredClone(calc)]
  const verified=acceptance.verifyCalculations(a,sources)
  assert.equal(verified[0].steps[0].value,25)
  assert.deepEqual(verified[0].affectedSteps.revenue,['net'])
  assert.equal(verified[0].callId,'call-real')
  assert.throws(()=>acceptance.verifyCalculations(a,[{...sources[0],text:'项目另有原始数值'}]),/原文|引用/)
  assert.deepEqual(acceptance.verifyCalculations({...a,execution:{...a.execution,calculations:[]}},sources),[])
  a.candidate.calculations[0].steps[0].value=999
  assert.throws(()=>acceptance.verifyCalculations(a,sources),/收执|研究卡/)
})

test('核对导出逐页实际媒体、正式封面顺序及真实 PDF 页数',async()=>{
  const f=publicationFixture(),page=f.deck.pages[0],asset=Buffer.from('media bytes'),hash=createHash('sha256').update(asset).digest('hex')
  page.item.presentation={visualAnchor:'项目营业面积'}
  page.nativeAssets={generated:{illustration:{sha256:hash,dataUrl:'data:image/webp;base64,'+asset.toString('base64'),
    promptId:'p',requestKey:'rk',provider:'test',model:'test'}}}
  const html=(visible=true)=>Buffer.from('<!doctype html><html><section data-visual-page="report-cover"></section><article data-visual-page="'+page.id+'">'+
    (visible?'<img src="'+page.nativeAssets.generated.illustration.dataUrl+'">':'')+'</article></html>')
  assert.deepEqual(acceptance.inspectMarkup(html(),f.deck,['report-cover',page.id]).missingVisuals,[])
  assert.deepEqual(acceptance.inspectMarkup(html(false),f.deck,['report-cover',page.id]).missingVisuals,[page.id])
  assert.throws(()=>acceptance.inspectMarkup(html(),f.deck,[page.id]))
  page.nativeAssets.generated.illustration.sha256='bad'
  assert.throws(()=>acceptance.inspectMarkup(html(),f.deck,['report-cover',page.id]),/哈希/)
  assert.equal(await acceptance.pdfPageCount(new URL('./fixtures/pdf-permissions/readable.pdf',import.meta.url).pathname),2)
})

test('正式渲染的文字主导页通过场景验收，空正文、转场和未兑现图件仍报缺图',()=>{
  const item={title:'首期开放范围',paragraphs:['首期开放范围限于已确权地块。'],points:[],evidenceIndexes:[0],
    pageIntent:{relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'连续说明适用范围。'}}
  const cases=[['text',{}],['empty',{paragraphs:[]}],
    ['transition',{pageRole:'transition',title:'首期开放应如何组织？',paragraphs:[]}],
    ['declared-figure',{figure:{materialId:'11111111-1111-4111-8111-111111111111',caption:'首期开放范围示意'}}],['legacy',{pageIntent:undefined}]]
  const pages=cases.map(([id,changes],index)=>{
    const page={id,itemId:id,blockId:'block-1',number:index+1,chapterTitle:'实施条件',item:{...structuredClone(item),...changes}}
    page.nativeLayout=resolvePage({page})
    return page
  })
  const html=Buffer.from(renderNativeDocument(pages,{visualOutput:true}))
  assert(html.includes(Buffer.from(item.paragraphs[0])))
  const result=acceptance.inspectMarkup(html,{pages},pages.map(page=>page.id))
  assert.equal(result.pageEvidence[0].visualVerified,true)
  assert.deepEqual(result.missingVisuals,['empty','transition','declared-figure','legacy'])
})

test('正式回执重新从本轮项目下载原件，与本地保全副本逐字节及 SHA256 对应',async t=>{
  assert.equal(typeof acceptance.recheckOriginals,'function')
  const sc=await mkdtemp(join(tmpdir(),'scenario-receipt-source-'))
  t.after(()=>rm(sc,{recursive:true,force:true}))
  await mkdir(join(sc,'originals'))
  const bytes=Buffer.from('面积42平方米。'),checksum=createHash('sha256').update(bytes).digest('hex')
  const file={filename:'原始条件.txt',relativePath:'委托/原始条件.txt',sourceMaterialId:uuid(61),sha256:checksum,bytes:bytes.length,file:uuid(61)+'.bin'}
  await writeFile(join(sc,'originals',file.file),bytes)
  const current={id:uuid(1),materials:[{...file,id:uuid(7)}]}
  const api={binary:async path=>{assert.equal(path,'/projects/'+current.id+'/materials/'+uuid(7));return bytes}}
  const rows=await acceptance.recheckOriginals(sc,{materials:[file]},current,api)
  assert.equal(rows[0].sourceId,uuid(7))
  assert.equal(rows[0].sourceMaterialId,uuid(61))
  assert.equal(rows[0].contentHash,checksum)
  assert.equal(rows[0].text,'面积42平方米。')
  await assert.rejects(acceptance.recheckOriginals(sc,{materials:[file]},current,{binary:async()=>Buffer.alloc(bytes.length)}),/原件/)
  await writeFile(join(sc,'originals',file.file),Buffer.alloc(bytes.length))
  await assert.rejects(acceptance.recheckOriginals(sc,{materials:[file]},current,api),/原件/)
})

test('专项委托走逐节研究入口，有据审核卡即可交付，整套成果仍须另行形成',()=>{
  const book={runId:'round',scenarios:{S18:{...exampleChoice,deliverable:'section-research',expected:['research-delivery','business-hold']}}}
  const choice=acceptance.scenarioChoice(book,'round','S18')
  assert.equal(choice.deliverable,'section-research')
  const f=sectionFixture()
  Object.assign(f.audit.job.payload,{sectionResearchOnly:true,generatePresentation:false})
  f.project.jobs[0].result={sectionRunId:f.jobId,counts:f.project.workflow.agentRun.counts}
  const research=acceptance.verifySectionEvidence(f.project,f.audit,{...f.expected,researchOnly:true})
  assert.equal(acceptance.researchDeliverable(f.project,f.jobId,research,choice).outcome,'research-delivery')
  assert.throws(()=>acceptance.verifySectionEvidence(f.project,f.audit,f.expected),'专项研究不能冒充生成整套')
  assert.equal(acceptance.researchDeliverable(f.project,f.jobId,research,{...choice,requiredToolReceipts:['preplanning_calculate']}).outcome,'technical-failure')
  f.project.jobs[0].result.visualId=uuid(91)
  assert.throws(()=>acceptance.researchDeliverable(f.project,f.jobId,research,choice),/下游/)
})

test('过期的来源清单不能在活动来源已替换后再创建或归档项目',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'scenario-stale-ledger-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await mkdir(join(dir,'S01'))
  const scenario={code:'S01',name:'流程验收 S01｜区位｜合成实例',sourceId:uuid(94),materials:[]}
  let created=false
  const api={async json(path,body){
    if(path==='/projects'&&!body)return [{id:uuid(95),name:scenario.name}]
    created=true;throw Error('错误创建了新项目')
  }}
  await assert.rejects(acceptance.scopedRunner({api,dir,runId:'old',scenario,waitMinutes:1})('reset'),/来源|旧项目/)
  assert.equal(created,false)
})

test('从当前目录检查点经过正式提交入口，核验本次研究、回执和两种下载，重开复用请求',async t=>{
  const f=publicationFixture(),dir=await mkdtemp(join(tmpdir(),'scenario-full-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const runId='end-to-end',sc=join(dir,'S09'),sourceId=uuid(60),sourceMaterialId=uuid(61)
  await mkdir(join(sc,'originals'),{recursive:true})
  const original=Buffer.from('营业面积按本次原件记录。'),hash=createHash('sha256').update(original).digest('hex')
  const file={file:sourceMaterialId+'.bin',filename:'委托.txt',relativePath:'委托.txt',bytes:original.length,sha256:hash,sourceMaterialId}
  await writeFile(join(sc,'originals',file.file),original)
  const scenario={code:'S09',name:'流程验收 S09｜投资论证｜合成实例',sourceId,materials:[file]}
  f.project.materials=[{...file,id:uuid(8)}];f.project.name=scenario.name;f.project.revision=1
  const oldJobs={dossier:uuid(81),recommend:uuid(82),check:uuid(83)}
  const stages=Object.entries(oldJobs).map(([key,id])=>({id,kind:key==='dossier'?'dossier':'outline',status:'completed'}))
  f.project.jobs.push(...stages)
  Object.assign(f.project.outline,{lastJob:{id:oldJobs.check,status:'completed'},flowReviewed:true,waivers:[],confirmedBy:'scenario-account'})
  f.project.outline.draft.questions=[]
  f.audit.job.payload.inputFingerprint=workflowFingerprint(f.project.outline)
  const recommendation={...f.project.outline,lastJob:{id:oldJobs.recommend,status:'completed'},version:2,status:'draft'}
  await writeFile(join(sc,'outline-recommend.json'),JSON.stringify({runId,projectId:f.projectId,jobId:oldJobs.recommend,outline:recommendation}))
  const priorRequests=Object.fromEntries(['create',...Object.keys(oldJobs)].map(k=>[k,{body:{requestId:roundRequest(runId,sourceId,k)}}]))
  await writeFile(join(sc,'checkpoint.json'),JSON.stringify({sourceId,projectId:f.projectId,cleanAt:'2026-11-25T01:00:00Z',archivedAt:'2026-11-25T01:02:00Z',
    jobs:oldJobs,requests:{...priorRequests,'outline-confirm':{body:{version:3,inputHash:'confirmed-input',requestId:roundRequest(runId,sourceId,'outline-confirm')}}}}))
  const draft=f.draft,deck=f.deck,complete=structuredClone(f.project)
  f.project.workflow={current:null,agentRun:null,visuals:{current:null}}
  f.project.jobs=[...stages]
  let posted=0
  const urls='/projects/'+f.projectId
  const api={async json(path,body){
    if(path===urls+'/state'&&!body)return structuredClone(posted?complete:f.project)
    if(path===urls+'/dossier'&&!body)return {revision:1,hasUnmergedInputs:false}
    if(path===urls+'/artifacts'&&!body)return f.artifacts
    if(path===urls+'/workflow/presentation'&&body?.sectionAgents&&body?.deepReport&&body?.researchMatrix){
      posted++;f.audit.job.requestId=body.requestId;return {id:f.jobId}
    }
    throw Error('非预期平台请求 '+path)
  },async binary(path){
    if(path===urls+'/materials/'+uuid(8))return original
    if(path===urls+'/artifacts/workflow-visual-'+deck.id+'-html')return Buffer.from('<!doctype html><html><article data-visual-page="'+deck.pages[0].id+'"></article></html>')
    if(path===urls+'/artifacts/workflow-'+draft.id+'-pdf')return readFile(new URL('./fixtures/pdf-permissions/copy-allowed.pdf',import.meta.url))
    throw Error('只能下载本次版本 '+path)
  }}
  const choice=acceptance.scenarioChoice({runId,scenarios:{S09:{...exampleChoice,flow:['09']}}},runId,'S09')
  const opts={api,dir,runId,scenario,choice,waitMinutes:1,audit:{load:async()=>f.audit,provenance:async()=>[]}}
  const result=await acceptance.scopedRunner(opts)('run')
  assert.equal(result.outcome,'delivery',result.error)
  assert.equal(result.expectedBranch,true)
  assert.deepEqual(result.humanReview,{status:'pending'})
  assert.equal(result.outlineDecisionRecord.submittedBy,'scenario-acceptance-runner')
  assert.equal(result.outlineDecisionRecord.declaredAuthority,'scenario-test')
  assert.equal(result.platformProduction.platform,'Pre-design Web')
  assert.deepEqual(result.platformProduction.roleSessions.map(s=>s.role),['research','review'])
  assert.equal(result.sourceJobId,f.jobId);assert.equal(result.pdfPages,1)
  assert.equal(result.research.sections[0].review.decision,'pass')
  assert.equal(result.originalChecks[0].contentHash,hash)
  assert.equal((await acceptance.scopedRunner(opts)('run')).outcome,'delivery')
  assert.equal(posted,1)
  const disallowed=await acceptance.scopedRunner({...opts,choice:{...choice,confirmOutline:false}})('run')
  assert.notEqual(disallowed.outcome,'delivery','撤去目录确认后不能把同一份成果报成当前选择的交付')
  assert.equal(posted,1)
})

test('CLI 帮助在无项目和平台凭据时也提供恢复及选择文件用法',()=>{
  const script=fileURLToPath(new URL('../../../scripts/run-clean-scenario-acceptance.mjs',import.meta.url))
  const output=execFileSync(process.execPath,[script,'--help'],{cwd:tmpdir(),encoding:'utf8'})
  for(const option of ['--choices','--until','--retry-job','--continue-layout','--stage-gap-seconds','sourceBoundary','section-research','status'])
    assert(output.includes(option))
})

test('正式矩阵未分配 C 方法时保留零声明及真实角色依据，自由任务不得以空声明通过',()=>{
  const f=sectionFixture(),title='已有资料、已知条件和暂时不清楚的问题'
  const outline=f.project.outline
  outline.flow=['01'];outline.draft.chapters=[{id:'01',tasks:[title],dependsOn:[]}]
  const plan=compileResearchPlan(outline),task=plan.tasks[0],db=f.audit.sections[0],view=f.project.workflow.agentRun.sections[0]
  Object.assign(f.audit.job.payload,{researchPlan:plan})
  f.audit.job.payload.inputFingerprint=workflowFingerprint(outline)
  Object.assign(db,{taskId:task.id,chapterId:'01',title,allowedSkillIds:[],sectionBinding:task.sectionBinding})
  Object.assign(view,{taskId:task.id,chapterId:'01',title,allowedSkillIds:[],skillIds:[]})
  for(const a of f.audit.attempts)a.taskId=task.id
  Object.assign(f.audit.attempts[0].candidate.finding,{taskId:task.id,skillIds:[]})
  const result=acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  assert.deepEqual(result.sections[0].declaredSkillIds,[])
  assert.equal(result.sections[0].sectionBinding.sectionId,'S01.05')
  assert.equal(result.program.registryHash,plan.registryHash)
  task.sectionBinding={basis:'chapter_default'}
  assert.throws(()=>acceptance.verifySectionEvidence(f.project,f.audit,f.expected))
})

test('续排时仅允许本批作业自己的指令尚待合入总档，新的资料或对话需重新核对',()=>{
  assert.equal(typeof acceptance.dossierReadyForRound,'function')
  const run={jobs:{dossier:uuid(3),presentation:uuid(5)}}
  const pending={sourceId:'job:'+uuid(5),kind:'conversation',jobId:uuid(5)}
  const dossier={revision:1,hasUnmergedInputs:true,pendingSources:[pending]}
  assert.equal(acceptance.dossierReadyForRound(dossier,run),true)
  assert.equal(acceptance.dossierReadyForRound({...dossier,pendingSources:[{...pending,sourceId:'job:'+uuid(9),jobId:uuid(9)}]},run),false)
  assert.equal(acceptance.dossierReadyForRound({...dossier,pendingSources:[pending,{sourceId:'material:'+uuid(8),kind:'material'}]},run),false)
  assert.equal(acceptance.dossierReadyForRound({...dossier,pendingSources:[]},run),false)
})

test('服务器已接单而脚本尚未保存返回值时，凭本项目请求号接回原作业',async()=>{
  assert.equal(typeof acceptance.recoverSubmittedJobs,'function')
  const run={projectId:uuid(1),jobs:{},requests:{recommend:{path:'/projects/'+uuid(1)+'/outline/draft',body:{requestId:'pinned'}}}}
  const job={id:uuid(9),projectId:uuid(1),requestId:'pinned',kind:'outline',planningMode:'recommend'}
  const foreign=structuredClone(run)
  await assert.rejects(acceptance.recoverSubmittedJobs(foreign,async()=>[{...job,projectId:uuid(2)}]),/项目|请求/)
  assert.deepEqual(foreign.jobs,{})
  await assert.rejects(acceptance.recoverSubmittedJobs(foreign,async()=>[{...job,planningMode:'check'}]),/类型|阶段/)
  assert.deepEqual(await acceptance.recoverSubmittedJobs(run,async(id,requests)=>{
    assert.equal(id,uuid(1));assert.deepEqual(requests,['pinned']);return [job]
  }),[{step:'recommend',jobId:uuid(9)}])
  assert.equal(run.jobs.recommend,uuid(9))
  assert.deepEqual(await acceptance.recoverSubmittedJobs(run,()=>{throw Error('不应重复查找')}),[])
})

test('复制同一原件的另一批检查点也不能借用旧项目或旧作业',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'copied-round-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await mkdir(join(dir,'S09'))
  const sourceId=uuid(60),scenario={code:'S09',sourceId,name:'流程验收 S09｜投资｜合成实例'}
  await writeFile(join(dir,'S09','checkpoint.json'),JSON.stringify({sourceId,projectId:uuid(71),archivedAt:'before',cleanAt:'before',jobs:{},
    requests:{create:{body:{requestId:roundRequest('other-batch',sourceId,'create')}}}}))
  await assert.rejects(acceptance.scopedRunner({dir,scenario,runId:'current-batch',api:{}})('reset'),/批次|本轮请求/)
})

test('总档回放沿用原参数并单独记账，重复启动只观察同一代，源作业及候选保持原样',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'scenario-dossier-replay-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const runId='dossier-replay',sourceId=uuid(61),projectId=uuid(62),oldId=uuid(63),newId=uuid(64),sc=join(dir,'S18')
  await mkdir(sc)
  const scenario={code:'S18',name:'流程验收 S18｜用地核查｜合成实例',sourceId,materials:[]}
  const sourceRequest={path:'/projects/'+projectId+'/dossier/sync',body:{requestId:roundRequest(runId,sourceId,'dossier'),baseRevision:5,expectedDossierRevision:0,inputHash:'input-1',sourceIds:['one']}}
  const oldJob={id:oldId,kind:'dossier',status:'failed',error:'原值为空或超长',result:null}
  const sourceSessionId='web-'+projectId+'-outline-'+oldId
  const request={sessionId:sourceSessionId,seq:4,time:1750000000000,provider:'source-provider',model:'source-model',evidence:'request/header'}
  const proof={sourceJobId:oldId,sourceSessionId,transcriptHash:'c'.repeat(64),responseHash:'d'.repeat(64),promptHash:'e'.repeat(64),
    eventCount:10,requests:[request],sourcePolicyRevision:156}
  const state={id:projectId,name:scenario.name,revision:5,jobs:[oldJob],outline:{status:'empty',version:0},materials:[],workflow:{}}
  const checkpoint={runId,code:'S18',sourceId,projectId,cleanAt:'2026-11-25',archivedAt:'2026-11-25',
    requests:{create:{body:{requestId:roundRequest(runId,sourceId,'create')}},dossier:sourceRequest},jobs:{dossier:oldId}}
  await writeFile(join(sc,'checkpoint.json'),JSON.stringify(checkpoint))
  let queued
  const hash='b'.repeat(64)
  const api={async json(path,body){
    if(path==='/projects/'+projectId+'/state'&&!body)return structuredClone(state)
    if(path==='/projects/'+projectId+'/dossier'&&!body)return {revision:queued?1:0,inputHash:'input-1',hasUnmergedInputs:!queued,
      versions:queued?[{revision:1,job_id:newId,snapshot_hash:hash}]:[],snapshot:queued?{revision:1,jobId:newId,snapshotHash:hash}:null}
    if(path===sourceRequest.path&&body?.resumeDossierJobId===oldId&&!queued){
      queued=body;state.jobs.push({id:newId,kind:'dossier',status:'completed',result:{dossierReplay:proof}});return {id:newId}
    }
    throw Error('不应发起新模型请求 '+path)
  }}
  const audit={provenance:async()=>[{...oldJob,projectId,policyRevision:156,parentRequests:[request]},
    {id:newId,projectId,kind:'dossier',status:'completed',dossierSourceJobId:oldId,dossierReplay:proof,policyRevision:156,parentRequests:null,reservations:0}],findSubmitted:async()=>[]}
  const opts={api,audit,dir,runId,scenario,waitMinutes:1,resumeDossier:oldId,until:'dossier',stageGapSeconds:65}
  const invoke=()=>acceptance.scopedRunner(opts)('run')
  assert.equal((await invoke())?.error,undefined)
  assert.deepEqual(queued,{...sourceRequest.body,requestId:roundRequest(runId,sourceId,'dossier-retry-1'),resumeDossierJobId:oldId})
  assert.equal((await invoke())?.error,undefined)
  const persisted=JSON.parse(await readFile(join(sc,'checkpoint.json'),'utf8'))
  assert.equal(persisted.jobs.dossier,newId)
  assert.equal(persisted.jobAttempts.dossier.length,1)
  assert.deepEqual(persisted.jobAttempts.dossier[0].request,sourceRequest)
  assert.deepEqual(state.jobs[0],oldJob)
  const receipt=JSON.parse(await readFile(join(sc,'dossier.json'),'utf8'))
  assert.equal(receipt.replay.sourceJobId,oldId)
  assert.equal(receipt.replay.jobId,newId)
  assert.equal(receipt.replay.reservations,0)
  assert.equal(receipt.replay.snapshotHash,hash)
  assert.equal(receipt.replay.proof.transcriptHash,proof.transcriptHash)
  assert.equal(receipt.replay.proof.requests[0].sessionId,sourceSessionId)
  for(const mutate of [p=>p.sourceJobId=uuid(1),p=>p.sourceSessionId='wrong-session',p=>p.requests=[],
    p=>p.sourcePolicyRevision=1,p=>p.transcriptHash='wrong-hash',p=>p.responseHash=null,p=>p.requests[0].model='other-model']){
    const corrupted=structuredClone(proof);mutate(corrupted)
    const badAudit={...audit,provenance:async()=>{
      const [source,replay]=await audit.provenance();return [source,{...replay,dossierReplay:corrupted}]
    }}
    const observed=await acceptance.scopedRunner({...opts,audit:badAudit})('run')
    assert.equal(observed.outcome,'technical-failure','回放证明缺失或跨项目时不能报告成功')
  }
})

test('总档回放拒绝其他项目、活跃作业、已发布来源和下游已开始的检查点',()=>{
  assert.equal(typeof acceptance.prepareDossierReplay,'function')
  const projectId=uuid(1),jobId=uuid(3)
  const run={projectId,jobs:{dossier:jobId},requests:{dossier:{path:'/projects/'+projectId+'/dossier/sync',body:{requestId:'old'}}}}
  const current={id:projectId,jobs:[{id:jobId,kind:'dossier',status:'failed'}]}
  for(const mutate of [
    (r,c)=>{c.id=uuid(9)},(r,c)=>{c.jobs[0].status='running'},(r,c)=>{c.jobs[0].status='completed'},
    (r,c)=>{c.jobs[0].kind='workflow'},(r,c)=>{r.jobs.check=uuid(7)},(r,c)=>{r.jobs.dossier=uuid(8)}
  ]){
    const r=structuredClone(run),c=structuredClone(current);mutate(r,c)
    assert.throws(()=>acceptance.prepareDossierReplay(r,c,jobId))
    assert.equal(r.jobAttempts,undefined)
  }
  const frozen={...run,requests:{dossier:{...run.requests.dossier,body:{requestId:'old',baseRevision:5,expectedDossierRevision:1,inputHash:'frozen'}}}}
  for(const dossier of [{revision:2,inputHash:'frozen',versions:[]},{revision:1,inputHash:'changed',versions:[]},{revision:1,inputHash:'frozen',versions:[{job_id:jobId}]}]){
    const copy=structuredClone(frozen)
    assert.throws(()=>acceptance.prepareDossierReplay(copy,{...current,revision:5},jobId,dossier),/输入|版本|发布/)
    assert.equal(copy.jobs.dossier,jobId)
    assert.equal(copy.jobAttempts,undefined)
  }
})

test('新批次误用总档回放时连重置阶段也不会创建或替换项目',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'unknown-replay-source-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await mkdir(join(dir,'S18'))
  const scenario={code:'S18',name:'流程验收 S18｜核查｜合成实例',sourceId:uuid(6),materials:[]}
  let visited=false
  const api={async json(){visited=true;throw Error('回放不应运行重置')}}
  await assert.rejects(acceptance.scopedRunner({dir,api,runId:'new',scenario,waitMinutes:1,resumeDossier:uuid(5)})('reset'),/已有|检查点/)
  assert.equal(visited,false)
})

test('实际总档工具回执的行号和 PDF 物理页须在重算原文中吻合，哈希保留定位',()=>{
  const sourceId=uuid(8),callId='trace-real',quote='经营收入为42万元。',path='原始资料/经营.txt',text='目录\n'+quote+'\n成本另见附件'
  const hash=createHash('sha256').update(text).digest('hex'),input={id:'revenue',label:'收入',sourceId,literal:'42',unit:'万元',basis:'source',quote}
  const sheet={title:'收入复算',inputs:[input],steps:[{id:'total',label:'收入合计',unit:'万元',operation:'sum',operands:['revenue']}]}
  const exercise=(read,source,wrong)=>{
    const materials=[{sourceId,path,sha256:source.contentHash}],evidence=[]
    registerCalculationRead({status:'ok',path,contentHash:source.contentHash,...read},materials,evidence)
    const original=calculateWorksheet(sheet,evidence)
    assert.ok(original.inputs[0].locator)
    const attempt=(record)=>({role:'research',status:'saved',execution:{calculations:[{...record,callId}]},candidate:{calculations:[{...record,callId}]}})
    const checked=acceptance.verifyCalculations(attempt(original),[source])[0]
    assert.equal(checked.hash,original.hash)
    assert.equal(checked.inputs[0].locator,original.inputs[0].locator)
    const mislocated=calculateWorksheet(sheet,evidence.map(e=>({...e,locator:wrong})))
    assert.throws(()=>acceptance.verifyCalculations(attempt(mislocated),[source]),/定位|物理页|原文|行号/)
  }
  exercise({startLine:2,endLine:2,text:quote},{sourceId,contentHash:hash,text,filename:'经营.txt'},'行 1–1')
  const pdfText='项目封面\f'+quote+'\f',pdfHash=createHash('sha256').update('PDF 指纹').digest('hex')
  exercise({pages:[{page:2,text:quote}]},{sourceId,contentHash:pdfHash,text:pdfText,filename:'经营.pdf'},'物理页 1')
})

function failedOutline(step){
  const projectId=uuid(72),oldId=uuid(73),dossierId=uuid(74),sourceId=uuid(75),runId='outline-replay'
  const scenario={code:'S14',name:'流程验收 S14｜游线｜合成实例',sourceId,materials:[]},isCheck=step==='check'
  const body={requestId:roundRequest(runId,sourceId,step),baseRevision:0,outlineVersion:isCheck?1:0,planningMode:step,text:'本轮原指令',
    ...(isCheck?{flow:['08','02'],planningRevision:2}:{})}
  const req={path:'/projects/'+projectId+'/outline/draft',body}
  const cp={runId,code:'S14',sourceId,projectId,cleanAt:'2026-11-25',archivedAt:'2026-11-25',
    requests:{create:{body:{requestId:roundRequest(runId,sourceId,'create')}},dossier:{body:{requestId:roundRequest(runId,sourceId,'dossier')}},[step]:req},
    jobs:{dossier:dossierId,[step]:oldId},...(isCheck?{outlineSelection:{flow:['08','02']}}:{})}
  const inputHash='1'.repeat(64),dossierHash='2'.repeat(64),current={id:projectId,name:scenario.name,revision:0,materials:[],workflow:{},
    outline:{status:isCheck?'stale':'empty',version:body.outlineVersion,currentInputHash:inputHash,lastJob:{id:oldId,status:'failed'},planning:{revision:2}},
    jobs:[{id:dossierId,kind:'dossier',status:'completed'},{id:oldId,kind:'outline',status:'failed'}]}
  const dossier={revision:1,snapshot:{snapshotHash:dossierHash},hasUnmergedInputs:false}
  const source={id:oldId,projectId,kind:'outline',status:'failed',requestId:body.requestId,planningMode:step,policyRevision:156,
    outlineInputHash:inputHash,outlineBaseVersion:body.outlineVersion,submittedFlow:body.flow??null,planningRevision:body.planningRevision??null,
    reservations:1,baseRevision:body.baseRevision,outlineInstruction:body.text,
    planningDossier:{revision:1,hash:dossierHash},assessmentSkillHash:'3'.repeat(64),
    parentRequests:[{sessionId:'web-'+projectId+'-outline-'+oldId,provider:'provider',model:'actual-model',evidence:'request/header'}]}
  return {runId,scenario,cp,current,dossier,source,oldId,body,step}
}
test('目录回放按本项目、原阶段、原件、原总档和已报送顺序绑定，拒绝下游已提交',()=>{
  assert.equal(typeof acceptance.prepareOutlineReplay,'function')
  for(const step of ['recommend','check']){
    let f=failedOutline(step)
    assert.equal(acceptance.prepareOutlineReplay(f.cp,f.current,f.dossier,step,f.oldId,f.source),true)
    assert.deepEqual(f.cp.jobAttempts[step][0].request.body,f.body)
    assert.equal(f.cp.jobAttempts[step][0].recovery,'outline-replay')
    assert.equal(acceptance.prepareOutlineReplay(f.cp,f.current,f.dossier,step,f.oldId,f.source),false)
    for(const corrupt of [g=>g.source.projectId=uuid(999),g=>g.source.planningMode='adjust',g=>g.current.outline.currentInputHash='other',
      g=>g.dossier.snapshot.snapshotHash='other',g=>g.cp.jobs.presentation=uuid(955),g=>g.source.requestId='foreign',
      ...(step==='check'?[g=>g.source.submittedFlow=['02','08'],g=>g.current.outline.planning.revision=99]:[])]){
      f=failedOutline(step);corrupt(f)
      assert.throws(()=>acceptance.prepareOutlineReplay(f.cp,f.current,f.dossier,step,f.oldId,f.source))
      assert.equal(f.cp.jobs[step],f.oldId)
    }
  }
})
test('目录推荐的回放请求沿用原文字，工作台新目录版本绑定原模型并保存零额外调用',async t=>{
  const f=failedOutline('recommend'),dir=await mkdtemp(join(tmpdir(),'scenario-recommend-replay-')),sc=join(dir,'S14')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await mkdir(sc)
  await writeFile(join(sc,'checkpoint.json'),JSON.stringify(f.cp))
  const id=uuid(76),newReq=roundRequest(f.runId,f.scenario.sourceId,'recommend-retry-1')
  const replay={...f.source,id,requestId:newReq,status:'completed',outlineSourceJobId:f.oldId,replayedFromJobId:f.oldId,
    publishedOutlineVersion:1,replayEventCount:49,parentRequests:[],reservations:0,policyRevision:null}
  let submissions=0
  const path='/projects/'+f.cp.projectId
  const api={async json(url,body){
    if(url===path+'/state'&&!body)return structuredClone(f.current)
    if(url===path+'/dossier'&&!body)return f.dossier
    if(url===path+'/outline/draft'&&body?.resumeOutlineJobId===f.oldId){
      assert.deepEqual(body,{...f.body,requestId:newReq,resumeOutlineJobId:f.oldId})
      ++submissions
      f.current.jobs.push({id,kind:'outline',status:'completed',result:{replayedFromJobId:f.oldId,outlineVersion:1,eventCount:49}})
      f.current.outline={...f.current.outline,version:1,status:'draft',lastJob:{id,status:'completed'},flow:['08'],
        draft:{chapters:[{id:'08',tasks:['游线核查']}],questions:[]},planning:{revision:0,dossier:f.source.planningDossier}}
      return {id}
    }
    throw Error('不应新增模型作业 '+url)
  }}
  const audit={provenance:async(_p,requests)=>[f.source,replay].filter(j=>requests.some(r=>r.jobId===j.id)),findSubmitted:async()=>[]}
  const options={dir,api,audit,runId:f.runId,scenario:f.scenario,waitMinutes:1,until:'recommend',resumeOutline:f.oldId}
  assert.equal((await acceptance.scopedRunner(options)('run'))?.error,undefined)
  assert.equal((await acceptance.scopedRunner(options)('run'))?.error,undefined)
  assert.equal(submissions,1)
  const receipt=JSON.parse(await readFile(join(sc,'outline-recommend.json'),'utf8'))
  assert.equal(receipt.jobId,id);assert.equal(receipt.replay.sourceJobId,f.oldId)
  assert.equal(receipt.replay.reservations,0)
  assert.equal(receipt.replay.sourceRequests[0].model,'actual-model')
  assert.equal(receipt.replay.dossier.hash,f.source.planningDossier.hash)
})

test('全局锁只覆盖资料与清单，另一场景可在本场景等待模型时执行，同号跨批仍互斥',async t=>{
  assert.equal(typeof acceptance.withScenarioLock,'function')
  const dir=await mkdtemp(join(tmpdir(),'independent-scenario-lock-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  let release,started
  const locked=new Promise(resolve=>started=resolve),waiting=new Promise(resolve=>release=resolve)
  const a=acceptance.withScenarioLock(dir,'S09','round-a',async()=>{
    await acceptance.withLedgerLock(dir,'round-a',1,async()=>{})
    started();await waiting
  })
  await locked
  try{
    await assert.rejects(acceptance.withScenarioLock(dir,'S09','round-b',()=>assert.fail()),/S09/)
    const b=await acceptance.withScenarioLock(dir,'S18','round-a',()=>acceptance.withLedgerLock(dir,'round-a',1,async()=>42))
    assert.equal(b,42)
  }finally{release();await a}
  assert.equal(await acceptance.withScenarioLock(dir,'S09','round-b',async()=>17),17)
})

test('兼容仍在工作的旧全局锁，未识别的锁保留原文件', async t=>{
  assert.equal(typeof acceptance.withLedgerLock,'function')
  const dir=await mkdtemp(join(tmpdir(),'old-acceptance-lock-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'active-scenario-run.lock'),owner=process.pid+'\n'
  await writeFile(file,owner)
  let entered=false
  const acquired=acceptance.withLedgerLock(dir,'new-round',1,async()=>{entered=true;return 'ready'})
  await new Promise(resolve=>setTimeout(resolve,40))
  assert(!entered)
  assert.equal(await readFile(file,'utf8'),owner)
  await rm(file)
  assert.equal(await acquired,'ready')
  await writeFile(file,'unidentified')
  await assert.rejects(acceptance.withLedgerLock(dir,'new-round',1,async()=>{}),/不明|识别/)
  assert.equal(await readFile(file,'utf8'),'unidentified')
})

test('不同批次在短锁内逐项更新活动清单，旧快照不会覆盖其他场景的已替换记录',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'shared-active-scenarios-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'ledger.json')
  const scenarios=Array.from({length:18},(_,i)=>{const code='S'+String(i+1).padStart(2,'0');return {code,name:'流程验收 '+code+'｜场景｜合成实例',sourceId:uuid(100+i)}})
  const manifest={runId:'round-1',scenarios}
  const active=scenarios.map(s=>({name:s.name,id:s.sourceId}))
  const api={json:async()=>active}
  for(const [index,newId,runId] of [[8,uuid(200),'round-1'],[17,uuid(201),'round-2']]){
    const s=scenarios[index],cp={projectId:newId,archivedAt:'after'}
    active[index]={name:s.name,id:newId}
    await acceptance.withLedgerLock(dir,runId,1,()=>acceptance.updateActiveScenario(path,{...manifest,runId},s,cp,api))
  }
  const result=JSON.parse(await readFile(path,'utf8'))
  assert.equal(result.rows[8].projectId,uuid(200));assert.equal(result.rows[17].projectId,uuid(201))
  assert.equal(result.rows.length,18)
  await assert.rejects(acceptance.updateActiveScenario(path,manifest,scenarios[8],{projectId:uuid(205),archivedAt:'stale'},api),/其他批次/)
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')),result)
})

test('失败的零费目录回放可以再验证，同一显式作业只续一代且 API 仅收到最初付费作业',async t=>{
  const f=failedOutline('recommend'),dir=await mkdtemp(join(tmpdir(),'repeat-outline-')),sc=join(dir,'S14')
  t.after(()=>rm(dir,{recursive:true,force:true}));await mkdir(sc)
  acceptance.prepareOutlineReplay(f.cp,f.current,f.dossier,'recommend',f.oldId,f.source)
  const firstId=uuid(77),nextId=uuid(78),path='/projects/'+f.cp.projectId
  const firstRequest=roundRequest(f.runId,f.scenario.sourceId,'recommend-retry-1')
  const secondRequest=roundRequest(f.runId,f.scenario.sourceId,'recommend-retry-2')
  f.cp.requests.recommend={path:path+'/outline/draft',body:{...f.body,requestId:firstRequest,resumeOutlineJobId:f.oldId}}
  f.cp.jobs.recommend=firstId
  f.current.jobs.push({id:firstId,kind:'outline',status:'failed',error:'首次回放仍未通过'})
  f.current.outline.lastJob={id:firstId,status:'failed'}
  await writeFile(join(sc,'checkpoint.json'),JSON.stringify(f.cp))
  const first={...f.source,id:firstId,requestId:firstRequest,outlineSourceJobId:f.oldId,parentRequests:null,reservations:0,policyRevision:null}
  const next={...first,id:nextId,requestId:secondRequest,status:'completed',replayedFromJobId:f.oldId,publishedOutlineVersion:1,replayEventCount:49}
  const audit={provenance:async(_project,requests)=>[f.source,first,next].filter(j=>requests.some(r=>r.jobId===j.id&&r.requestId===j.requestId)),findSubmitted:async()=>[]}
  let posts=0
  const api={async json(url,body){
    if(url===path+'/state'&&!body)return structuredClone(f.current)
    if(url===path+'/dossier'&&!body)return f.dossier
    if(url===path+'/outline/draft'&&body){
      assert.deepEqual(body,{...f.body,requestId:secondRequest,resumeOutlineJobId:f.oldId})
      posts++;f.current.jobs.push({id:nextId,kind:'outline',status:'completed',result:{replayedFromJobId:f.oldId,outlineVersion:1,eventCount:49}})
      f.current.outline={...f.current.outline,lastJob:{id:nextId,status:'completed'},status:'draft',version:1,flow:['08'],
        planning:{revision:0,dossier:f.source.planningDossier},draft:{chapters:[{id:'08',tasks:['核查']}],questions:[]}}
      return {id:nextId}
    }
    throw Error('不应调用 '+url)
  }}
  const opts={dir,api,audit,runId:f.runId,scenario:f.scenario,waitMinutes:1,until:'recommend',resumeOutline:firstId}
  for(const corrupt of [
    rows=>rows[0].projectId=uuid(699),rows=>rows[1].status='running',rows=>rows[1].status='completed',
    rows=>rows[1].outlineSourceJobId=uuid(699),rows=>rows[1].planningDossier={revision:5,hash:'other'},
    rows=>rows[1].reservations=1,rows=>rows[0].reservations=0,rows=>rows[1].outlineInstruction='另一个要求',
  ]){
    const r=structuredClone(f.cp),records=structuredClone([f.source,first]);corrupt(records)
    assert.throws(()=>acceptance.prepareOutlineReplay(r,f.current,f.dossier,'recommend',firstId,records))
    assert.equal(r.jobs.recommend,firstId)
    assert.equal(r.jobAttempts.recommend.length,1)
  }
  assert.equal((await acceptance.scopedRunner(opts)('run'))?.error,undefined)
  assert.equal((await acceptance.scopedRunner(opts)('run'))?.error,undefined)
  assert.equal(posts,1)
  const receipt=JSON.parse(await readFile(join(sc,'outline-recommend.json'),'utf8'))
  assert.equal(receipt.replay.sourceJobId,f.oldId)
  assert.equal(receipt.replay.requestedJobId,firstId)
  assert.deepEqual(receipt.replay.failedReplayJobIds,[firstId])
  const saved=JSON.parse(await readFile(join(sc,'checkpoint.json'),'utf8'))
  assert.deepEqual(saved.jobAttempts.recommend.map(a=>a.jobId),[f.oldId,firstId])
  assert.deepEqual(receipt.replay.jobProvenance.map(j=>j.id).sort(),[f.oldId,firstId,nextId].sort())
  await assert.rejects(acceptance.scopedRunner({...opts,resumeOutline:f.oldId})('run'),/检查点/)
})

function repairSourceFixture(step='presentation'){
  const f=sectionFixture(),{project,audit,jobId,projectId}=f,job=audit.job
  project.revision=0
  project.jobs[0].status=job.status='failed'
  audit.run.status=project.workflow.agentRun.status='blocked'
  audit.run.planHash='1'.repeat(64)
  Object.assign(job,{reservations:1})
  Object.assign(job.payload,{baseRevision:0,...(step==='research'?{sectionResearchOnly:true,generatePresentation:false}:{text:'只做委托限定的判断'})})
  const candidate=audit.attempts[0]
  Object.assign(candidate,{status:'failed',candidate:null,failure:{code:'SECTION_INVALID',message:'字段不符',uncertain:false}})
  Object.assign(candidate.execution,{eventCount:4,sessionId:'section-research-'+candidate.id})
  for(const r of [...candidate.execution.parent.requests,...candidate.execution.calls])r.sessionId=candidate.execution.sessionId
  audit.attempts=[candidate]
  Object.assign(audit.sections[0],{status:'blocked',blockReason:'research_failed',candidateId:null,reviewId:null,researchCount:1,reviewCount:0})
  Object.assign(project.workflow.agentRun,{counts:{total:1,approved:0,blocked:1,active:0}})
  audit.frozenInputHash=audit.run.inputHash
  const dossier={revision:1,snapshot:{snapshotHash:'d'.repeat(64)},hasUnmergedInputs:false}
  audit.dossier={taskId:uuid(84),projectId,jobId,snapshotHash:dossier.snapshot.snapshotHash,dossierRevision:1,records:[],packetHash:'3'.repeat(64)}
  const originalBody=step==='research'?{outlineVersion:3}:{outlineVersion:3,sectionAgents:true,deepReport:true,researchMatrix:true,text:job.payload.text}
  const cp={projectId,jobs:{[step]:jobId},requests:{[step]:{path:'/projects/'+projectId+'/workflow/'+(step==='research'?'section-research':'presentation'),
    body:{requestId:job.requestId,baseRevision:0,...originalBody}}}}
  return {...f,cp,dossier,step}
}
test('逐节显式返修锁定本批实付原作业、原目录、原总档及新一代幂等请求',()=>{
  assert.equal(typeof acceptance.prepareSectionRepair,'function')
  for(const step of ['research','presentation']){
    let f=repairSourceFixture(step),original=structuredClone(f.cp.requests[step])
    assert.equal(acceptance.prepareSectionRepair(f.cp,f.project,f.dossier,step,f.jobId,f.audit),true)
    assert.deepEqual(f.cp.jobAttempts[step][0].request,original)
    assert.equal(f.cp.jobAttempts[step][0].recovery,'section-repair')
    const expected={...original.body,recoverSectionRunJobId:f.jobId}
    delete expected.requestId
    assert.deepEqual(acceptance.sectionRepairBody(f.cp,step),expected)
    assert.equal(acceptance.prepareSectionRepair(f.cp,f.project,f.dossier,step,f.jobId,f.audit),false)
    for(const corrupt of [f=>f.audit.job.requestId='other',f=>f.audit.job.projectId=uuid(123),f=>f.audit.job.status='completed',
      f=>f.project.jobs[0].status='running',f=>f.audit.attempts[0].failure.uncertain=true,f=>f.audit.attempts[0].failure.code='MODEL_RATE_LIMIT',
      f=>f.audit.run.inputHash='changed',f=>f.dossier.snapshot.snapshotHash='stale',f=>f.project.workflow.layoutCheckpoint={sourceJobId:f.jobId},
      f=>f.audit.sections[0].blockReason='review',f=>f.audit.sections[0].researchCount=3]){
      f=repairSourceFixture(step);corrupt(f)
      assert.throws(()=>acceptance.prepareSectionRepair(f.cp,f.project,f.dossier,step,f.jobId,f.audit))
      assert.equal(f.cp.jobs[step],f.jobId)
    }
  }
})

function recoveredAudit(paid){
  const f=sectionFixture(),{audit,project,projectId,jobId,taskId}=f,sourceJobId=uuid(80),sourceAttemptId=uuid(81)
  const source=structuredClone(audit.attempts[0]),primary=audit.attempts[0]
  Object.assign(source,{id:sourceAttemptId,jobId:sourceJobId,status:'failed',candidate:null,
    failure:{code:'SECTION_INVALID',uncertain:false,promptHash:'1'.repeat(64),responseHash:'2'.repeat(64)}})
  const sessionId='section-research-'+sourceAttemptId
  Object.assign(source.execution,{attemptId:sourceAttemptId,sessionId,eventCount:4})
  for(const r of [...source.execution.parent.requests,...source.execution.calls])r.sessionId=sessionId
  const proof={projectId,attemptId:sourceAttemptId,role:'research',sessionId,policyRevision:8,transcriptHash:'3'.repeat(64),eventCount:4,
    promptHash:source.failure.promptHash,responseHash:source.failure.responseHash}
  const trace={sourceJobId,sourceAttemptId,proof}
  if(paid)primary.execution.fieldRepair={...trace,patchResponseHash:'4'.repeat(64),patch:{taskId,responseHash:proof.responseHash,keepConclusions:[0],reason:'移除超出任务的重复判断。'}}
  else primary.execution={scope:'section-replay',role:'research',...trace}
  audit.attempts.unshift(source);audit.run.sourceJobId=sourceJobId
  audit.job.reservations=1
  project.workflow.agentRun.sections[0].attempts=paid?3:2
  return {...f,sourceJobId,sourceAttemptId,source,primary,proof,trace:paid?primary.execution.fieldRepair:primary.execution,
    verify:()=>acceptance.verifySectionEvidence(project,audit,{...f.expected,priorJobIds:[sourceJobId]})}
}
test('零调用逐节回放、付费字段返修、后续独立审核以及原作业请求分别记账',()=>{
  for(const paid of [false,true]){
    let f=recoveredAudit(paid)
    const result=f.verify(),record=result.attempts.find(r=>r.attemptId===f.primary.id)
    assert.equal(record.kind,paid?'field-repair':'section-replay')
    assert.equal(record.sourceAttemptId,f.sourceAttemptId)
    assert.deepEqual(record.proof,f.proof)
    assert.equal(result.billing.currentSectionRequests,paid?2:1)
    assert.equal(result.billing.priorSectionRequests,1)
    assert.equal(result.billing.jobReservations,1)
    assert.equal(result.sections[0].review.decision,'pass')
    for(const corrupt of [f=>f.proof.projectId=uuid(99),f=>f.proof.sessionId='another',f=>f.proof.responseHash='0'.repeat(64),
      f=>f.trace.sourceAttemptId=uuid(82),f=>f.source.failure.uncertain=true,f=>f.proof.policyRevision=99]){
      f=recoveredAudit(paid)
      corrupt(f)
      assert.throws(f.verify)
    }
  }
  const f=recoveredAudit(false);f.primary.execution.parent={requests:[{}]};assert.throws(f.verify)
  const p=recoveredAudit(true);p.primary.execution.fieldRepair.patch.taskId='outline-02-1';assert.throws(p.verify)
  for(const bad of [{keepConclusions:'0'},{keepConclusions:[0,0]},{keepConclusions:[1,0]},{assumptionTargets:[['bad']]},{newAnswer:'改写了原答'}]){
    const q=recoveredAudit(true);Object.assign(q.primary.execution.fieldRepair.patch,bad);assert.throws(q.verify)
  }
})

test('用户登记陈述以任务冻结总档的项目、记录、分类、原句和行号核验，不能冒充上传或政策依据',()=>{
  const f=sectionFixture(),sourceId='metadata:'+f.projectId,recordId=uuid(85),quote='项目要求保留原有入口。'
  const ev={kind:'project_record',sourceKind:'metadata',sourceId,recordId,informationClass:'user_requirement',quote,startLine:3,endLine:3,
    contentHash:'b'.repeat(64),dossierHash:'e'.repeat(64),locator:'登记原文第 3—3 行'}
  f.audit.attempts[0].candidate.evidence=[ev]
  const record={recordId,status:'active',informationClass:'user_requirement',evidence:{sourceKind:'metadata',sourceId,sourceHash:ev.contentHash,quote,startLine:3,endLine:3}}
  f.audit.dossier={projectId:f.projectId,jobId:f.jobId,taskId:uuid(88),snapshotHash:ev.dossierHash,records:[record]}
  const verify=()=>acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  assert.equal(verify().sections[0].sources[0].informationClass,'user_requirement')
  for(const changes of [{materialId:uuid(8)},{recordId:uuid(99)},{informationClass:'user_statement'},{sourceId:'metadata:'+uuid(1+81)},
    {dossierHash:'0'.repeat(64)},{contentHash:'9'.repeat(64)},{quote:'其他文字'},{startLine:2},{sourceKind:'material'},
    {kind:'official_public',url:'https://example.org/official'}]){
    f.audit.attempts[0].candidate.evidence=[{...ev,...changes}]
    assert.throws(verify)
  }
  f.audit.attempts[0].candidate.evidence=[ev]
  f.audit.dossier.records[0].status='superseded'
  assert.throws(verify)
})

test('新旧逐节合同可在相同业务输入上桥接，已审研究及审核指针原样承接',()=>{
  const f=repairSourceFixture(),prior=f.audit,child=structuredClone(prior),nextId=uuid(95),newContract='5'.repeat(64)
  prior.researchPlanHash=child.researchPlanHash='1'.repeat(64)
  prior.sections.push({taskId:'outline-09-2',status:'approved',candidateId:uuid(96),reviewId:uuid(97)})
  child.sections.push({...prior.sections[1]})
  child.attempts=[]
  child.job.id=child.run.jobId=child.dossier.jobId=nextId
  Object.assign(child.job.payload,{sectionContractHash:newContract,recoverSectionRunJobId:f.jobId,sectionRecovery:{jobId:f.jobId,contractHash:prior.job.payload.sectionContractHash}})
  child.run.sourceJobId=f.jobId
  child.sourceContractInputHash=prior.run.inputHash
  child.run.inputHash=child.frozenInputHash='9'.repeat(64)
  Object.assign(child.dossier,{recoveryOfJobId:f.jobId,sourceJobId:f.jobId,taskId:uuid(98),sourceTaskId:prior.dossier.taskId})
  const accepted=acceptance.verifySectionRepairPair(child,prior)
  assert.equal(accepted.sourceJobId,f.jobId)
  assert.deepEqual(accepted.reusedApprovedSections,[{taskId:'outline-09-2',researchAttemptId:uuid(96),reviewAttemptId:uuid(97)}])
  for(const corrupt of [v=>v.job.reservations=0,v=>v.dossier.packetHash='other',v=>v.sourceContractInputHash='wrong',
    v=>v.job.payload.sectionRecovery.contractHash=newContract,v=>v.sections[1].reviewId=uuid(99),v=>v.run.policyRevision=99,
    v=>v.attempts.push({jobId:nextId,taskId:'outline-09-2'}),v=>v.job.payload.text='修改委托']){
    const other=structuredClone(child);corrupt(other);assert.throws(()=>acceptance.verifySectionRepairPair(other,prior))
  }
})

test('双收执重校保留已付费的原研究和字段返修，当前只新增审核，拒绝串用其他补丁',()=>{
  assert.equal(typeof acceptance.verifySectionEvidence,'function')
  const f=recoveredAudit(false),patchId=uuid(89),patchOrigin=structuredClone(f.source),sessionId='section-research-'+patchId
  patchOrigin.id=patchId
  Object.assign(patchOrigin.execution,{attemptId:patchId,sessionId,eventCount:5})
  for(const req of [...patchOrigin.execution.parent.requests,...patchOrigin.execution.calls])req.sessionId=sessionId
  const paidProof={...f.proof,attemptId:patchId,sessionId,responseHash:'5'.repeat(64),promptHash:'6'.repeat(64),transcriptHash:'7'.repeat(64),eventCount:5}
  patchOrigin.failure={code:'SECTION_INVALID',uncertain:false}
  const patch={taskId:f.taskId,responseHash:f.proof.responseHash,keepConclusions:[0],reason:'仅保留可由原件复核的判断。'}
  f.primary.execution.replayedRepair={sourceJobId:f.sourceJobId,sourceAttemptId:patchId,proof:paidProof,patch}
  f.audit.attempts.splice(1,0,patchOrigin)
  f.project.workflow.agentRun.sections[0].attempts=3
  const result=f.verify(),attempt=result.attempts.find(a=>a.kind==='section-replay')
  assert.equal(attempt.replayedRepair.sourceAttemptId,patchId)
  assert.equal(attempt.replayedRepair.proof.sessionId,sessionId)
  assert.equal(result.billing.currentSectionRequests,1)
  assert.equal(result.billing.priorSectionRequests,2)
  assert.equal(result.billing.currentTranscriptReplays,1)
  assert.equal(result.billing.priorPaidFieldRepairs,1)
  assert.equal(result.attempts.find(a=>a.attemptId===patchId).confirmedByReplayAttemptId,f.primary.id)
  patch.taskId='other-task';assert.throws(f.verify);patch.taskId=f.taskId
  paidProof.eventCount=100;assert.throws(f.verify);paidProof.eventCount=5
  f.primary.execution.replayedRepair.sourceAttemptId=f.sourceAttemptId;assert.throws(f.verify)
})

test('原研究位于前代时，仅按数据库指针与当前已付费失败字段会话放行双回放',()=>{
  const make=()=>{
    const f=repairSourceFixture('research'),root=structuredClone(f.audit.attempts[0]),pastId=uuid(73),paid=f.audit.attempts[0]
    root.id=uuid(74);root.jobId=pastId
    Object.assign(root.execution,{attemptId:root.id,sessionId:'section-research-'+root.id})
    for(const r of [...root.execution.parent.requests,...root.execution.calls])r.sessionId=root.execution.sessionId
    f.audit.sections[0].repairAttemptId=root.id
    Object.assign(f.audit.sections[0],{blockReason:'field_repair_failed',researchCount:2})
    f.audit.run.sourceJobId=pastId
    f.cp.jobAttempts={research:[{jobId:pastId,request:{body:{requestId:'prior-request'}}}]}
    const old={job:{id:pastId,projectId:f.projectId,requestId:'prior-request'},run:{sourceJobId:null},attempts:[root]}
    return {...f,old,root,paid}
  }
  let f=make()
  assert(acceptance.prepareSectionRepair(f.cp,f.project,f.dossier,'research',f.jobId,f.audit,[f.old]))
  const [elig]=f.cp.jobAttempts.research.at(-1).eligible
  assert.equal(elig.mode,'replay-existing-repair')
  assert.equal(elig.sourceAttemptId,f.root.id)
  assert.equal(elig.paidRepairAttemptId,f.paid.id)
  for(const corrupt of [f=>f.paid.execution.outcome='uncertain',f=>f.root.revision=2,f=>f.old.job.projectId=uuid(99),
    f=>f.audit.sections[0].repairAttemptId=uuid(1),f=>f.paid.failure.uncertain=true]){
    f=make();corrupt(f);assert.throws(()=>acceptance.prepareSectionRepair(f.cp,f.project,f.dossier,'research',f.jobId,f.audit,[f.old]))
    assert.equal(f.cp.jobs.research,f.jobId)
  }
})

test('通过的上传文本引文须在复验原件的相同行号，用户登记记录另从冻结资料包核验',()=>{
  const f=sectionFixture(),sourceId=uuid(8),text='标题\n营业面积依原件核对。',hash=createHash('sha256').update(text).digest('hex')
  f.project.materials[0].sha256=hash
  const evidence=f.audit.attempts[0].candidate.evidence[0]
  Object.assign(evidence,{startLine:2,endLine:2})
  const verify=()=>acceptance.verifySectionEvidence(f.project,f.audit,{...f.expected,originals:[{sourceId,filename:'经营.txt',contentHash:hash,text}]})
  assert.equal(verify().sections[0].sources[0].verification,'original-lines')
  evidence.startLine=evidence.endLine=1
  assert.throws(verify,/引文|原文|行号/)
})

function semanticSample(){
  const f=recoveredAudit(false),patchId=uuid(89),paid=structuredClone(f.source),patchSession='section-research-'+patchId
  paid.id=patchId
  Object.assign(paid.execution,{attemptId:patchId,sessionId:patchSession,eventCount:5})
  for(const r of [...paid.execution.parent.requests,...paid.execution.calls])r.sessionId=patchSession
  paid.failure={code:'SECTION_INVALID',uncertain:false}
  const fieldProof={...f.proof,attemptId:patchId,sessionId:patchSession,responseHash:'5'.repeat(64),promptHash:'6'.repeat(64),transcriptHash:'7'.repeat(64),eventCount:5}
  const replayedRepair={sourceJobId:f.sourceJobId,sourceAttemptId:patchId,proof:fieldProof,patch:{taskId:f.taskId,responseHash:f.proof.responseHash,keepConclusions:[0],reason:'采用原第1条。'}}
  const initial={finding:structuredClone(f.primary.candidate.finding),materials:[]}
  initial.finding.conclusions[0].assumptions=['按交接表面积核算。']
  const basis={schemaVersion:'pre-design.section-qualification.v1',taskId:f.taskId,sourceResponseHash:f.proof.responseHash,
    fieldResponseHash:fieldProof.responseHash,retainedOriginalIndexes:[0],candidate:initial}
  const qualificationHash=digest(basis),decisions=[{originalIndex:0,decision:'conditional_inference',reason:'交接表面积是该判断的前提。'}]
  const qualified=structuredClone(initial);qualified.finding.status='conditional';qualified.finding.conclusions[0].kind='inference'
  const rawDecision={taskId:f.taskId,qualificationHash,decisions},decisionResponseHash=digest(JSON.stringify(rawDecision))
  const semanticRepair={sourceJobId:f.sourceJobId,sourceAttemptId:f.sourceAttemptId,proof:f.proof,replayedRepair,basis,qualificationHash,
    originalIndexes:[0],decisions,decisionResponseHash,qualifiedInputHash:digest(qualified)}
  f.primary.execution=sectionFixture().audit.attempts[0].execution
  Object.assign(f.primary.execution,{sessionId:'section-research-'+f.primary.id,eventCount:4,semanticRepair})
  for(const r of [...f.primary.execution.parent.requests,...f.primary.execution.calls])r.sessionId=f.primary.execution.sessionId
  f.primary.candidate.finding=structuredClone(qualified.finding)
  const originalClaims=[{originalIndex:0,kind:'fact',text:initial.finding.conclusions[0].text,
    assumptions:initial.finding.conclusions[0].assumptions,evidence:f.primary.candidate.evidence}]
  f.primary.candidate.qualification={qualificationHash,decisions:structuredClone(decisions),originalClaims}
  f.primary.semanticTranscript={proof:{projectId:f.projectId,attemptId:f.primary.id,role:'research',sessionId:f.primary.execution.sessionId,
    policyRevision:8,eventCount:4,transcriptHash:'9'.repeat(64),promptHash:'a'.repeat(64),responseHash:decisionResponseHash},
    originalProof:structuredClone(f.proof),paidPatchProof:structuredClone(fieldProof),reconstructedCandidateHash:digest(initial),
    request:{taskId:f.taskId,qualificationHash,originalClaims:structuredClone(originalClaims)},decision:structuredClone(rawDecision)}
  f.audit.attempts.splice(1,0,paid)
  Object.assign(f.project.workflow.agentRun.sections[0],{attempts:4,finding:{status:'conditional',answer:qualified.finding.answer}})
  return {...f,semanticRepair}
}

test('第三个语义选择按独立付费会话核验，复算资格哈希和最终研究卡，后续审核另计',()=>{
  let f=semanticSample()
  const result=f.verify(),third=result.attempts.find(a=>a.attemptId===f.primary.id)
  assert.equal(third.kind,'semantic-repair')
  assert.equal(third.qualificationHash,digest(f.semanticRepair.basis))
  assert.equal(third.decisionResponseHash,f.primary.semanticTranscript.proof.responseHash)
  assert.equal(result.billing.currentPaidSemanticRepairs,1)
  assert.equal(result.billing.currentSectionRequests,2)
  assert.equal(result.billing.currentTranscriptReplays,0)
  assert.equal(result.billing.priorPaidFieldRepairs,1)
  for(const alter of [f=>{f.semanticRepair.basis.candidate.finding.answer='其他数字'},f=>{f.semanticRepair.originalIndexes=[3]},
    f=>{f.semanticRepair.decisions[0].decision='fact'},f=>{f.semanticRepair.decisionResponseHash='1'.repeat(64)},
    f=>{f.semanticRepair.qualifiedInputHash='2'.repeat(64)},f=>{delete f.primary.candidate.qualification},
    f=>{f.primary.candidate.finding.conclusions[0].text='擅自改写原文'},f=>{f.primary.semanticTranscript.proof.sessionId='other'},
    f=>{f.primary.semanticTranscript.paidPatchProof.responseHash='2'.repeat(64)},f=>{f.primary.semanticTranscript.reconstructedCandidateHash='a'.repeat(64)},
    f=>{delete f.semanticRepair.replayedRepair}]){
    f=semanticSample();alter(f);assert.throws(f.verify)
  }
})

test('上一修订被退回而当前研究失败时保留原候选和返修错误，不把上版审核计作当前通过',()=>{
  const f=sectionFixture(),s=f.audit.sections[0],view=f.project.workflow.agentRun.sections[0]
  const failure=structuredClone(f.audit.attempts[0])
  Object.assign(failure,{id:uuid(83),revision:1,status:'failed',candidate:null,failure:{code:'SECTION_INVALID',uncertain:false,message:'当前版本格式不合法'}})
  Object.assign(failure.execution,{attemptId:failure.id,sessionId:'section-research-'+failure.id})
  for(const r of [...failure.execution.parent.requests,...failure.execution.calls])r.sessionId=failure.execution.sessionId
  f.audit.attempts.push(failure)
  f.audit.attempts[1].review={decision:'revise',issues:['回到原件核验。']}
  Object.assign(s,{revision:1,status:'blocked',blockReason:'research_failed'})
  Object.assign(view,{revision:1,status:'blocked',attempts:3})
  delete view.finding
  f.audit.run.status=f.project.workflow.agentRun.status='blocked'
  f.audit.job.status=f.project.jobs[0].status='failed'
  f.project.workflow.agentRun.counts={total:1,approved:0,blocked:1,active:0}
  const r=acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  assert.equal(r.outcome,'technical-failure')
  assert.equal(r.sections[0].candidateRevision,0)
  assert.equal(r.sections[0].revision,1)
  assert.equal(r.sections[0].review.decision,'revise')
})

function scopeSample(){
  const f=sectionFixture(),{audit,project,taskId,projectId}=f,priorId=uuid(96)
  const study=audit.attempts[0],newReview=audit.attempts[1],oldReview=structuredClone(newReview)
  study.jobId=priorId
  const candidate=study.candidate
  candidate.finding.status='insufficient';candidate.finding.gaps=['未提供完整经营口径。']
  const {candidateHash:ignored,...data}=candidate;candidate.candidateHash=digest(data)
  const specimen={id:taskId,title:audit.sections[0].title,depth:'conditional',scope:{}}
  Object.assign(audit.sections[0],{depth:specimen.depth,scope:{}})
  oldReview.id=uuid(97);oldReview.jobId=priorId
  oldReview.review={decision:'blocked',issues:[...candidate.finding.gaps]}
  const oldSession='section-review-'+oldReview.id,currentSession='section-review-'+newReview.id
  for(const [r,id] of [[oldReview,oldSession],[newReview,currentSession]]){
    Object.assign(r.execution,{attemptId:r.id,sessionId:id,eventCount:4})
    for(const h of [...r.execution.parent.requests,...r.execution.calls])h.sessionId=id
  }
  const firstDecision={taskId,candidateHash:candidate.candidateHash,decision:'pass',issues:[]}
  const firstProof={projectId,attemptId:oldReview.id,role:'review',sessionId:oldSession,policyRevision:8,eventCount:4,
    responseHash:digest(JSON.stringify(firstDecision)),transcriptHash:'1'.repeat(64),promptHash:'2'.repeat(64)}
  const basis=sectionScopeBasis(specimen,candidate,firstProof),scopeHash=digest(basis)
  const decision={taskId,candidateHash:candidate.candidateHash,scopeHash,decision:'limited_pass',acceptedConclusionIndexes:[0],
    answerConclusionIndex:0,blockingGapIndexes:[],reason:'仅采用可核验的营业面积记载。'}
  newReview.review=applySectionScopeReview(basis,candidate,decision)
  const responseHash=digest(JSON.stringify(decision)),proof={...firstProof,attemptId:newReview.id,sessionId:currentSession,responseHash,transcriptHash:'4'.repeat(64)}
  newReview.execution.scopeReview={sourceJobId:priorId,sourceAttemptId:oldReview.id,sourceCandidateId:study.id,sourceCandidateHash:candidate.candidateHash,
    scopeHash,proof:firstProof,basis,reply:structuredClone(decision),originalModelDecision:'pass',originalModelIssues:[],decisionResponseHash:responseHash}
  newReview.scopeTranscript={sourceProof:firstProof,proof,basis,originalDecision:firstDecision,decision,resultHash:digest(newReview.review)}
  audit.run.sourceJobId=priorId
  audit.attempts=[study,oldReview,newReview];audit.job.reservations=1
  const adopted=newReview.review.adoptedCandidate
  Object.assign(project.workflow.agentRun.sections[0],{attempts:3,finding:{status:adopted.finding.status,answer:adopted.finding.answer}})
  return {...f,priorId,study,oldReview,newReview,firstProof,firstDecision,basis,decision,
    verify:()=>acceptance.verifySectionEvidence(project,audit,{...f.expected,priorJobIds:[priorId]})}
}
test('付费范围二审须绑定初审真实 pass、原不足候选与新回复，交付只取明确采用的原结论',()=>{
  const f=scopeSample(),r=f.verify(),s=r.sections[0]
  assert.equal(r.outcome,'research-approved')
  assert.equal(s.finding.status,'conditional')
  assert.equal(s.finding.answer,f.study.candidate.finding.conclusions[0].text)
  assert.equal(s.originalFinding.status,'insufficient')
  assert.equal(s.candidateHash,f.newReview.review.adoptedCandidate.candidateHash)
  assert.equal(r.billing.currentPaidScopeReviews,1)
  assert.equal(r.billing.currentSectionRequests,1)
  for(const corrupt of [v=>v.newReview.scopeTranscript.originalDecision.decision='blocked',v=>v.newReview.scopeTranscript.proof.responseHash='2'.repeat(64),
    v=>v.newReview.execution.scopeReview.sourceCandidateId=uuid(98),v=>v.newReview.scopeTranscript.basis.eligibleConclusionIndexes=[],
    v=>v.newReview.execution.scopeReview.reply.acceptedConclusionIndexes=[],v=>v.newReview.execution.scopeReview.originalModelDecision='blocked',
    v=>v.newReview.review.adoptedCandidate.finding.answer='多加一条没有明确选定的结论']){
    const v=scopeSample();corrupt(v);assert.throws(v.verify)
  }
})

test('真实初审核验同意而旧平台以资料不足挡回时，清楚区分门禁与审核员要求补件',()=>{
  const f=scopeSample(),proof=f.firstProof
  f.audit.job.status=f.project.jobs[0].status='failed';f.audit.run.status=f.project.workflow.agentRun.status='blocked';f.audit.run.sourceJobId=null
  f.audit.sections[0].status='blocked';f.audit.sections[0].blockReason='review';f.audit.sections[0].reviewId=f.oldReview.id
  f.study.jobId=f.oldReview.jobId=f.jobId;f.audit.attempts=[f.study,f.oldReview]
  f.project.workflow.agentRun.counts={total:1,approved:0,blocked:1,active:0};f.project.jobs[0].result={counts:f.project.workflow.agentRun.counts,sectionRunId:f.jobId}
  Object.assign(f.project.workflow.agentRun.sections[0],{status:'blocked',attempts:2});delete f.project.workflow.agentRun.sections[0].finding
  f.audit.scopeChecks=[{taskId:f.taskId,state:'eligible',sourceJobId:f.jobId,sourceAttemptId:f.oldReview.id,sourceCandidateId:f.study.id,
    sourceCandidateHash:f.study.candidate.candidateHash,sourceProof:proof,basis:f.basis,scopeHash:digest(f.basis)}]
  const r=acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  assert.equal(r.outcome,'awaiting-scope-review');assert.equal(r.sections[0].scopeCheck.sourceProof.responseHash,proof.responseHash)
})

test('原审核格式失败后重放真实审核只释放本次技术名额，原收费、批准内容和候选保持可追',()=>{
  const f=sectionFixture(),priorId=uuid(82),study=f.audit.attempts[0],current=f.audit.attempts[1],old=structuredClone(current)
  study.jobId=old.jobId=priorId
  old.id=uuid(83);old.status='failed';old.review=null;old.failure={code:'SECTION_INVALID',uncertain:false}
  const session='section-review-'+old.id
  Object.assign(old.execution,{sessionId:session,attemptId:old.id,eventCount:4})
  for(const h of [...old.execution.parent.requests,...old.execution.calls])h.sessionId=session
  const originalResponse=JSON.stringify({taskId:f.taskId,candidateHash:study.candidate.candidateHash,decision:'pass',issues:[]})
  const proof={projectId:f.projectId,role:'review',policyRevision:8,attemptId:old.id,sessionId:session,eventCount:4,
    transcriptHash:'a'.repeat(64),promptHash:'b'.repeat(64),responseHash:digest(originalResponse)}
  const check={taskId:f.taskId,sourceJobId:priorId,sourceAttemptId:old.id,sourceCandidateId:study.id,sourceCandidateHash:study.candidate.candidateHash,
    state:'eligible',sourceProof:proof,reviewResult:structuredClone(current.review),resultHash:digest(current.review)}
  current.execution={scope:'section-review-replay',role:'review',sourceJobId:priorId,sourceAttemptId:old.id,candidateHash:study.candidate.candidateHash,proof,sourceResponse:originalResponse}
  current.reviewReplayTranscript=check
  f.audit.attempts=[study,old,current];f.audit.run.sourceJobId=priorId;f.audit.job.reservations=1
  const verify=()=>acceptance.verifySectionEvidence(f.project,f.audit,{...f.expected,priorJobIds:[priorId]})
  const result=verify(),r=result.attempts.at(-1)
  assert.equal(r.kind,'review-replay')
  assert.equal(result.billing.currentSectionRequests,0);assert.equal(result.billing.priorSectionRequests,2)
  assert.equal(result.billing.currentReviewTranscriptReplays,1);assert.equal(result.billing.jobReservations,1)
  assert.equal(result.sections[0].review.decision,'pass')
  const saved=structuredClone(current.review)
  current.review.decision='blocked';assert.throws(verify);current.review=saved
  current.execution.parent={requests:[]};assert.throws(verify);delete current.execution.parent
  current.execution.sourceResponse+=' ';assert.throws(verify);current.execution.sourceResponse=originalResponse
  current.execution.candidateHash='f'.repeat(64);assert.throws(verify)
})

test('只读祖先搜索仅跨越同批同节同修订的零调用本地预核，最新项目作业仍是显式来源',()=>{
  const build=()=>{
    const f=repairSourceFixture(),oldId=uuid(91),zeroId=uuid(93),paid=f.audit.attempts[0],ancestor=structuredClone(f.audit)
    ancestor.job.id=ancestor.run.jobId=oldId;ancestor.job.requestId='old'
    ancestor.sections[0].blockReason='field_repair_failed';ancestor.sections[0].repairAttemptId=paid.id
    const original=ancestor.attempts[0];original.jobId=oldId
    const zero={id:zeroId,jobId:oldId,taskId:f.taskId,role:'research',revision:0,status:'failed',execution:null,
      failure:{code:'SECTION_REPLAY_UNAVAILABLE',uncertain:false,message:'本地原答解析失败'}}
    ancestor.attempts.push(zero)
    f.audit.run.sourceJobId=oldId;f.audit.attempts=[]
    Object.assign(f.audit.sections[0],{blockReason:'field_repair_failed',repairAttemptId:null})
    f.cp.jobAttempts={presentation:[{jobId:oldId,request:{body:{requestId:'old'}}}]}
    f.audit.ancestorRecoveries=[{taskId:f.taskId,revision:0,sourceJobId:oldId,sourceAttemptId:original.id,failureCode:'SECTION_INVALID',
      localPreflights:[{jobId:oldId,attemptId:zeroId,failureCode:'SECTION_REPLAY_UNAVAILABLE'}],inheritedJobIds:[f.jobId]}]
    return {...f,ancestor,zero,oldId}
  }
  const call=f=>acceptance.prepareSectionRepair(f.cp,f.project,f.dossier,f.step,f.jobId,f.audit,[f.ancestor])
  let f=build();assert(call(f))
  assert.equal(f.cp.jobAttempts.presentation.at(-1).eligible[0].sourceJobId,f.oldId)
  assert.equal(f.cp.jobAttempts.presentation.at(-1).eligible[0].localPreflights[0].attemptId,f.zero.id)
  assert.equal(acceptance.sectionRepairBody(f.cp,'presentation').recoverSectionRunJobId,f.jobId)
  for(const corrupt of [x=>x.zero.failure.uncertain=true,x=>x.zero.execution=x.ancestor.attempts[0].execution,
    x=>x.ancestor.attempts[0].taskId='outline-10-1',x=>x.audit.ancestorRecoveries[0].inheritedJobIds=[uuid(100)],
    x=>x.ancestor.attempts.push({...x.zero,id:uuid(100),execution:{scope:'section-agent'}})]){
    f=build();corrupt(f);assert.throws(()=>call(f))
  }
})

test('同父作业内自主范围复核属于两个独立付费审核会话，不形成跨作业恢复环',()=>{
  const f=scopeSample()
  f.audit.run.sourceJobId=null
  f.study.jobId=f.oldReview.jobId=f.jobId
  f.newReview.execution.scopeReview.sourceJobId=f.jobId
  const verify=()=>acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  const result=verify()
  assert.equal(result.outcome,'research-approved');assert.equal(result.sourceJobId,null)
  assert.equal(result.billing.currentSectionRequests,3);assert.equal(result.billing.priorSectionRequests,0);assert.equal(result.billing.currentPaidScopeReviews,1)
  assert.equal(result.sections[0].finding.answer,f.study.candidate.finding.conclusions[0].text)
  f.newReview.execution.scopeReview.sourceAttemptId=f.newReview.id;assert.throws(verify)
})

test('有证据的本地零调用与未核实费用的终态分别登记，父作业预约仍从数据库取得',()=>{
  const f=repairSourceFixture(),s=f.audit.sections[0],view=f.project.workflow.agentRun.sections[0]
  s.blockReason='field_repair_failed';s.repairAttemptId=f.audit.attempts[0].id
  Object.assign(view,{status:'blocked',attempts:1,skillIds:[]});delete view.finding
  const local={id:uuid(92),jobId:f.jobId,taskId:f.taskId,role:'research',revision:0,status:'failed',execution:null,
    failure:{code:'SECTION_REPLAY_UNAVAILABLE',uncertain:false}}
  f.audit.attempts.push(local)
  const verify=()=>acceptance.verifySectionEvidence(f.project,f.audit,f.expected)
  const current=verify()
  assert.equal(current.attempts.at(-1).kind,'local-precheck')
  assert.deepEqual(current.billing.currentUnverifiedAttempts,[])
  assert.equal(current.billing.jobReservations,1)
  local.status='uncertain';local.failure.uncertain=true;view.attempts=2;s.researchCount=2
  assert.deepEqual(verify().billing.currentUnverifiedAttempts,[local.id])
})

test('读取终态或下载原件遇到短暂重启时重读，权限和资料冲突直接停止',async()=>{
  assert.equal(typeof acceptance.readPlatformResource,'function')
  let calls=0,waits=0
  const observed=await acceptance.readPlatformResource(async()=>{
    if(++calls===1)throw new TypeError('fetch failed')
    if(calls===2)throw Object.assign(new Error('restarting'),{status:503})
    return Buffer.from('original')
  },async()=>{waits++})
  assert.equal(observed.toString(),'original');assert.equal(waits,2)
  for(const status of [401,403,404,409]){
    await assert.rejects(acceptance.readPlatformResource(async()=>{throw Object.assign(new Error('scoped'),{status})},()=>assert.fail()),/scoped/)
  }
})

test('整份格式重交拥有新的真实读件和模型输出，不能把前一会话的计算归给新研究',()=>{
  const f=recoveredAudit(false),newSession='section-research-'+f.primary.id
  const trace={sourceJobId:f.sourceJobId,sourceAttemptId:f.sourceAttemptId,proof:f.proof,reason:'invalid_json',requestHash:'6'.repeat(64),responseHash:'8'.repeat(64)}
  const e=sectionFixture().audit.attempts[0].execution
  f.primary.execution={...e,sessionId:newSession,eventCount:4,formatRetry:trace}
  for(const h of [...e.parent.requests,...e.calls])h.sessionId=newSession
  f.primary.formatTranscript={sourceProof:f.proof,sourceInvalidJson:true,materialReads:[],webReads:[],calculations:[],finding:structuredClone(f.primary.candidate.finding),
    proof:{...f.proof,sessionId:newSession,attemptId:f.primary.id,transcriptHash:'9'.repeat(64),promptHash:trace.requestHash,responseHash:trace.responseHash}}
  f.project.workflow.agentRun.sections[0].attempts=3
  f.source.execution.calculations=[{tool:'preplanning_calculate',callId:'only-in-old-session'}]
  const r=f.verify(),record=r.attempts.find(a=>a.attemptId===f.primary.id)
  assert.equal(record.kind,'format-retry')
  assert.equal(r.billing.currentPaidFormatRetries,1);assert.equal(r.billing.currentSectionRequests,2)
  assert.deepEqual(r.sections[0].toolExecutions,[])
  f.audit.sections[0].researchCount=3;assert.throws(f.verify);delete f.audit.sections[0].researchCount
  f.primary.formatTranscript.sourceInvalidJson=false;assert.throws(f.verify);f.primary.formatTranscript.sourceInvalidJson=true
  f.primary.formatTranscript.finding.answer='旧工位以外的答案';assert.throws(f.verify)
})

test('最后字段选择核验被拒的旧操作及新专家决定，历史字段尝试不冒充已采用操作',()=>{
  const f=semanticSample(),old=f.primary.execution.semanticRepair,p=f.primary,source=old.replayedRepair
  const newTrace={sourceJobId:f.sourceJobId,sourceAttemptId:f.sourceAttemptId,proof:f.proof,
    rejectedChoice:{sourceJobId:source.sourceJobId,sourceAttemptId:source.sourceAttemptId,proof:source.proof},
    fieldRepair:{taskId:f.taskId,responseHash:f.proof.responseHash,conclusionCount:9,keepCount:8},
    rejectedResponseHash:source.proof.responseHash,violations:['keep_count'],decisionResponseHash:'b'.repeat(64)}
  newTrace.constraintsHash=digest(newTrace.fieldRepair)
  newTrace.patch={taskId:f.taskId,responseHash:f.proof.responseHash,keepConclusions:[0,1,2,3,4,5,6,7],reason:'保留八个可核验的原判断。'}
  delete p.execution.semanticRepair;delete p.candidate.qualification;delete p.semanticTranscript
  p.execution.fieldChoiceCorrection=newTrace
  p.fieldChoiceTranscript={sourceProof:f.proof,paidPatchProof:source.proof,fieldRepair:structuredClone(newTrace.fieldRepair),violations:['keep_count'],
    proof:{...f.proof,attemptId:p.id,sessionId:p.execution.sessionId,responseHash:newTrace.decisionResponseHash,transcriptHash:'9'.repeat(64)},
    patch:structuredClone(newTrace.patch),qualifiedFinding:structuredClone(p.candidate.finding)}
  const r=f.verify(),record=r.attempts.find(a=>a.attemptId===p.id)
  assert.equal(record.kind,'field-choice-correction')
  assert.equal(r.billing.currentPaidFieldChoiceCorrections,1)
  assert.equal(r.billing.priorPaidFieldRepairs,1)
  assert.deepEqual(record.violations,['keep_count'])
  newTrace.violations=['index_range'];assert.throws(f.verify);newTrace.violations=['keep_count']
  p.fieldChoiceTranscript.patch.keepConclusions=[0,1];assert.throws(f.verify);p.fieldChoiceTranscript.patch=structuredClone(newTrace.patch)
  p.candidate.finding.answer='被拒选择的结论';assert.throws(f.verify)
  const reason='无法在保留原始意见的同时选择所要求的数量。'
  newTrace.patch={taskId:f.taskId,responseHash:f.proof.responseHash,reason};newTrace.defer=reason;p.fieldChoiceTranscript.patch=structuredClone(newTrace.patch)
  Object.assign(p,{status:'failed',candidate:null,failure:{code:'SECTION_FIELD_CHOICE_DEFERRED',uncertain:false,message:reason}})
  f.audit.attempts=f.audit.attempts.filter(a=>a.role!=='review')
  Object.assign(f.audit.sections[0],{status:'blocked',candidateId:null,reviewId:null,blockReason:'field_repair_failed'})
  Object.assign(f.project.workflow.agentRun.sections[0],{status:'blocked',attempts:3,skillIds:[]})
  delete f.project.workflow.agentRun.sections[0].finding
  f.project.workflow.agentRun.status=f.audit.run.status='blocked';f.audit.job.status=f.project.jobs[0].status='failed'
  f.project.workflow.agentRun.counts={total:1,approved:0,blocked:1,active:0}
  f.project.jobs[0].result={sectionRunId:f.jobId,counts:f.project.workflow.agentRun.counts}
  const stopped=f.verify()
  assert.equal(stopped.outcome,'awaiting-business-review');assert.equal(stopped.sections[0].professionalDefer.reason,reason)
  assert.equal(stopped.billing.currentPaidFieldChoiceCorrections,1)
})
