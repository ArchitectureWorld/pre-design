import assert from 'node:assert/strict'
import test from 'node:test'
import {JSDOM} from 'jsdom'
import {mountWorkflowStatus} from '../src/workflow-ui.js'

const project=()=>({
 id:'project-A',outline:{status:'confirmed',version:4,draft:{}},jobs:[],
 workflow:{current:null,agentRun:{
  jobId:'run-A',outlineVersion:4,status:'running',counts:{total:4,approved:1,blocked:1,active:1},
  sections:[
   {taskId:'task-1',chapterId:'01',title:'场地条件',status:'approved',role:null,issues:[],skillIds:['site-analysis'],
    finding:{status:'conditional',answer:'入口可设在东侧。',conclusions:[{kind:'inference',text:'东侧可对接现有道路。'}],gaps:['需复核道路高程。']}},
   {taskId:'task-2',chapterId:'01',title:'投资测算',status:'blocked',role:null,issues:['请补充造价依据 <img src=x onerror=bad()>'],skillIds:[]},
   {taskId:'task-3',chapterId:'02',title:'服务半径',status:'reviewing',role:'review',issues:[],skillIds:[]},
   {taskId:'task-4',chapterId:'02',title:'公共交通',status:'awaiting_review',role:'review',issues:[],skillIds:[]}
  ]
 }}
})

function panel(t){
 const dom=new JSDOM('<aside><div id="chat"></div></aside>')
 const previous=globalThis.document
 globalThis.document=dom.window.document
 const status=mountWorkflowStatus(document.querySelector('#chat'),{})
 t.after(()=>{status.destroy();dom.window.close();globalThis.document=previous})
 return {
  update:(project,extra={})=>status.update({project,connection:'live',...extra}),
  find:selector=>dom.window.document.querySelector(selector)
 }
}

test('工作台分列审核原意和平台暂缓交接的原因，旧记录不会被冒认为审核员拒绝',t=>{
 const {update,find}=panel(t),p=project(),s=p.workflow.agentRun.sections[1]
 Object.assign(s,{blockKind:'platform_gate',modelDecision:'pass',modelIssues:[],platformGate:{reason:'insufficient_finding',gaps:['红线未交付。']},issues:[]})
 update(p)
 const row=find('[data-section-task="task-2"]')
 assert.match(row.textContent,/平台暂缓交接/);assert.match(row.textContent,/审核意见.*通过/);assert.match(row.textContent,/研究卡原缺口.*红线未交付/s)
 Object.assign(s,{blockKind:'review',modelDecision:'blocked',modelIssues:['这项工作本轮需要红线。'],platformGate:undefined,issues:['这项工作本轮需要红线。']})
 update(p);assert.match(row.textContent,/独立审核未通过/);assert.match(row.textContent,/这项工作本轮需要红线/)
 Object.assign(s,{blockKind:'unverified_review',modelDecision:undefined,modelIssues:undefined,platformGate:{reason:'legacy_review_origin_unverified',gaps:['红线未交付。']},issues:[]})
 update(p);assert.match(row.textContent,/原审核意见待核对/);assert.doesNotMatch(row.textContent,/独立审核未通过/)
 Object.assign(s,{blockKind:'professional_defer',platformGate:undefined,issues:['现有依据不足以作出取舍。']})
 update(p);assert.match(row.textContent,/研究员暂缓采用/);assert.match(row.textContent,/现有依据不足以作出取舍/)
})

test('已审的逐节复算可折叠查看原始参数、单位、权重和逐步公式，未审节不展示',t=>{
 const {update,find}=panel(t),p=project()
 const calc={title:'加权使用情景',inputs:[
  {id:'a',label:'东区人数',literal:'60',value:60,unit:'人',basis:'source'},
  {id:'b',label:'西区人数',literal:'20',value:20,unit:'人',basis:'source'},
  {id:'w1',label:'东区权重',literal:'25%',value:0.25,unit:'比例',basis:'scenario'},
  {id:'w2',label:'西区权重',literal:'75%',value:0.75,unit:'比例',basis:'scenario'}],
  steps:[{id:'mean',label:'加权人数<img src=x>',operation:'weighted_mean',operands:['a','b'],weights:['w1','w2'],value:30,unit:'人',basis:'scenario'},
   {id:'gap',label:'人数差值',operation:'difference',operands:['mean','b'],value:10,unit:'人',basis:'scenario'}]}
 p.workflow.agentRun.sections[0].calculations=[calc]
 p.workflow.agentRun.sections[1].calculations=[calc]
 update(p)
 const detail=find('[data-section-task="task-1"] details details')
 assert.ok(detail,'已审节应有独立的计算过程折叠区')
 assert.equal(detail.open,false)
 assert.match(detail.querySelector('summary').textContent,/复算/)
 assert.match(detail.textContent,/加权使用情景/)
 assert.match(detail.textContent,/25%.*0\.25.*比例/s)
 assert.match(detail.textContent,/东区人数 × 东区权重.*西区人数 × 西区权重.*÷.*东区权重.*西区权重.*30 人/s)
 assert.match(detail.textContent,/加权人数<img src=x> − 西区人数 = 10 人/)
 assert.match(detail.textContent,/情景/)
 assert.equal(detail.querySelector('img'),null)
 assert.equal(find('[data-section-task="task-2"] details details'),null)
 detail.open=true
 update(structuredClone(p))
 assert.equal(find('[data-section-task="task-1"] details details'),detail)
 assert.equal(detail.open,true)
})

test('右侧逐节进度呈现后端独立审核、研究结论及缺口，刷新保留展开中的成果',t=>{
 const {update,find}=panel(t),p=project()
 update(p)
 const progress=find('[data-workflow-section-progress]')
 assert.ok(progress,'当前项目的逐节运行应在工作台可查看')
 assert.equal(progress.hidden,false)
 assert.match(progress.querySelector('summary').textContent,/已通过\s*1\s*\/\s*4/)
 assert.match(progress.querySelector('summary').textContent,/暂停\s*1/)
 const approved=find('[data-section-task="task-1"]')
 assert.match(approved.textContent,/场地条件.*独立审核通过/s)
 assert.match(approved.textContent,/条件性方案.*入口可设在东侧/s)
 assert.match(approved.textContent,/东侧可对接现有道路/)
 assert.match(approved.textContent,/需复核道路高程/)
 assert.match(find('[data-section-task="task-2"]').textContent,/请补充造价依据 <img/)
 assert.equal(progress.querySelector('img'),null)
 assert.match(find('[data-section-task="task-3"]').textContent,/独立审核中/)
 assert.match(find('[data-section-task="task-4"]').textContent,/待独立审核/)
 const details=approved.querySelector('details')
 details.open=true
 const summary=details.querySelector('summary');summary.focus()
 const refreshed=structuredClone(p)
 Object.assign(refreshed.workflow.agentRun.sections[2],{status:'approved',role:null})
 Object.assign(refreshed.workflow.agentRun.counts,{approved:2,active:0})
 update(refreshed)
 assert.equal(find('[data-section-task="task-1"] details'),details)
 assert.equal(details.open,true)
 assert.equal(document.activeElement,summary)
 assert.match(progress.querySelector('summary').textContent,/已通过\s*2\s*\/\s*4/)
 assert.equal(progress.querySelector('button'),null,'独立审核以服务端结果为准')
})

test('项目、目录或历史稿切换时清除上一轮结论，重新打开同一项目按快照恢复',t=>{
 const {update,find}=panel(t),a=project(),b=project()
 update(a)
 const progress=find('[data-workflow-section-progress]'),start=find('[data-workflow-section-start]')
 assert.ok(progress&&start,'工作台应提供项目级研究成果区及入口')
 find('[data-section-task="task-1"] details').open=true
 // Project B deliberately uses the same outline version and section identifiers.
 b.id='project-B';b.workflow.agentRun.jobId='run-B'
 b.workflow.agentRun.sections[0].finding.answer='西侧有独立的场地入口。'
 update(b)
 assert.doesNotMatch(progress.textContent,/入口可设在东侧/)
 assert.match(progress.textContent,/西侧有独立的场地入口/)
 assert.equal(find('[data-section-task="task-1"] details').open,false)
 update(a,{viewingPastDraft:true})
 assert.equal(progress.hidden,true)
 assert.equal(start.hidden,true)
 assert.doesNotMatch(progress.textContent,/入口可设在东侧|西侧有独立的场地入口/)
 const newer=structuredClone(a);newer.outline.version=5
 newer.jobs=[{id:'run-A',kind:'workflow',status:'completed'}]
 update(newer)
 assert.equal(progress.hidden,true)
 assert.equal(start.hidden,false)
 assert.equal(start.disabled,false)
 assert.doesNotMatch(find('[data-workflow-state]').textContent,/已完成/,'上一轮研究不能成为新目录的图文完成状态')
 const historical=structuredClone(a);delete historical.workflow.agentRun;historical.outline.status='stale'
 update(historical)
 assert.equal(progress.hidden,true)
 assert.equal(start.hidden,true)
 update(a)
 assert.equal(progress.hidden,false)
 assert.match(progress.textContent,/入口可设在东侧/)
})

test('独立研究完成后保留结果并可接续整套图文，中断后允许重试',t=>{
 const {update,find}=panel(t),p=project(),run=p.workflow.agentRun
 run.sections=[run.sections[0]];run.counts={total:1,approved:1,blocked:0,active:0}
 p.jobs=[{id:run.jobId,kind:'workflow',status:'completed'}]
 run.status='completed';update(p)
 const start=find('[data-workflow-section-start]'),generate=find('[data-workflow-generate]')
 assert.ok(start,'研究操作需要一个项目级入口')
 assert.equal(start.hidden,true,'已全部通过时不再提交重复的独立任务')
 assert.equal(generate.disabled,false)
 assert.doesNotMatch(find('[data-workflow-state]').textContent,/图文汇报 · 已完成/,'独立研究完成时尚无图文成果')
 assert.match(find('[data-workflow-section-progress]').textContent,/入口可设在东侧/)
 run.status='interrupted';run.sections[0].status='interrupted';delete run.sections[0].finding
 run.counts.approved=0;update(p)
 assert.match(find('[data-section-task="task-1"]').textContent,/已中断/)
 assert.equal(start.hidden,false)
 assert.equal(start.disabled,false)
 run.status='running';run.sections[0].status='researching';run.sections[0].role='research';run.counts.active=1
 update(p)
 assert.match(find('[data-section-task="task-1"]').textContent,/研究中/)
 assert.equal(generate.disabled,true,'独立进度先到而 jobs 尚未更新时，也应阻止重复提交')
})

test('技术中断与等待上游在状态栏各自呈现，避免要求用户补材料',t=>{
 const {update,find}=panel(t),p=project()
 const failed=p.workflow.agentRun.sections[1]
 Object.assign(failed,{blockKind:'execution',issues:['审核回复无法读取。']})
 update(p)
 assert.match(find('[data-workflow-section-progress] > summary').textContent,/暂停\s*1/)
 const result=find('[data-section-task="task-2"]')
 assert.match(result.textContent,/执行记录/)
 assert.doesNotMatch(result.textContent,/待补事项/)
})
