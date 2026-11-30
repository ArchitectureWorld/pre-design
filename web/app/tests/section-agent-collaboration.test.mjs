import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import test from 'node:test'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {runSectionAgents} from '../src/agent-activity-sections.mjs'
import {readAgentActivity} from '../src/agent-activity.mjs'

test('下游独立审核对照上游已审依据，局部退回后保留上一版证据', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb()
 t.after(env.close)
 await createBaseTables(env.db)
 const project={id:randomUUID(),owner_id:'coordination-test',name:'河岸展厅'}
 const job={id:randomUUID(),policy_snapshot:{revision:1},payload:{inputFingerprint:'confirmed'}}
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[job.id,project.id])
 const store=await createSectionAgentStore(env.db)
 const tasks=['06','09','08'].map(chapterId=>({id:'outline-'+chapterId+'-1',chapterId,title:'研究'+chapterId,skillIds:['C'+chapterId+'.01'],depth:'inventory'}))
 job.payload.researchPlan={tasks,executionOrder:['06','09','08'],skillCatalog:[]}
 const site='东门连接展厅。',schedule='周三上午开放。',quote='交接点设在河岸门厅。'
 const evidence=[site,schedule].map((text,i)=>({kind:'content',filename:i?'值班表.txt':'踏勘.txt',materialId:randomUUID(),locator:'第1行',quote:text}))
 const file={sourceId:randomUUID(),kind:'material',path:'原始资料/交接点.txt',name:'交接点.txt',sha256:createHash('sha256').update(quote).digest('hex')}
 const read={sourceRelativePath:file.path,contentHash:file.sha256,kind:'text',status:'ok',startLine:1,endLine:1,text:quote}
 const outline={version:1,draft:{evidence,chapters:tasks.map(t=>({id:t.chapterId,dependsOn:t.chapterId==='08'?['06','09']:[]}))}}
 const calls=[],issue='请同时落实已审的开放时段。'
 const workers={async runSectionAgent(_project,{attemptId,role,prompt,onEvent}){
  const {active}=await readAgentActivity(env.db,project.id)
  assert.equal(active.find(a=>a.attemptId===attemptId)?.stage,role==='review'?'reviewing_section':'research_running')
  await onEvent({stage:'reading_material',raw:'private'})
  const update=await readAgentActivity(env.db,project.id)
  assert.equal(update.active.find(a=>a.attemptId===attemptId)?.stage,'reading_material')
  const p=JSON.parse(prompt.split('\n任务数据：').at(-1)),id=p.task.id,chain=id===tasks[2].id
  const n=calls.filter(c=>c.role===role&&c.p.task.id===id).length+1
  calls.push({role,p})
  const r={response:'',materialReads:[],webReads:[],execution:{attemptId,role,sessionId:'section-'+role+'-'+attemptId,outcome:'completed',parent:{requests:[{model:'test'}]},actualRoute:{provider:'test',model:'test'}}}
  if(role==='review'){
   const revise=chain&&n===1
   r.response=JSON.stringify({taskId:id,candidateHash:p.candidateHash,decision:revise?'revise':'pass',issues:revise?[issue]:[]})
   return r
  }
  const finding={taskId:id,skillIds:p.task.skillIds,status:'supported',answer:chain?quote:id===tasks[0].id?site:schedule,conclusions:[],gaps:[]}
  const materials=[]
  let indexes
  if(!chain)indexes=[id===tasks[0].id?0:1]
  else if(n===1){
   indexes=[p.evidence.length];materials.push({materialId:file.sourceId,quote,summary:quote,startLine:1,endLine:1});r.materialReads=[read]
  }else{
   const previous=p.previousCandidate?.finding
   const previousIndex=previous?.conclusions[0]?.evidenceIndexes[0]
   const hoursIndex=p.evidence.findIndex(e=>e.quote===schedule)
   if(p.evidence[previousIndex]?.quote===quote&&hoursIndex>=0){
    indexes=[hoursIndex,previousIndex];finding.answer=previous.answer+schedule
   }else{finding.status='insufficient';finding.gaps=['缺少退回候选及原始依据，无法定点返修。']}
  }
  if(indexes)finding.conclusions=[{kind:'fact',text:finding.answer,evidenceIndexes:indexes,assumptions:[]}]
  r.response=JSON.stringify({finding,materials});return r
 }}
 const result=await runSectionAgents({store,workers,project,job,outline,materials:[file],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 const child=calls.filter(c=>c.p.task.id===tasks[2].id)
 const checked=child.find(c=>c.role==='review').p
 await t.test('审核员接收两份已批准的结论和正确的引文，本节原有的证据编号不被置换',()=>{
  assert.equal(checked.evidence[checked.finding.conclusions[0].evidenceIndexes[0]].quote,quote)
  assert.deepEqual(checked.approvedDependencies?.map(f=>[f.taskId,checked.evidence[f.conclusions[0].evidenceIndexes[0]].quote]),[[tasks[0].id,site],[tasks[1].id,schedule]])
 })
 await t.test('新会话收到被退回的版本以及对应意见，可复用初稿实际读取的原件，只重做该节',()=>{
  const revision=child.filter(c=>c.role==='research')[1].p
  const earlier=checked.evidence.map(e=>[e.materialId,e.quote])
  assert.deepEqual(revision.evidence.slice(0,earlier.length).map(e=>[e.materialId,e.quote]),earlier,'审核意见提到的编号必须与返修会话显示同一原文')
  const recheck=child.filter(c=>c.role==='review')[1].p
  assert.deepEqual(recheck.evidence.slice(0,earlier.length).map(e=>[e.materialId,e.quote]),earlier,'结论顺序变化也应保持反馈引用的原文编号')
  assert.equal(revision.previousCandidate?.candidateHash,checked.candidateHash)
  assert.deepEqual(revision.feedback,[issue])
  assert.deepEqual(child.filter(c=>c.role==='review')[1].p.feedback,[issue])
  assert.equal(result.status.status,'completed')
  assert.deepEqual(calls.filter(c=>c.role==='research'&&c.p.task.id!==tasks[2].id).map(c=>c.p.task.id).sort(),[tasks[0].id,tasks[1].id])
  const revised=result.handoff.findings.find(f=>f.taskId===tasks[2].id)
  assert.equal(revised.answer,quote+schedule)
  const table=[...evidence,...result.handoff.evidence]
  assert.deepEqual(revised.conclusions[0].evidenceIndexes.map(i=>table[i].quote),[schedule,quote])
 })
})


test('优先交接资料能区分本章待查原件、上游已核引文与其他可查原件',async()=>{
 const {buildSectionTasks,sectionPrompt}=await import('../src/section-agents.mjs')
 const files=['外部补充.txt','踏勘.txt','开放日历.txt'].map((name,index)=>({sourceId:'m'+index,name,path:'原始资料/'+name,sha256:'hash'+index}))
 const plan={tasks:[{id:'outline-08-1',chapterId:'08',skillIds:['C08.01'],title:'开放时段与动线'}],skillCatalog:[]}
 const outline={draft:{conditions:[],chapters:[{id:'08',basis:['m1','m2']}]}}
 const [spec]=buildSectionTasks(plan,outline)
 const context={baseEvidence:[{kind:'content',materialId:'m1',quote:'东门连接展厅。',contentHash:'hash1'}],upstream:[]}
 const raw=sectionPrompt({spec,role:'research',feedback:[]},{name:'样本'},outline,{payload:{researchPlan:plan}},files,context,'',false)
 const input=JSON.parse(raw.split('\n任务数据：').at(-1))
 assert.deepEqual(input.materials.map(m=>m.materialId),['m2'])
 const others=input.otherMaterials
 assert.deepEqual(others.map(m=>m.materialId).sort(),['m0','m1'])
 assert.equal(input.evidence[others.find(m=>m.materialId==='m1').evidenceIndexes[0]].quote,'东门连接展厅。')
 assert.ok(others.every(m=>m.path&&m.sha256),'仍须能按真实身份查找补充原件')
})

