import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import {sectionCandidate,sectionHandoff,sectionInputHash,sectionPrompt,runSectionAgents} from '../src/section-agents.mjs'
import {researchGapContinuation,validateResearchContinuationHandoff} from '../src/section-research-continuation.mjs'
import {digest} from '../src/dossier/contract.mjs'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'

const a={id:'outline-03-1',chapterId:'03',title:'发展方向备选',depth:'conditional',skillIds:['C03.01'],materialIds:[],dependsOn:[]}
const b={id:'outline-08-1',chapterId:'08',title:'空间安排',depth:'conditional',skillIds:['C08.01'],materialIds:[],dependsOn:[a.id]}
const pass={decision:'pass',issues:[]}
function raw(task,status='conditional',label='可先比较分时使用与集中使用两种方向。'){
 return {finding:{taskId:task.id,skillIds:task.skillIds,status,answer:status==='insufficient'?'本节关键条件尚待核对。':label,
  conclusions:status==='insufficient'?[]:[{kind:'proposal',text:label,evidenceIndexes:[],assumptions:['以使用安排及必要条件得到确认作为实施前提。']}],
  gaps:status==='insufficient'?['需要可核验的使用范围与现状条件。']:[]},materials:[],policySources:[],externalSources:[]}
}
const card=(task,status,label)=>sectionCandidate(JSON.stringify(raw(task,status,label)),{task,baseEvidence:[],materials:[],materialReads:[],webReads:[]})
const approved=(task,candidate=card(task))=>({taskId:task.id,candidate,review:pass})
const options=sections=>({researchContinuationVersion:1,sections})
const blocked=(task,blockReason='insufficient_gate')=>({taskId:task.id,status:'blocked',blockReason,
 platformGate: {reason:'insufficient_finding',gaps:['本节尚缺可核验的项目依据。']},issues:[]})

test('新版阶段交接仅采用已审候选并保留暂缓原因，旧任务仍要求全量通过',()=>{
 const original=card(a,'insufficient'),adopted=card(a)
 const rows=[{taskId:a.id,candidate:original,review:{...pass,adoptedCandidate:adopted}}]
 const result=sectionHandoff('run',[],[],[a,b],rows,options([blocked(b,'dependency')]))
 assert.equal(result.completion,'partial')
 assert.deepEqual(result.findings,[adopted.finding])
 assert.deepEqual(result.sourceVersions,[{taskId:a.id,candidateHash:adopted.candidateHash}])
 assert.equal(result.deferredTasks[0].reason,'dependency')
 assert.deepEqual(result.deferredTasks[0].dependsOn,[a.id])
 assert.ok(!JSON.stringify(result).includes(original.finding.answer))
 assert.throws(()=>sectionHandoff('run',[],[],[a,b],rows),/独立审核/)
 assert.throws(()=>sectionHandoff('run',[],[],[a,b],[{...rows[0],review:pass}],options([blocked(b)])),/有效成果/)
 assert.throws(()=>sectionHandoff('run',[],[],[a,b],[],options([blocked(a),blocked(b)])),/有效成果/)
 assert.throws(()=>sectionHandoff('run',[],[],[a,b],rows,options([{taskId:b.id,status:'pending'}])),/仍有研究/)
})

test('技术、审核和明确暂停分别记录，不凭候选缺资料状态改成 missing_input',()=>{
 const paused={...b,id:'outline-08-2',title:'已暂停的实施核查',depth:'blocked',scope:{cannotDo:['暂缓实施核查。']}}
 const rejected={...b,id:'outline-08-3',title:'未通过审核的结论'}
 const result=sectionHandoff('run',[],[],[a,b,paused,rejected],[approved(a)],options([
  {...blocked(b,'grounding_final_failed'),issues:['原件引文与实际读取内容不一致。']},blocked(paused),
  {...blocked(rejected,'review'),issues:['候选将未知现状写成已发生事实。']},
 ]))
 assert.deepEqual(result.deferredTasks.map(row=>row.reason),['execution_failure','explicit_pause','review_rejected'])
 assert.ok(result.deferredTasks[0].gaps.includes('原件引文与实际读取内容不一致。'))
 assert.ok(result.deferredTasks[1].gaps.includes('暂缓实施核查。'))
 assert.ok(result.deferredTasks[2].gaps.includes('候选将未知现状写成已发生事实。'))
})

test('已通过审核但采用范围冲突单独保留真实说明与原缺口，不伪装成单纯缺资料',()=>{
 const result=sectionHandoff('run',[],[],[a,b],[approved(a)],options([
  {...blocked(b,'scope_conflict'),issues:['需复核本节可交付范围。'],scopeReview:{remainingGaps:['实施边界仍待复核。']}},
 ]))
 const deferred=result.deferredTasks[0]
 assert.equal(deferred.reason,'execution_failure')
 assert.ok(deferred.gaps.includes('独立审核已通过，但研究卡仍标为资料不足，本节可采用范围尚未完成一致确认。'))
 assert.ok(deferred.gaps.includes('需复核本节可交付范围。'))
 assert.ok(deferred.gaps.includes('本节尚缺可核验的项目依据。'))
 assert.ok(deferred.gaps.includes('实施边界仍待复核。'))
 assert.ok(!deferred.gaps.includes('本节所需资料尚不完整，暂不采用研究结论。'))
})

test('阶段交接准确覆盖冻结任务，来源版本或暂缓上游引用不一致时拒收',()=>{
 const source=card(a),consumer=card(b)
 consumer.finding.conclusions[0].upstreamRef={taskId:a.id,conclusionIndex:0,candidateHash:source.candidateHash}
 const {candidateHash:previousHash,...consumerBody}=consumer;consumer.candidateHash=digest(JSON.parse(JSON.stringify(consumerBody)))
 const handoff=sectionHandoff('run',[],[],[a,b],[approved(a,source),approved(b,consumer)],options([]))
 assert.equal(handoff.completion,'completed')
 assert.deepEqual(validateResearchContinuationHandoff(handoff,[a,b]).approvedTasks,[a,b])
 for(const mutate of [
  value=>value.sourceVersions.pop(),
  value=>value.sourceVersions.push({...value.sourceVersions[0]}),
  value=>value.findings[1].conclusions[0].upstreamRef.candidateHash='f'.repeat(64),
  value=>value.findings[1].conclusions[0].upstreamRef.conclusionIndex=2,
  value=>{value.findings.shift();value.sourceVersions.shift();value.completion='partial';value.deferredTasks=[{taskId:a.id,title:a.title,reason:'missing_input',gaps:['尚缺项目依据。'],dependsOn:[]}]},
 ]){const changed=structuredClone(handoff);mutate(changed);assert.throws(()=>validateResearchContinuationHandoff(changed,[a,b]),{code:'SECTION_HANDOFF_INVALID'})}
})

test('版本明确进入研究输入指纹，旧任务输入结构保持原样',()=>{
 const job={payload:{inputFingerprint:'frozen',researchPlan:{tasks:[a]},text:''},policy_snapshot:{revision:1}}
 assert.equal(sectionInputHash(job,'contract'),sectionInputHash({...job,payload:{...job.payload,generatePresentation:true}},'contract'))
 assert.notEqual(sectionInputHash(job,'contract'),sectionInputHash({...job,payload:{...job.payload,researchContinuationVersion:1}},'contract'))
})

test('缺口分流仅使用首次有效资料不足卡和剩余普通预算，权限不升级',()=>{
 const input={payload:{researchContinuationVersion:1},task:a,candidate:card(a,'insufficient'),researchCount:1,reviewCount:0,maxAttempts:3}
 const qualitative=researchGapContinuation(input)
 assert.deepEqual({mode:qualitative.mode,web:qualitative.allowWebRead,proposal:qualitative.allowConditionalProposals},
  {mode:'conditional_options',web:false,proposal:true})
 const web=researchGapContinuation({...input,payload:{...input.payload,publicResearch:true}})
 assert.equal(web.mode,'supplement_sources');assert.equal(web.allowWebRead,true)
 const materials=researchGapContinuation({...input,task:{...a,materialIds:['authorized-material']},payload:{...input.payload,projectSourceOnly:true,publicResearch:true}})
 assert.equal(materials.allowWebRead,false);assert.equal(materials.allowConditionalProposals,false)
 for(const change of [
  {payload:{}},{payload:{researchContinuationVersion:2}},{researchCount:2},{reviewCount:1},{maxAttempts:1},
  {task:{...a,depth:'blocked'}},{task:{...a,publishedSection:{draftId:'frozen'}}},
  {payload:{...input.payload,sectionRecovery:{jobId:'source'}}},
  {payload:{...input.payload,scopedResearch:{[a.id]:{instruction:'只复核原判断。'}}}},
  {task:{...a,sectionBinding:{roles:{owner:[],support:[],reference:['C03.01']}}}},
  {candidate:card(a)},{candidate:{...input.candidate,candidateHash:'unknown'}},
 ])assert.equal(researchGapContinuation({...input,...change}),null)
})

test('真实研究提示保留原缺口、原件权限与暂停范围，补研后仍要求独立审核',()=>{
 const candidate=card(a,'insufficient'),gapContinuation={...researchGapContinuation({payload:{researchContinuationVersion:1},task:a,candidate,researchCount:1,reviewCount:0,maxAttempts:3}),sourceAttemptId:'source-attempt'}
 const job={payload:{researchContinuationVersion:1,researchPlan:{tasks:[a],skillCatalog:[{id:'C03.01',name:'方向候选'}]}}}
 const prompt=sectionPrompt({spec:a,candidate,role:'research',feedback:[],dependencies:[],gapContinuation},
  {name:'测试项目'},{draft:{conditions:[]}},job,[],{baseEvidence:[],upstream:[],previousCandidate:{candidateHash:candidate.candidateHash,finding:candidate.finding}},'',false)
 assert.match(prompt,/唯一一次资料缺口处理/)
 assert.match(prompt,/不得新增联网检索权限/)
 assert.match(prompt,/明确暂停的事项不变/)
 assert.match(prompt,/随后仍须独立审核/)
 const data=JSON.parse(prompt.split('\n任务数据：').at(-1))
 assert.deepEqual(data.previousCandidate.finding.gaps,candidate.finding.gaps)
 assert.equal(data.gapContinuation.allowWebRead,false)
})

test('运行器只有新版终态 partial 且存在已审成果才交接，旧版和中断仍不写稿',async()=>{
 async function run(version,statusName='partial',approvedCount=1){
  const rows=approvedCount?[approved(a)]:[]
  const status={status:statusName,counts:{total:2,approved:approvedCount,blocked:2-approvedCount,active:0},
   sections:[...(approvedCount?[{taskId:a.id,status:'approved'}]:[blocked(a)]),blocked(b,'dependency')]}
  const store={findApprovedRun:async()=>null,latestUnfinished:async()=>null,open:async()=>{},claim:async()=>null,
   status:async()=>status,approved:async()=>rows}
  const job={id:'job',payload:{researchPlan:{tasks:[a,b],skillCatalog:[]},...(version?{researchContinuationVersion:version}:{})},policy_snapshot:{revision:1}}
  return runSectionAgents({store,workers:{runSectionAgent(){assert.fail('已完成队列不得再调用模型')}},project:{id:'project'},job,materials:[],
   outline:{version:1,draft:{evidence:[],chapters:[{id:'03'},{id:'08'}]}},signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 }
 assert.equal((await run(1)).handoff.completion,'partial')
 assert.equal((await run()).handoff,undefined)
 assert.equal((await run(1,'blocked',0)).handoff,undefined)
 assert.equal((await run(1,'interrupted')).handoff,undefined)
})

const pgTest=(name,fn)=>test(name,{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},fn)
async function fixture(t,payload){
 const env=await createTestDb();t.after(env.close);assert.equal(env.engine,'postgresql');await createBaseTables(env.db)
 const projectId=randomUUID(),jobId=randomUUID()
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'阶段研究测试'])
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status,payload) VALUES($1,$2,'workflow','running',$3)",[jobId,projectId,payload])
 const {createSectionAgentStore}=await import('../src/section-agent-store.mjs')
 return {db:env.db,store:await createSectionAgentStore(env.db),projectId,jobId}
}
function receipt(claim,extra={}){return {scope:'section-agent',role:claim.role,attemptId:claim.attemptId,outcome:'completed',
 sessionId:'section-'+claim.role+'-'+claim.attemptId,requestedPolicyRevision:1,actualRoute:{provider:'fixture',model:'fixture'},parent:{requests:[{role:claim.role}]},...extra}}

pgTest('真 PG：首次有效不足卡只重派一次，仍不足则独立审核并保留全程原预算',async t=>{
 const {store,db,projectId,jobId}=await fixture(t,{researchContinuationVersion:1})
 await store.open({projectId,jobId,ownerId:'tester',outlineVersion:1,policyRevision:1,inputHash:'continuation',tasks:[a]})
 const first=await store.claim(jobId)
 await store.saveResearch(jobId,first.attemptId,card(a,'insufficient'),receipt(first))
 const second=await store.claim(jobId)
 assert.equal(second.role,'research');assert.equal(second.gapContinuation.mode,'conditional_options')
 await assert.rejects(store.saveResearch(jobId,second.attemptId,card(a,'insufficient'),receipt(second)),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(jobId,second.attemptId,card(a,'insufficient'),receipt(second,{gapContinuation:second.gapContinuation}))
 const review=await store.claim(jobId)
 assert.equal(review.role,'review')
 await store.saveReview(jobId,review.attemptId,{decision:'blocked',issues:['当前主问题仍缺必要项目依据。']},receipt(review))
 assert.equal(await store.claim(jobId),null)
 const counts=(await db.query('SELECT research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1',[jobId])).rows[0]
 assert.deepEqual(counts,{research_count:2,review_count:1})
 assert.equal((await store.status(projectId,jobId)).status,'blocked')
})

pgTest('真 PG：已排队缺口补研在普通中断恢复后保留原提示、收执绑定和一次预算',async t=>{
 const {store,db,projectId,jobId}=await fixture(t,{researchContinuationVersion:1})
 const inputHash='a'.repeat(64),candidate=card(a,'insufficient')
 const baseline={projectId,ownerId:'tester',outlineVersion:1,policyRevision:1,inputHash,tasks:[a]}
 await store.open({...baseline,jobId})
 const first=await store.claim(jobId)
 await store.saveResearch(jobId,first.attemptId,candidate,receipt(first))
 async function resume(from){
  await store.stop(from,'interrupted')
  await db.query("UPDATE jobs SET status='failed' WHERE id=$1",[from])
  const next=randomUUID(),payload={researchContinuationVersion:1,sectionRecovery:{jobId:from,contractHash:'frozen-contract'}}
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload) VALUES($1,$2,'workflow','running',$3)",[next,projectId,payload])
  await store.open({...baseline,jobId:next,resumeFromJobId:from,sourceInputHash:inputHash})
  return next
 }
 // Neither interrupted checkpoint has dispatched the queued second call.
 const continued=await resume(await resume(jobId))
 const claims=await Promise.all([store.claim(continued),store.claim(continued)])
 assert.equal(claims.filter(Boolean).length,1)
 const second=claims.find(Boolean)
 assert.equal(second.role,'research')
 assert.deepEqual(second.gapContinuation,{...researchGapContinuation({payload:{researchContinuationVersion:1},task:a,candidate,
  researchCount:1,reviewCount:0,maxAttempts:3}),sourceAttemptId:first.attemptId})
 await assert.rejects(store.saveResearch(continued,second.attemptId,card(a),receipt(second)),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(continued,second.attemptId,card(a),receipt(second,{gapContinuation:second.gapContinuation}))
 const review=await store.claim(continued)
 assert.equal(review.role,'review');assert.equal(review.gapContinuation,undefined)
 await store.saveReview(continued,review.attemptId,pass,receipt(review))
 assert.equal(await store.claim(continued),null)
 const counts=(await db.query('SELECT research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1',[continued])).rows[0]
 assert.deepEqual(counts,{research_count:2,review_count:1})
 assert.equal((await store.status(projectId,continued)).status,'completed')
})

pgTest('真 PG：旧冻结任务、明确暂停和来源真实性失败不进入缺口补研',async t=>{
 for(const [payload,task,sourceFailure]of [[{},a,false],[{researchContinuationVersion:1},{...a,depth:'blocked'},false],[{researchContinuationVersion:1},a,true]]){
  const {store,projectId,jobId}=await fixture(t,payload)
  await store.open({projectId,jobId,ownerId:'tester',outlineVersion:1,policyRevision:1,inputHash:'frozen',tasks:[task]})
  const first=await store.claim(jobId)
  if(sourceFailure){
   await store.failAttempt(jobId,first.attemptId,{code:'DOSSIER_QUOTE',message:'引文与读取原件不一致。'},receipt(first))
   assert.equal(await store.claim(jobId),null)
  }else{
   await store.saveResearch(jobId,first.attemptId,card(task,'insufficient'),receipt(first))
   const next=await store.claim(jobId);assert.equal(next.role,'review');assert.equal(next.gapContinuation,undefined)
  }
 }
})

pgTest('真 PG 与真实运行器：补研仍独立审核，受阻依赖不影响已审独立成果阶段交接',async t=>{
 const independent={...a,id:'outline-03-2',title:'独立的使用方向'}
 const payload={researchContinuationVersion:1,researchPlan:{tasks:[a,b,independent],skillCatalog:[{id:'C03.01',name:'候选方向'},{id:'C08.01',name:'空间组织'}]}}
 const {store,db,projectId,jobId}=await fixture(t,payload)
 const calls=[]
 const workers={async runSectionAgent(_project,input){
  const data=JSON.parse(input.prompt.split('\n任务数据：').at(-1));calls.push({role:input.role,id:data.task.id,web:input.allowWebRead,gap:data.gapContinuation})
  const content=input.role==='research'?raw(data.task,data.task.id===a.id?'insufficient':'conditional'):
   {taskId:data.task.id,candidateHash:data.candidateHash,decision:data.task.id===a.id?'blocked':'pass',issues:data.task.id===a.id?['主问题仍缺必要项目依据。']:[]}
  return {response:JSON.stringify(content),execution:receipt(input),materialReads:[],webReads:[]}
 }}
 const result=await runSectionAgents({store,workers,project:{id:projectId,name:'测试项目'},job:{id:jobId,owner_id:'tester',payload,policy_snapshot:{revision:1}},
  outline:{version:1,draft:{evidence:[],conditions:[],chapters:[{id:'03'},{id:'08',dependsOn:['03']}]}},materials:[],dossierText:'',
  signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.equal(result.status.status,'partial');assert.equal(result.handoff.completion,'partial')
 assert.deepEqual(result.handoff.findings.map(f=>f.taskId),[independent.id])
 assert.equal(result.handoff.deferredTasks.find(row=>row.taskId===b.id).reason,'dependency')
 assert.deepEqual(calls.filter(call=>call.id===a.id).map(call=>call.role),['research','research','review'])
 assert.equal(calls.filter(call=>call.id===a.id&&call.gap).length,1)
 assert.ok(calls.every(call=>call.web===false));assert.ok(!calls.some(call=>call.id===b.id))
 const total=(await db.query('SELECT count(*)::int AS n FROM pd_section_agent_attempts WHERE job_id=$1',[jobId])).rows[0].n
 assert.equal(total,5)
})
