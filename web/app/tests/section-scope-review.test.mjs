import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {digest} from '../src/dossier/contract.mjs'
import * as sections from '../src/section-agents.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'

const task={id:'outline-01-1',title:'记录原有场地条件',chapterId:'01',depth:'inventory',skillIds:['C01.01'],scope:{canDo:['核对位置'],cannotDo:['确定红线']}}
const material={kind:'content',materialId:'entry',quote:'渡口位于东侧。',locator:'第1行'}
const find={taskId:task.id,skillIds:['C01.01'],status:'insufficient',answer:'原答夹带待审事项。',conclusions:[
 {kind:'fact',text:'渡口位于东侧。',evidenceIndexes:[0],assumptions:[]},
 {kind:'proposal',text:'未来可改作入口。',evidenceIndexes:[0],assumptions:['须取得出入许可。']},
 {kind:'inference',text:'推测游线贯通。',evidenceIndexes:[],assumptions:['还没有踏勘。']}
],gaps:['项目红线未提供。','客流未调查。']}
const makeCandidate=()=>sections.sectionCandidate(JSON.stringify({finding:find}),{task,baseEvidence:[material],materials:[],materialReads:[],webReads:[]})
const sourceProof={responseHash:'b'.repeat(64)}
const answer=(basis,fields={})=>({taskId:task.id,candidateHash:basis.sourceCandidateHash,scopeHash:digest(basis),decision:'limited_pass',
 acceptedConclusionIndexes:[0],answerConclusionIndex:0,blockingGapIndexes:[],reason:'记录已知位置的任务可以完成。',...fields})
test('受限审核仅交接明确采用的原文与引用，原答案和落选观点不进入写稿，全部缺口及原前提保留',()=>{
 const candidate=makeCandidate()
 assert.equal(typeof sections.sectionScopeBasis,'function')
 const basis=sections.sectionScopeBasis(task,candidate,sourceProof),reply=answer(basis)
 assert.deepEqual(basis.eligibleConclusionIndexes,[0,1])
 const review=sections.applySectionScopeReview(basis,candidate,reply)
 assert.equal(review.decision,'pass');assert.equal(review.modelDecision,'limited_pass')
 assert.equal(review.adoptedCandidate.finding.status,'conditional')
 assert.equal(review.adoptedCandidate.finding.answer,find.conclusions[0].text)
 assert.deepEqual(review.adoptedCandidate.finding.conclusions,[find.conclusions[0]])
 assert.deepEqual(review.adoptedCandidate.finding.gaps,find.gaps)
 assert.deepEqual(review.scopeReview.conditions,['须取得出入许可。','还没有踏勘。'])
 assert.equal(candidate.finding.answer,find.answer)
 assert.deepEqual(review.adoptedCandidate.evidence,[material])
 const {candidateHash,...body}=review.adoptedCandidate
 assert.equal(candidateHash,digest(body))
 const blocked=sections.applySectionScopeReview(basis,candidate,answer(basis,{decision:'blocked',acceptedConclusionIndexes:[],answerConclusionIndex:undefined,blockingGapIndexes:[0],reason:'必须取得红线才能交付。'}))
 assert.equal(blocked.decision,'blocked');assert.equal(blocked.adoptedCandidate,undefined);assert.deepEqual(blocked.issues,['必须取得红线才能交付。'])
 for(const fields of [{scopeHash:'a'.repeat(64)},{acceptedConclusionIndexes:[1,0]},{acceptedConclusionIndexes:[0,0]},
 {acceptedConclusionIndexes:[2]},{answerConclusionIndex:1},{blockingGapIndexes:[0]},{acceptedConclusionIndexes:[]},{answer:'审后加入另一判断'}]){
  assert.throws(()=>sections.applySectionScopeReview(basis,candidate,answer(basis,fields)))
 }
 assert.throws(()=>sections.sectionScopeBasis({...task,depth:'blocked'},candidate,sourceProof))
})

test('历史 pass 和系统门禁分离后，只有一次新的独立审核可以限域采用，后续只获取审定卡', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),name:'范围复核',owner_id:'owner'},policy={revision:1},store=await createSectionAgentStore(env.db)
 await env.db.query('insert into projects(id,name) values($1,$2)',[project.id,project.name])
 const add=async()=>{const id=randomUUID();await env.db.query("insert into jobs(id,project_id,kind,status) values($1,$2,'workflow','running')",[id,project.id]);return id}
 for(const mode of ['limited_pass','blocked','prior_blocked','budget']){
  const old=await add(),job={id:await add(),policy_snapshot:policy,payload:{inputFingerprint:mode,sectionRecovery:{jobId:old,contractHash:'a'.repeat(64)}}}
  const child={id:'outline-08-1',title:'空间研究',chapterId:'08',depth:'inventory',skillIds:['C08.01']}
  const o={version:1,draft:{chapters:[{id:'01',...task.scope},{id:'08',dependsOn:['01']}],evidence:[material],conditions:[]}}
  job.payload.researchPlan={tasks:[task,child],skillCatalog:[]}
  const tasks=sections.buildSectionTasks(job.payload.researchPlan,o),run={jobId:old,projectId:project.id,ownerId:project.owner_id,
    outlineVersion:1,policyRevision:1,inputHash:sections.sectionInputHash(job,'a'.repeat(64)),tasks}
  await store.open(run)
  const candidate=makeCandidate(),research=await store.claim(old)
  const execution=(id,role)=>({scope:'section-agent',attemptId:id,role,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:1,outcome:'completed',actualRoute:{provider:'test',model:'test'},parent:{requests:[{}]}})
  await store.saveResearch(old,research.attemptId,candidate,execution(research.attemptId,'research'))
  const first=await store.claim(old),firstReceipt=execution(first.attemptId,'review')
  const firstPrompt=sections.sectionPrompt(first,project,o,job,[],null,'',false)
  const firstResponse=JSON.stringify({taskId:task.id,candidateHash:candidate.candidateHash,decision:mode==='prior_blocked'?'blocked':'pass',issues:mode==='prior_blocked'?find.gaps:[]})
  const foreignBasis=sections.sectionScopeBasis(tasks[0],candidate,sourceProof)
  await assert.rejects(store.saveReview(old,first.attemptId,sections.applySectionScopeReview(foreignBasis,candidate,answer(foreignBasis)),firstReceipt),{code:'SECTION_RECEIPT_MISMATCH'})
  await store.saveReview(old,first.attemptId,{decision:'blocked',issues:find.gaps},firstReceipt)
  if(mode==='budget')await env.db.query('update pd_section_agent_tasks set review_count=3 where job_id=$1 and task_id=$2',[old,task.id])
  await env.db.query("update jobs set status='failed' where id=$1",[old])
  const calls=[],replays=[]
  const workers={
   async replaySectionAttempt(p,{attemptId,role,expectedExecution}){replays.push(attemptId);assert.equal(role,'review');assert.deepEqual(expectedExecution,firstReceipt)
    return {execution:firstReceipt,prompt:firstPrompt,response:firstResponse,proof:{projectId:p.id,attemptId,sessionId:firstReceipt.sessionId,policyRevision:1,role,transcriptHash:'f'.repeat(64),promptHash:digest(firstPrompt),responseHash:digest(firstResponse)}}},
   async runSectionAgent(_p,{role,attemptId,prompt}){
    const data=JSON.parse(prompt.split('任务数据：').at(-1));calls.push([data.task.id,role])
    let output
    if(data.scopeBasis){output=answer(data.scopeBasis,mode==='blocked'?{decision:'blocked',acceptedConclusionIndexes:[],answerConclusionIndex:undefined,blockingGapIndexes:[0],reason:'无法按本轮要求核实边界。'}:{})}
    else if(role==='review')output={taskId:child.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}
    else{
     assert.equal(data.approvedDependencies[0].answer,find.conclusions[0].text)
     assert.ok(!data.approvedDependencies[0].conclusions.some(c=>c.text===find.conclusions[1].text))
     assert.deepEqual(data.approvedDependencies[0].scopeReview.conditions,['须取得出入许可。','还没有踏勘。'])
     output={finding:{...find,taskId:child.id,skillIds:child.skillIds,status:'supported',conclusions:[find.conclusions[0]]}}
    }
    return {response:JSON.stringify(output),execution:execution(attemptId,role)}
   }}
  const result=await sections.runSectionAgents({store,workers,project,outline:o,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
  assert.deepEqual(replays,mode==='budget'?[]:[first.attemptId])
  assert.deepEqual(calls,mode==='limited_pass'?[[task.id,'review'],[child.id,'research'],[child.id,'review']]:mode==='blocked'?[[task.id,'review']]:[])
  if(mode==='limited_pass'){
   assert.equal(result.handoff.findings[0].answer,find.conclusions[0].text)
   assert.deepEqual(result.handoff.scopeReviews[0].conditions,['须取得出入许可。','还没有踏勘。'])
   assert.equal(result.status.sections[0].finding.answer,find.conclusions[0].text)
   const {rows:[row]}=await env.db.query("select receipt,result from pd_section_agent_attempts where job_id=$1 and task_id=$2",[job.id,task.id])
   assert.equal(row.receipt.scopeReview.sourceAttemptId,first.attemptId)
   assert.equal(row.receipt.scopeReview.sourceCandidateId,research.attemptId)
   assert.equal(row.result.modelDecision,'limited_pass')
  }else assert.equal(result.status.status,'blocked')
  assert.deepEqual((await env.db.query('select result from pd_section_agent_attempts where id=$1',[research.attemptId])).rows[0].result,candidate)
 }
})

test('同一正式作业有余量时自动交给独立审核处理范围分歧，保留两次决定',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const projectId=randomUUID(),store=await createSectionAgentStore(env.db)
 await env.db.query('insert into projects(id,name) values($1,$2)',[projectId,'自动范围复核'])
 for(const mode of ['eligible','actual_block','exhausted']){
  const jobId=randomUUID()
  await env.db.query("insert into jobs(id,project_id,kind,status) values($1,$2,'workflow','running')",[jobId,projectId])
  await store.open({jobId,projectId,ownerId:'owner',outlineVersion:1,policyRevision:1,inputHash:mode,tasks:[task]})
  const candidate=makeCandidate(),r=await store.claim(jobId)
  await store.saveResearch(jobId,r.attemptId,candidate,{attemptId:r.attemptId,role:'research',outcome:'completed'})
  const rev=await store.claim(jobId),receipt={scope:'section-agent',attemptId:rev.attemptId,role:'review',sessionId:'independent-'+rev.attemptId,
   outcome:'completed',actualRoute:{provider:'test',model:'review'},parent:{requests:[{sessionId:'independent-'+rev.attemptId}]}}
  if(mode==='exhausted')await env.db.query('update pd_section_agent_tasks set review_count=3 where job_id=$1',[jobId])
  const raw=JSON.stringify({taskId:task.id,candidateHash:candidate.candidateHash,decision:mode==='actual_block'?'blocked':'pass',issues:mode==='actual_block'?['关键测量缺失。']:[]})
  const checked=sections.sectionReview(raw,task,candidate)
  await store.saveReview(jobId,rev.attemptId,checked,receipt,{canReplayReview:true})
  await store.saveReview(jobId,rev.attemptId,checked,receipt,{canReplayReview:true})
  const next=await store.claim(jobId)
  if(mode==='eligible'){
   assert.equal(next?.role,'review');assert.notEqual(next.attemptId,rev.attemptId)
   assert.equal(next.scopeReviewSource.jobId,jobId);assert.equal(next.scopeReviewSource.attemptId,rev.attemptId)
   assert.equal(next.candidate.candidateHash,candidate.candidateHash)
   assert.equal((await store.status(projectId,jobId)).counts.approved,0)
  }else assert.equal(next,null)
 }
})

test('普通逐节入口在原作业内取得原审核和新的范围决定后才完成交接',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),name:'同作业范围审核',owner_id:'owner'},id=randomUUID()
 await env.db.query('insert into projects(id,name) values($1,$2)',[project.id,project.name])
 await env.db.query("insert into jobs(id,project_id,kind,status) values($1,$2,'workflow','running')",[id,project.id])
 const store=await createSectionAgentStore(env.db),calls=[]
 const job={id,policy_snapshot:{revision:1},payload:{researchPlan:{tasks:[task],skillCatalog:[]},inputFingerprint:'confirmed'}}
 const outline={version:1,draft:{conditions:[],chapters:[{id:'01'}],evidence:[material]}}
 const workers={async runSectionAgent(p,{role,prompt,attemptId}){
  const data=JSON.parse(prompt.split('任务数据：').at(-1)),sessionId='section-'+role+'-'+attemptId
  const output=role==='research'?{finding:find}:data.scopeBasis?answer(data.scopeBasis):{taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}
  const response=JSON.stringify(output),execution={scope:'section-agent',role,attemptId,sessionId,outcome:'completed',requestedPolicyRevision:1,actualRoute:{provider:'test',model:'local'},parent:{requests:[{sessionId}]}}
  const entry={prompt,response,execution};calls.push(entry);return entry
 },async replaySectionAttempt(p,{attemptId}){
  const entry=calls.find(c=>c.execution.attemptId===attemptId);assert.equal(entry.execution.role,'review')
  return {...entry,proof:{role:'review',policyRevision:1,projectId:p.id,attemptId,sessionId:entry.execution.sessionId,transcriptHash:'f'.repeat(64),promptHash:digest(entry.prompt),responseHash:digest(entry.response)}}
 }}
 const result=await sections.runSectionAgents({store,workers,project,outline,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.deepEqual(calls.map(c=>c.execution.role),['research','review','review'])
 assert.equal(result.handoff.findings[0].answer,find.conclusions[0].text)
 const {rows:[last]}=await env.db.query("select receipt from pd_section_agent_attempts where job_id=$1 and receipt?'scopeReview'",[id])
 assert.equal(last.receipt.scopeReview.sourceJobId,id)
 assert.equal(last.receipt.scopeReview.sourceAttemptId,calls[1].execution.attemptId)
})
