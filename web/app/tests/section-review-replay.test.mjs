import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {digest} from '../src/dossier/contract.mjs'
import {sectionReview,sectionInputHash,sectionPrompt,buildSectionTasks} from '../src/section-agents.mjs'

import {runSectionAgents} from '../src/agent-activity-sections.mjs'
import {readAgentActivity} from '../src/agent-activity.mjs'

const task={id:'outline-01-1',chapterId:'01',title:'委托和边界',depth:'conditional',skillIds:['C01.01'],dependsOn:[]}
const finding={taskId:task.id,skillIds:['C01.01'],status:'conditional',answer:'依现有材料给出初步判断',conclusions:[{kind:'proposal',text:'校对项目名称',evidenceIndexes:[],assumptions:['委托名称尚未核实']}],gaps:[]}
const doc={finding,evidence:[{kind:'content',quote:'冻结的第一个依据。'}]},card={...doc,candidateHash:digest(doc)}
const first={type:'unsupported_claim',severity:'minor',original:'原始提法 α',location:'finding.answer',source:'evidence[0] 无此原句',problem:'与冻结索引不符',action:'revise'}
const second={type:'revise',conclusion:'原件所载批准日期？',problem:'第[2]项只载收件。',suggestion:'请改正引文，保留不确定性。'}
const response=(decision,issues)=>JSON.stringify({taskId:task.id,candidateHash:card.candidateHash,decision,issues})

test('原生审核支持两种结构化问题，保留每个原字段与原话，并将完整意见交还研究员',()=>{
 const raw=[first,second,'补核同一页。']
 const checked=sectionReview(response('revise',raw),task,card)
 assert.equal(checked.decision,'revise')
 assert.deepEqual(checked.issueDetails,raw)
 assert.equal(checked.issues.length,3)
 for(const [i,item] of [first,second].entries())for(const text of Object.values(item))assert.ok(checked.issues[i].includes(text))
 assert.equal(checked.issues[2],raw[2])
 for(const bad of [
  response('pass',[first]),response('blocked',[first]),response('revise',[{...second,type:'blocked'}]),
  response('revise',[{...second,original:'歧义的目标'}]),response('revise',[{...first,newDecision:'pass'}]),
  response('revise',[{...second,problem:'   '}]),response('revise',[{...first,source:['凭空扩写']}]),
  response('revise',[{type:'revise',notes:'不完整'}]),response('revise',[]),
  response('revise',[first]).replace('"decision":"revise"','"decision":"pass","decision":"revise"'),
 ])assert.throws(()=>sectionReview(bad,task,card))
 assert.deepEqual(sectionReview(response('pass',[]),task,card).issues,[])
 assert.equal(sectionReview(response('revise',['原文本待修']),task,card).issueDetails,undefined)
})

test('显式恢复从失败审核的原生会话取回决定；仅后续真正返工另占原有角色名额',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const store=await createSectionAgentStore(env.db),project={id:randomUUID(),name:'逐节审核格式回归',owner_id:'owner'}
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 const makeJob=async()=>{const id=randomUUID();await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[id,project.id]);return id}
 const receipt=(id,role)=>({scope:'section-agent',attemptId:id,role,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:4,
  outcome:'completed',actualRoute:{provider:'test',model:'saved'},parent:{status:'recorded',requests:[{}]}})
 for(const mode of ['revise','cited','general','blocked','exhausted','changedCandidate','unverified','forged','storeBinding']){
  const old=await makeJob(),job={id:await makeJob(),policy_snapshot:{revision:4},payload:{inputFingerprint:mode,sectionRecovery:{jobId:old,contractHash:'e'.repeat(64)}}}
  job.payload.researchPlan={tasks:[task],skillCatalog:[{id:'C01.01',name:'任务'}]}
  const outline={version:1,draft:{chapters:[{id:'01',canDo:[],cannotDo:[],gaps:[],dependsOn:[]}],evidence:[],conditions:[]}}
  const tasks=buildSectionTasks(job.payload.researchPlan,outline)
  await store.open({jobId:old,projectId:project.id,ownerId:project.owner_id,outlineVersion:1,policyRevision:4,inputHash:sectionInputHash(job,'e'.repeat(64)),tasks})
  const citation='原件只确认北区发布点。',savedDoc={...doc,evidence:[{kind:'content',quote:citation,materialId:randomUUID(),startLine:4,endLine:4}]}
  const savedCard=['cited','general'].includes(mode)?{...savedDoc,candidateHash:digest(savedDoc)}:card
  const research=await store.claim(old);await store.saveResearch(old,research.attemptId,savedCard,receipt(research.attemptId,'research'))
  const review=await store.claim(old),source=receipt(review.attemptId,'review')
  const originalPrompt=sectionPrompt(review,project,outline,job,[],null,'',false)
  const issue=mode==='general'?{id:'dept-remark-x',severity:'minor',location:'conclusions[0].text',original:'校对项目名称',finding:'原依据只涉及北区。',
    source:'第 4—4 行：'+citation,revision:'请按原依据收窄范围。',disciplineNote:{label:'法律条件',rank:2}}:mode==='cited'?{id:task.id+'-issue-1',type:'overstatement',location:'finding.answer',original:'扩大至整个街区',
    evidenceIndexes:[0],quote:citation,reason:'原件只载北区',fix:'限定范围'}:mode==='blocked'?{...second,type:'blocked'}:second
  const decision=mode==='blocked'?'blocked':'revise',enums={validFindingStatuses:['supported','conditional','insufficient'],validReviewDecisions:['pass','revise','blocked']}
  const original=JSON.stringify({taskId:task.id,candidateHash:savedCard.candidateHash,decision,issues:[issue],...(mode==='cited'?enums:mode==='general'?{reviewerConclusionNote:'建议先确认来源。'}:{})})
  const mismatch={...sectionReview(original,task,savedCard),issues:['此句并非审稿原话']}
  await assert.rejects(store.saveReview(old,review.attemptId,mismatch,source),{code:'SECTION_RESULT_INVALID'})
  await store.failAttempt(old,review.attemptId,{code:'SECTION_INVALID',message:'原审核问题格式未受支持',uncertain:mode==='unverified'},source)
  if(mode==='exhausted')await env.db.query('UPDATE pd_section_agent_tasks SET review_count=3 WHERE job_id=$1',[old])
  await env.db.query("UPDATE jobs SET status='failed' WHERE id=$1",[old])
  if(mode==='storeBinding'){
   await store.open({jobId:job.id,projectId:project.id,ownerId:project.owner_id,outlineVersion:1,policyRevision:4,inputHash:sectionInputHash(job),
     sourceInputHash:sectionInputHash(job,'e'.repeat(64)),resumeFromJobId:old,tasks})
   const technical=await store.claim(job.id),proof={projectId:project.id,attemptId:review.attemptId,role:'review',sessionId:source.sessionId,policyRevision:4,
    transcriptHash:'7'.repeat(64),promptHash:digest(originalPrompt),responseHash:digest(original)}
   const saved={scope:'section-review-replay',role:'review',sourceAttemptId:review.attemptId,sourceJobId:old,candidateHash:card.candidateHash,proof,sourceResponse:original}
   const value=sectionReview(original,task,card)
   for(const bad of [{...saved,candidateHash:'0'.repeat(64)},{...saved,sourceAttemptId:randomUUID()},{...saved,sourceJobId:randomUUID()},
    {...saved,proof:{...proof,projectId:randomUUID()}},{...saved,proof:{...proof,sessionId:'wrong'}},{...saved,proof:{...proof,policyRevision:49}},
    {...saved,sourceResponse:response('pass',[])},{...saved,actualRoute:{provider:'fake',model:'new'}},{...saved,scope:'section-agent'}]){
    await assert.rejects(store.saveReview(job.id,technical.attemptId,value,bad),{code:'SECTION_RECEIPT_MISMATCH'})
   }
   await assert.rejects(store.saveReview(job.id,technical.attemptId,sectionReview(response('pass',[]),task,card),saved),{code:'SECTION_RECEIPT_MISMATCH'})
   await store.saveReview(job.id,technical.attemptId,value,saved)
   await store.saveReview(job.id,technical.attemptId,value,saved)
   assert.equal((await env.db.query('SELECT review_count FROM pd_section_agent_tasks WHERE job_id=$1',[job.id])).rows[0].review_count,1)
   continue
  }
  const replays=[],calls=[]
  const workers={
   async replaySectionAttempt(p,{role,attemptId,expectedExecution}){
    const {active}=await readAgentActivity(env.db,project.id)
    assert.equal(active.find(a=>a.jobId===job.id&&a.taskId===task.id)?.stage,'replaying_section')
    replays.push(attemptId);assert.equal(role,'review');assert.deepEqual(expectedExecution,source)
    const prompt=mode==='changedCandidate'?originalPrompt.replaceAll(card.candidateHash,'1'.repeat(64)):originalPrompt
    const raw=mode==='forged'?response('pass',[]):original
    return {prompt,response:raw,execution:source,proof:{projectId:p.id,attemptId,sessionId:source.sessionId,policyRevision:4,role,
      promptHash:digest(prompt),responseHash:digest(original),transcriptHash:'7'.repeat(64)}}
   },
   async runSectionAgent(p,{role,attemptId,prompt}){
    calls.push(role)
    const data=JSON.parse(prompt.split('任务数据：').at(-1))
    let value
    if(role==='research'){
     assert.ok(data.feedback[0].includes(issue.conclusion??issue.original))
     assert.ok(data.feedback[0].includes(issue.suggestion??issue.fix??issue.revision))
     value={finding,materials:[],policySources:[],externalSources:[]}
    }else value={taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}
    return {response:JSON.stringify(value),execution:receipt(attemptId,role),materialReads:[],webReads:[]}
   }}
  const result=await runSectionAgents({store,workers,project,outline,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
  const [after]=(await env.db.query('SELECT state,block_reason,feedback,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1',[job.id])).rows
  const trace=(await env.db.query("SELECT result,receipt,state FROM pd_section_agent_attempts WHERE job_id=$1 AND receipt->>'scope'='section-review-replay'",[job.id])).rows
  assert.deepEqual(replays,mode==='unverified'?[]:[review.attemptId],mode)
  if(['changedCandidate','forged','unverified'].includes(mode)){
   assert.deepEqual(calls,[]);assert.equal(trace.length,0);assert.equal(after.state,'blocked');assert.equal(after.review_count,1);continue
  }
  assert.equal(trace.length,1,mode);assert.equal(trace[0].result.decision,decision)
  assert.deepEqual(trace[0].result.issueDetails,[issue]);assert.equal(trace[0].receipt.sourceAttemptId,review.attemptId)
  assert.equal(trace[0].receipt.candidateHash,savedCard.candidateHash);assert.equal(trace[0].receipt.parent,undefined)
  assert.equal(trace[0].receipt.proof.responseHash,digest(original))
  const audit=(await store.audits([job.id])).get(job.id).attempts.find(a=>a.scope==='section-review-replay')
  assert.equal(audit?.sourceAttemptId,review.attemptId);assert.equal(audit.callCount,0);assert.equal(audit.sourceResponse,undefined)
  assert.equal((await env.db.query('SELECT state FROM pd_section_agent_attempts WHERE id=$1',[review.attemptId])).rows[0].state,'failed')
  if(mode==='general')assert.deepEqual(trace[0].result.reviewDetails,{reviewerConclusionNote:'建议先确认来源。'})
  if(mode==='cited'){assert.deepEqual(trace[0].result.validFindingStatuses,enums.validFindingStatuses);assert.deepEqual(trace[0].result.validReviewDecisions,enums.validReviewDecisions)}
  if(['revise','cited','general'].includes(mode)){assert.deepEqual(calls,['research','review']);assert.equal(result.status.status,'completed');assert.equal(after.review_count,2);assert.equal(after.research_count,2)}
  else{assert.deepEqual(calls,[]);assert.equal(after.state,'blocked');assert.equal(after.review_count,mode==='exhausted'?3:1);assert.equal(after.block_reason,mode==='exhausted'?'retry_limit':'review')}
 }
})

test('带原引文编号、具体修订建议与冻结枚举回显的审核保持原判，拒绝错引及并行决定',()=>{
 const source={kind:'content',quote:'仅知试运行期间在北侧发布信息。',sourceId:'material-source'}
 const upstream={kind:'content',quote:'由既有服务组登记。',sourceId:'upstream'}
 const owned={...doc,evidence:[source]},candidate={...owned,candidateHash:digest(owned)}
 const issue={id:task.id+'-issue-001',type:'overstatement',location:'conclusions[0].text',original:'校对项目名称',
  evidenceIndexes:[1],quote:upstream.quote,reason:'这项仅见于上游委托记录。',fix:'使用原限定条件。'}
 const constants={validFindingStatuses:['supported','conditional','insufficient'],validReviewDecisions:['pass','revise','blocked']}
 const raw={taskId:task.id,candidateHash:candidate.candidateHash,decision:'revise',issues:[issue],...constants}
 const read=(row,evidence=[source,upstream])=>sectionReview(JSON.stringify(row),task,candidate,evidence)
 const result=read(raw)
 assert.equal(result.decision,'revise');assert.equal(result.modelDecision,'revise');assert.deepEqual(result.issueDetails,[issue])
 assert.deepEqual(result.validFindingStatuses,constants.validFindingStatuses);assert.deepEqual(result.validReviewDecisions,constants.validReviewDecisions)
 for(const value of Object.values(issue))assert.ok(result.issues[0].includes(Array.isArray(value)?JSON.stringify(value):value))
 const clean=read({taskId:task.id,candidateHash:candidate.candidateHash,decision:'revise',issues:[first,second,{...issue,evidenceIndexes:[0],quote:source.quote}]})
 assert.equal(clean.issueDetails.length,3)
 assert.equal(clean.validFindingStatuses,undefined)
 for(const alter of [
  {taskId:'outline-01-9'},{candidateHash:'a'.repeat(64)},{decision:'pass'},{adoptedDecision:'pass'}, {assessment:'pass'},
  {validFindingStatuses:['supported','insufficient']},{validReviewDecisions:['revise','pass','blocked']},{validReviewDecisions:['pass','revise','blocked','override']},
  {issues:[issue,issue]},{issues:[{...issue,evidenceIndexes:[1,1]}]},{issues:[{...issue,evidenceIndexes:[-1]}]},
  {issues:[{...issue,evidenceIndexes:[2]}]},{issues:[{...issue,quote:'未在冻结来源出现的原话'}]},
  {issues:[{...issue,id:'outline-02-1-issue-011'}]},{issues:[{...issue,fix:'   '}]},{issues:[{...issue,action:'pass'}]},
 ])assert.throws(()=>read({...raw,...alter}))
 assert.throws(()=>sectionReview(JSON.stringify(raw),task,candidate))
})

test('通用审核保留专家原字段、补充说明和源行定位，阻止第二决定、空意见及伪造的来源',()=>{
 const evidence=[{kind:'content',startLine:5,endLine:5,locator:'第 5—5 行',quote:'原件仅记录现有位置，地块范围还待核实。'}]
 const reviewCard={...doc,evidence},candidate={...reviewCard,candidateHash:digest(reviewCard)}
 const issue={id:'C01-1-EVIDENCE-01',severity:'minor',location:'conclusions[0].text / conclusions[0].evidenceIndexes',original:'校对项目名称',
  finding:'对来源和采用前提没有区分。',source:'第 5—5 行：原件仅记录现有位置，地块范围还待核实。',revision:'请保留条件性判断。',
  professionalContext:{discipline:'范围核查',confidence:0.75},reviewerNote:'一并核对所在日期'}
 const raw={taskId:task.id,candidateHash:candidate.candidateHash,decision:'revise',issues:[issue],summaryNote:'事实与专业判断分列。'}
 const read=(v)=>sectionReview(JSON.stringify(v),task,candidate,evidence)
 const r=read(raw);assert.equal(r.decision,'revise');assert.deepEqual(r.issueDetails,[issue]);assert.deepEqual(r.reviewDetails,{summaryNote:raw.summaryNote})
 for(const v of [issue.finding,issue.source,issue.revision,issue.original,issue.reviewerNote,'discipline','范围核查',raw.summaryNote])assert.ok(r.issues[0].includes(v))
 const other={topic:'场地核查',description:'其中一项仍需要补充核对。',explanation:'原件未提到开放时间。',nextStep:'请按原委托列为条件。',tags:['现场','时点']}
 const combined=read({...raw,issues:[first,second,issue,other]})
 assert.deepEqual(combined.issueDetails,[first,second,issue,other])
 assert.ok(combined.issues[3].includes(other.description));assert.ok(combined.issues[3].includes('现场'))
 const errs=[
  {...raw,issues:[{...issue,source:'第 7—7 行：原件仅记录现有位置，地块范围还待核实。'}]},
  {...raw,issues:[{...issue,source:'第 5—5 行：未存在的原文'}]},
  {...raw,issues:[{...issue,location:'conclusions[44].text'}]},
  {...raw,issues:[{...issue,source:'evidence[999] 不支持这一结论。'}]},{...raw,issues:[{...issue,supplement:{source:{id:'other',quote:evidence[0].quote}}}]},
  {...raw,issues:[{...issue,nested:[[{verdict:'pass'}]]}]},{...raw,issues:[{...issue,nested:{verdict:'pass'}}]}, {...raw,extraReview:{decision:'pass'}},
  {...raw,adoptedCandidate:{finding:'新成果'}}, {...raw,issues:[{type:'minor',severity:'minor',id:'id-only'}]},
  {...raw,issues:[{...issue,finding:'   '}]}, {...raw,issues:[{...issue,reviewerNote:'过'.repeat(3500)}]},
  {...raw,issues:[{...issue,metadata:{a:{b:{c:{d:{e:{f:'太深'}}}}}}}]},
 ]
 for(const v of errs)assert.throws(()=>read(v))
 const dangerous=JSON.stringify(raw).replace('"severity":"minor"','"severity":"minor","__proto__":{"x":"other"}')
 assert.throws(()=>sectionReview(dangerous,task,candidate,evidence))
 const pass=read({taskId:task.id,candidateHash:candidate.candidateHash,decision:'pass',issues:[],summaryNote:'结论限定在本次研究范围。'})
 assert.equal(pass.decision,'pass');assert.deepEqual(pass.issues,[]);assert.deepEqual(pass.reviewDetails,{summaryNote:'结论限定在本次研究范围。'})
})

test('逐项审查保留超过十二条的全部意见及明确的零起始编号',async()=>{
 const {sectionReviewRevisionScope}=await import('../src/section-agents.mjs')
 const candidate={...card,finding:{...card.finding,conclusions:Array.from({length:18},()=>card.finding.conclusions[0])}}
 const indices=Array.from({length:16},(_,i)=>i===0?0:i+1)
 const issues=indices.map(i=>'结论'+i+'（适用范围）引文不符')
 const review=sectionReview(response('revise',issues),task,candidate)
 assert.deepEqual(review.issues,issues)
 assert.deepEqual(sectionReviewRevisionScope(candidate,review,true).targets,indices)
})

test('结构化审核意见的正文也能指向结论，同时保留可核对的完整意见',async()=>{
 const {sectionReviewRevisionScope}=await import('../src/section-agents.mjs')
 const candidate={...card,finding:{...card.finding,conclusions:[card.finding.conclusions[0],card.finding.conclusions[0]]}}
 const issues=[{issue:'结论2（inference）对原话的引用未核实。'}]
 const review=sectionReview(response('revise',issues),task,candidate)
 assert.deepEqual(review.issueDetails,issues)
 assert.deepEqual(sectionReviewRevisionScope(candidate,review,true).targets,[1])
})

test('只把确实截断的单个审核对象送交新审核，完整或有竞争性决定的文本不当作截断',async()=>{
 const {truncatedReviewText}=await import('../src/section-recovery-source.mjs')
 assert.equal(truncatedReviewText('{"taskId":"x","decision":"revise","issues":[],"'),true)
 assert.equal(truncatedReviewText('{"taskId":"x","decision":"pass","issues":[]}'),false)
 assert.equal(truncatedReviewText('{"decision":"pass"} {"decision":"blocked"}'),false)
})
