import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {digest} from '../src/dossier/contract.mjs'
import * as sections from '../src/section-agents.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'

const projectId='b7cf79dd-067c-4cca-90b3-30911ad86e59'
const task={id:'outline-01-1',title:'本次任务',chapterId:'01',depth:'inventory',skillIds:['C01.01']}
const quote='"type": "公共设施",',sourceId='metadata:'+projectId,sourceHash=digest('原始登记文本')
const fact={kind:'fact',text:'业主登记为公共设施。',evidenceIndexes:[0],assumptions:[]}
const value={finding:{taskId:task.id,skillIds:['C01.01'],status:'supported',answer:'业主登记为公共设施。',conclusions:[fact],gaps:[]},materials:[]}
const dossier={projectId,snapshotHash:'b'.repeat(64),records:[{recordId:'rec',status:'active',informationClass:'user_statement',
 evidence:{sourceId,sourceHash,sourceKind:'metadata',quote,startLine:3,endLine:3}}]}
const input={task,baseEvidence:[],materials:[],materialReads:[],webReads:[],dossier}
const metadata={materialId:sourceId,quote,startLine:3,endLine:3,summary:'业主登记的对象类型。'}

test('登记引文逐字匹配本项目冻结总档的身份、哈希和行号，并保留用户陈述的性质',()=>{
 const raw=JSON.stringify({...value,materials:[metadata]})
 const card=sections.sectionCandidate(raw,input)
 assert.deepEqual(card.finding.conclusions,[fact])
 assert.equal(card.evidence[0].kind,'project_record')
 assert.equal(card.evidence[0].sourceId,sourceId)
 assert.equal(card.evidence[0].contentHash,sourceHash)
 assert.equal(card.evidence[0].informationClass,'user_statement')
 assert.equal(card.evidence[0].materialId,undefined)
 for(const change of [v=>v.dossier.projectId=randomUUID(),v=>v.dossier.records[0].evidence.startLine=2,
   v=>v.dossier.records[0].evidence.quote='另一条原文',v=>v.dossier.records[0].status='superseded',
   v=>v.dossier.records[0].evidence.sourceHash='bad']){const other=structuredClone(input);change(other);assert.throws(()=>sections.sectionCandidate(raw,other))}
})

test('可证明的 material:UUID 形式仍核对本次文件的哈希、读取页行和原文',()=>{
 const id=randomUUID(),filename='业主要求.txt',path='原始资料/'+id+'/'+filename
 const material={kind:'material',sourceId:id,sha256:digest(quote),name:filename,path}
 const read={kind:'text',status:'ok',sourceRelativePath:path,contentHash:material.sha256,startLine:3,endLine:3,text:quote}
 const raw=JSON.stringify({...value,materials:[{...metadata,materialId:'material:'+id}]})
 const params={...input,materials:[material],materialReads:[read]}
 assert.equal(sections.sectionCandidate(raw,params).evidence[0].materialId,id)
 assert.throws(()=>sections.sectionCandidate(raw,{...params,materialReads:[{...read,contentHash:digest('其他文件')}]}))
 assert.throws(()=>sections.sectionCandidate(raw.replace('material:'+id,filename),params))
})

test('返修只允许选择原结论和分配原有前提，不改写结论文字、数值、身份或原编号',()=>{
 const source=structuredClone(value),assumption='启用率仅为测算情景。'
 source.finding.conclusions=Array.from({length:10},(_,i)=>({...fact,kind:i===7?'proposal':'fact',text:'原判断 '+(i+1)}))
 source.finding.assumptions=[assumption]
 const raw=JSON.stringify(source)
 assert.equal(typeof sections.sectionFieldRepair,'function')
 const spec=sections.sectionFieldRepair(raw)
 const allFacts=structuredClone(source);allFacts.finding.conclusions=allFacts.finding.conclusions.map(c=>({...c,kind:'fact'}))
 assert.equal(sections.sectionFieldRepair(JSON.stringify(allFacts)),null,'没有可归属前提的判断时应保留真实阻碍')
 const patch={taskId:task.id,responseHash:digest(raw),keepConclusions:[0,1,2,3,6,7,8,9],assumptionTargets:[[7]],reason:'保留本节可以核查的原判断。'}
 const out=sections.applySectionFieldRepair(raw,spec,JSON.stringify(patch))
 assert.deepEqual(out.finding.conclusions.map(c=>c.text),['原判断 1','原判断 2','原判断 3','原判断 4','原判断 7','原判断 8','原判断 9','原判断 10'])
 assert.deepEqual(out.finding.conclusions[5].assumptions,[assumption])
 assert.equal(out.finding.assumptions,undefined)
 assert.deepEqual(out.materials,source.materials)
 for(const change of [{responseHash:'x'.repeat(64)},{taskId:'outline-02-1'},{keepConclusions:[0,0,7]},
  {keepConclusions:[7,1]},{assumptionTargets:[[0]]},{assumptionTargets:[[]]},{answer:'改为31.7元'},{assumptionTargets:[[5]]}]){
  assert.throws(()=>sections.applySectionFieldRepair(raw,spec,JSON.stringify({...patch,...change})))
 }
 assert.equal(sections.sectionFieldRepair(JSON.stringify({...value,unclaimed:'未知业务字段'})),null)
})

const dbTest=(name,fn)=>test(name,{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},fn)
test('最后一份研究额度只面向可验证的字段选择错误，程序只列约束，不提供替代选项',()=>{
 const origin=structuredClone(value);origin.finding.conclusions=Array.from({length:10},(_,i)=>({...fact,kind:i>5?'inference':'fact',text:'原判断'+i}))
 origin.finding.assumptions=['原前提'];const raw=JSON.stringify(origin),spec=sections.sectionFieldRepair(raw)
 const base={taskId:task.id,responseHash:spec.responseHash,reason:'已经按原件复核。'}
 const wrong={...base,keepConclusions:[0,1,2,3,5,6,7,8,9,10],assumptionTargets:[10]}
 const invalid='先核对了原件。\n```json\n'+JSON.stringify(wrong)+'\n```\n说明：拟保留8项。'
 assert.equal(typeof sections.fieldChoiceViolations,'function')
 assert.deepEqual(sections.fieldChoiceViolations(raw,spec,invalid),['keep_count','index_range','assumption_groups'])
 const valid={...base,keepConclusions:[0,1,2,3,4,5,6,7],assumptionTargets:[[7]]}
 assert.deepEqual(sections.readSectionFieldChoiceReply(JSON.stringify({...base,decision:'defer'}),spec),base)
 assert.throws(()=>sections.readSectionFieldChoiceReply(JSON.stringify({...valid,decision:'defer'}),spec))
 for(const data of [JSON.stringify(valid),'说明。\n```json\n'+JSON.stringify(valid)+'\n```\n见以上说明。',
  JSON.stringify(base),JSON.stringify({...wrong,responseHash:'f'.repeat(64)}),JSON.stringify({...wrong,taskId:'outline-02-1'}),
  JSON.stringify({...wrong,other:'需要另写一套投资判断'}),invalid+'\n```json\n'+JSON.stringify(wrong)+'\n```','任意自由文字']){
  assert.equal(sections.fieldChoiceViolations(raw,spec,data),null)
 }
})
test('单一终稿 JSON 支持受限的嵌套选择，冲突、多个候选、重复键和错误回显均拒绝',()=>{
 const origin=structuredClone(value);origin.finding.conclusions=Array.from({length:9},(_,i)=>({...fact,text:'原文'+i}))
 const raw=JSON.stringify(origin),spec=sections.sectionFieldRepair(raw),ids=[0,1,2,3,4,5,6,8]
 const inner={...spec,keepConclusions:ids},outer={taskId:task.id,responseHash:spec.responseHash,reason:'按原依据选取',fieldRepair:inner}
 const apply=text=>sections.applySectionFieldRepair(raw,spec,text)
 for(const text of [JSON.stringify(outer),'核对了引文 [3] 和 [4]。\n```json\n'+JSON.stringify(outer)+'\n```','核对了引文 [3]。\n'+JSON.stringify(outer)])
  assert.deepEqual(apply(text).finding.conclusions.map(c=>c.text),ids.map(i=>'原文'+i))
 for(const text of [JSON.stringify({...outer,keepConclusions:[0,1,2,3,4,5,6,7]}),JSON.stringify({...outer,fieldRepair:{...inner,keepCount:7}}),
  JSON.stringify({...outer,fieldRepair:{...inner,responseHash:'f'.repeat(64)}}),JSON.stringify({...outer,fieldRepair:{...inner,unknown:'意见'}}),
  JSON.stringify(outer)+'\n'+JSON.stringify(outer),'{}\n```json\n'+JSON.stringify(outer)+'\n```',JSON.stringify(outer).replace('"keepCount":8','"keepCount":7,"keepCount":8')]){
  assert.throws(()=>apply(text))
 }
})
test('字段返修的单文档 YAML 必须逐字重复全部前提及其归属，标签、别名、重复键、多文档、自由业务字段拒绝',()=>{
 const origin=structuredClone(value);origin.finding.conclusions[0].kind='proposal';origin.finding.assumptions=['待现场核实。','边界需复测。']
 const raw=JSON.stringify(origin),spec=sections.sectionFieldRepair(raw)
 const yaml='taskId: '+task.id+'\nresponseHash: '+spec.responseHash+'\nreason: 适用于原建议。\nfieldRepair:\n  cardAssumptions:\n    - text: 待现场核实。\n      assumptionTargets: [0]\n    - text: 边界需复测。\n      assumptionTargets: [0]'
 const apply=text=>sections.applySectionFieldRepair(raw,spec,text)
 assert.deepEqual(apply(yaml).finding.conclusions[0].assumptions,origin.finding.assumptions)
 assert.deepEqual(apply('核实原件 [2]。\n```yaml\n'+yaml+'\n```').finding.conclusions[0].assumptions,origin.finding.assumptions)
 assert.deepEqual(apply(yaml.replaceAll('- text:','- assumption:')).finding.conclusions[0].assumptions,origin.finding.assumptions)
 for(const text of [yaml.replace('需复测。','已核实。'),yaml.replace('待现场核实。','边界需复测。'),yaml.replace('reason:','reason: !!str'),
  yaml.replace('reason:','reason: &alias'),yaml.replace('[0]','*other'),yaml+'\n---\nreason: 另一份',yaml+'\nreason: 再次',
  yaml.replace('fieldRepair:','unknown: 不应修改\nfieldRepair:'),yaml.replace('[0]','[9]')])assert.throws(()=>apply(text))
})

test('最后的专业决定按原序号只可下调为推断或明确补件/未采用，保留原文、数值、前提、引文和其他条目',()=>{
 const original=structuredClone(value)
 original.finding.conclusions=[fact,{...fact,text:'已有条件下可提供18处。',assumptions:['点位仅来自示意图。']},{...fact,text:'材料记载11处。',assumptions:['需核对现行边界。']}]
 const basis={schemaVersion:'pre-design.section-qualification.v1',taskId:task.id,sourceResponseHash:'a'.repeat(64),fieldResponseHash:'b'.repeat(64),
  retainedOriginalIndexes:[1,3,7],candidate:original}
 assert.equal(typeof sections.applySectionQualification,'function')
 const decisions=[{originalIndex:3,decision:'conditional_inference',reason:'数量仅适用于示意边界。'},{originalIndex:7,decision:'conditional_inference',reason:'边界仍待核实。'}]
 const checked=sections.applySectionQualification(basis,decisions)
 assert.equal(checked.finding.status,'conditional')
 assert.deepEqual(checked.finding.conclusions,original.finding.conclusions.map((c,i)=>i?{...c,kind:'inference'}:c))
 assert.equal(checked.finding.answer,original.finding.answer)
 for(const issue of ['need_evidence','not_adopted']){
  const rejected=sections.applySectionQualification(basis,[decisions[0],{...decisions[1],decision:issue}])
  assert.equal(rejected.finding.status,'insufficient')
  assert.equal(rejected.finding.conclusions.length,2)
  assert.match(rejected.finding.answer,/边界仍待核实/)
  assert.ok(!rejected.finding.answer.includes('11处'))
 }
 assert.equal(original.finding.conclusions[1].kind,'fact')
 for(const wrong of [decisions.slice(0,1),[decisions[1],decisions[0]],[decisions[0],decisions[0]],
  [{...decisions[0],decision:'fact'},decisions[1]],[{...decisions[0],newValue:19},decisions[1]],[{...decisions[0],originalIndex:1},decisions[1]]]){
   assert.throws(()=>sections.applySectionQualification(basis,wrong))
 }
})
dbTest('卡级假设返修保留全部结论，独立审核真实执行并保留两份会话及原始错误',async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),name:'字段修复样本',owner_id:'staff'},policy={revision:7}
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 const store=await createSectionAgentStore(env.db)
 const outline={version:1,draft:{conditions:[],chapters:[{id:'01'}],evidence:[{kind:'content',materialId:'known',quote:'原文',locator:'第1行'}]}}
 const plan={tasks:[task],skillCatalog:[]},job={id:randomUUID(),policy_snapshot:policy,payload:{researchPlan:plan,inputFingerprint:'confirmed'}}
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[job.id,project.id])
 const transcripts=new Map(),calls=[];let rejectPatch=false,finalMode='invalid'
 const workers={async runSectionAgent(_p,{role,attemptId,prompt}){
  const data=JSON.parse(prompt.split('任务数据：').at(-1)),repair=data.fieldRepair
  calls.push(data.fieldChoiceCorrection?'final-choice':repair?'repair':role)
  const original=structuredClone(value);original.finding.conclusions=Array.from({length:9},(_,i)=>({...fact,kind:i===8?'inference':fact.kind,text:'原判断 '+i}));original.finding.assumptions=['该推断依赖现场核验。']
  const output=role==='review'?{taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}:
   data.fieldChoiceCorrection&&finalMode==='defer'?{taskId:task.id,responseHash:repair.responseHash,reason:'不能根据现有记录删去任何一条原判断。'}:
   repair?{taskId:task.id,responseHash:repair.responseHash,assumptionTargets:rejectPatch&&(!data.fieldChoiceCorrection||finalMode!=='valid')?[[0,0]]:[[8]],reason:'第9条保留现场核验条件。'}:original
  const execution={scope:'section-agent',role,attemptId,sessionId:'section-'+role+'-'+attemptId,requestedPolicyRevision:7,actualRoute:{provider:'test',model:'text'},outcome:'completed',parent:{requests:[{}]}}
  const result={execution,response:JSON.stringify(output),prompt,materialReads:[],webReads:[]}
  transcripts.set(attemptId,result);return result
 },async replaySectionAttempt(p,{attemptId,expectedExecution}){
  const r=transcripts.get(attemptId);const {fieldRepair,...native}=expectedExecution;assert.deepEqual(r.execution,native)
  return {...r,proof:{projectId:p.id,attemptId,role:'research',sessionId:r.execution.sessionId,policyRevision:7,transcriptHash:'f'.repeat(64),responseHash:digest(r.response),promptHash:digest(r.prompt)}}
 }}
 const result=await sections.runSectionAgents({store,workers,project,outline,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.equal(result.status.status,'completed');assert.deepEqual(calls,['research','repair','review'])
 assert.equal(result.handoff.findings[0].conclusions.length,9)
 const {rows}=await env.db.query('SELECT state,receipt,failure FROM pd_section_agent_attempts WHERE job_id=$1 ORDER BY started_at',[job.id])
 assert.equal(rows[0].state,'failed');assert.equal(rows[0].failure.code,'SECTION_INVALID')
 assert.equal(rows[1].receipt.fieldRepair.sourceAttemptId,rows[0].receipt.attemptId)
 assert.deepEqual(rows[1].receipt.fieldRepair.patch.assumptionTargets,[[8]])
 assert.notEqual(rows[1].receipt.attemptId,rows[0].receipt.attemptId)
 rejectPatch=true
 for(const action of ['invalid','valid','defer']){
 finalMode=action;calls.length=0
 const badJob={...job,id:randomUUID(),payload:{...job.payload,inputFingerprint:'different-'+action}}
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[badJob.id,project.id])
 const failed=await sections.runSectionAgents({store,workers,project,outline,job:badJob,materials:[],dossierText:'',signal:new AbortController().signal,
  stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.deepEqual(calls,action==='valid'?['research','repair','final-choice','review']:['research','repair','final-choice'])
 if(action==='valid')assert.equal(failed.status.status,'completed')
 else{
  assert.equal(failed.status.sections[0].blockKind,action==='invalid'?'execution':'professional_defer')
  assert.equal(failed.status.sections[0].finding,undefined)
 }
 const bad=await env.db.query('select state,receipt from pd_section_agent_attempts where job_id=$1 order by started_at',[badJob.id])
 assert.equal(bad.rows[1].state,'failed')
 assert.equal(bad.rows[1].receipt.fieldRepair.sourceAttemptId,bad.rows[0].receipt.attemptId)
 const decision=bad.rows[2].receipt.fieldChoiceCorrection
 assert.equal(decision.sourceAttemptId,bad.rows[0].receipt.attemptId)
 assert.equal(decision.rejectedChoice.sourceAttemptId,bad.rows[1].receipt.attemptId)
 assert.equal(decision.constraintsHash,digest(decision.fieldRepair))
 assert.deepEqual(decision.violations,['retained_nonfact_targets'])
 assert.equal(bad.rows[2].state,action==='valid'?'saved':'failed')
 }
})

dbTest('显式跨解析器版本回放只承接完整同源失败；业务输入变动拒绝，恢复有效候选不新增研究调用',async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),name:'冻结资料恢复',owner_id:'owner'},policy={revision:1}
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 const store=await createSectionAgentStore(env.db),oldContract='a'.repeat(64)
 const outline={version:1,draft:{conditions:[],chapters:[{id:'01'}],evidence:[{kind:'content',materialId:'known',quote:'项目原文',locator:'第1行'}]}}
 const plan={tasks:[task],skillCatalog:[]},tasks=sections.buildSectionTasks(plan,outline)
 const job={id:randomUUID(),policy_snapshot:policy,payload:{researchPlan:plan,inputFingerprint:'confirmed'}}
 const newJob=async()=>{const id=randomUUID();await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[id,project.id]);return id}
 const oldJob=await newJob(),params={projectId:project.id,ownerId:project.owner_id,outlineVersion:1,policyRevision:1,tasks}
 await store.open({...params,jobId:oldJob,inputHash:sections.sectionInputHash(job,oldContract)})
 const prior=await store.claim(oldJob)
 const sessionId='section-research-'+prior.attemptId
 const execution={scope:'section-agent',role:'research',attemptId:prior.attemptId,sessionId,requestedPolicyRevision:1,actualRoute:{provider:'test',model:'t'},outcome:'completed',parent:{requests:[{}]}}
 await store.failAttempt(oldJob,prior.attemptId,{code:'DOSSIER_SOURCE',message:'原检查拒收',uncertain:false},execution)
 await env.db.query("UPDATE jobs SET status='failed' WHERE id=$1",[oldJob])
 const oldDossier='【服务器冻结的项目总档资料包】\n'+JSON.stringify({taskId:oldJob,snapshotHash:'frozen',records:[]})+'\n冻结说明'
 const makePrompt=text=>sections.sectionPrompt(prior,project,outline,job,[],{baseEvidence:outline.draft.evidence,upstream:[]},text,false)
 const oldPrompt=makePrompt(oldDossier),raw=JSON.stringify(value),calls=[]
 const workers={async replaySectionAttempt(){
  return {prompt:oldPrompt,response:raw,execution,proof:{projectId:project.id,attemptId:prior.attemptId,role:'research',sessionId,policyRevision:1,transcriptHash:'f'.repeat(64),promptHash:digest(oldPrompt),responseHash:digest(raw)}}
 },async runSectionAgent(_p,{role,prompt,attemptId}){calls.push(role);const data=JSON.parse(prompt.split('任务数据：').at(-1))
  return {response:JSON.stringify({taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}),
   execution:{...execution,role,attemptId,sessionId:'section-review-'+attemptId}}}}
 job.id=await newJob();job.payload.sectionRecovery={jobId:oldJob,contractHash:oldContract}
 const options={store,workers,project,outline,job,materials:[],dossierText:oldDossier.replace(oldJob,job.id),signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}}
 const changed={...job,id:await newJob(),payload:{...job.payload,text:'改过的要求'}}
 await assert.rejects(sections.runSectionAgents({...options,job:changed}),{code:'SECTION_RESUME_MISMATCH'})
 const result=await sections.runSectionAgents(options)
 assert.equal(result.status.status,'completed');assert.deepEqual(calls,['review'])
 const {rows:[saved]}=await env.db.query("SELECT receipt FROM pd_section_agent_attempts WHERE job_id=$1 AND role='research'",[job.id])
 assert.equal(saved.receipt.scope,'section-replay');assert.equal(saved.receipt.sourceAttemptId,prior.attemptId)
 assert.equal(saved.receipt.parent,undefined)
})

dbTest('旧版已付字段会话与原答均可回查时，只复核选项；篡改原答或第二份证据会阻断且无第三次字段调用',async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db);const store=await createSectionAgentStore(env.db)
 const project={id:randomUUID(),name:'双回执',owner_id:'tester'},outline={version:1,draft:{conditions:[],chapters:[{id:'01'}],evidence:[{kind:'content',materialId:'one',quote:'项目资料。'}]}}
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 const addJob=async()=>{const id=randomUUID();await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[id,project.id]);return id}
 for(const mode of ['valid','corrupt','semantic','budget','missing','other-error','choice','choice-budget','choice-other-error','choice-unknown']){
  const corrupt=mode==='corrupt',semantic=['semantic','budget','missing','other-error'].includes(mode)
  const secondChoice=mode.startsWith('choice')
  const plan={tasks:[task],skillCatalog:[]},old=await addJob(),job={id:await addJob(),policy_snapshot:{revision:2},payload:{researchPlan:plan,inputFingerprint:mode,sectionRecovery:{jobId:old,contractHash:'c'.repeat(64)}}}
  const [spec]=sections.buildSectionTasks(plan,outline),parent={projectId:project.id,ownerId:project.owner_id,outlineVersion:1,policyRevision:2,tasks:[spec]}
  await store.open({...parent,jobId:old,inputHash:sections.sectionInputHash(job,job.payload.sectionRecovery.contractHash)})
  const orig=await store.claim(old),originalValue=structuredClone(value);originalValue.finding.conclusions=Array.from({length:9},(_,i)=>({...fact,text:'原意见 '+i}))
  if(semantic)originalValue.finding.conclusions[3].assumptions=['示意数量待现场核实。']
  if(['other-error','choice-other-error'].includes(mode))originalValue.finding.conclusions[1].evidenceIndexes=[99]
  const raw=JSON.stringify(originalValue),constraint=sections.sectionFieldRepair(raw),context={upstream:[],baseEvidence:outline.draft.evidence}
  const originalPrompt=sections.sectionPrompt(orig,project,outline,job,[],context,'',false)
  const execute=id=>({scope:'section-agent',role:'research',attemptId:id,sessionId:'section-research-'+id,requestedPolicyRevision:2,outcome:'completed',actualRoute:{provider:'test',model:'text'},parent:{requests:[{}]}})
  const originalError='逐节回复字段不符合约定：finding.conclusions'
  await store.failAttempt(old,orig.attemptId,{code:'SECTION_INVALID',message:originalError,uncertain:false,repairable:true,responseHash:digest(raw),promptHash:digest(originalPrompt)},execute(orig.attemptId))
  const paid=await store.claim(old),ids=[0,1,2,3,5,6,7,8]
  const paidRaw=JSON.stringify({taskId:mode==='choice-unknown'?'outline-04-1':task.id,responseHash:constraint.responseHash,reason:'仅留直接有关的八条。',fieldRepair:{keepConclusions:secondChoice?[0,2,5,9]:ids}})
  const paidPrompt='原字段修复\n任务数据：'+JSON.stringify({task:{id:task.id,title:task.title},fieldRepair:constraint,error:originalError,
   original:corrupt?{...originalValue,extra:'被替换的源答'}:originalValue,evidence:outline.draft.evidence.map((e,index)=>({index,...e})),approvedDependencies:[]})
  await store.failAttempt(old,paid.attemptId,{code:'SECTION_INVALID',message:'旧版字段结构拒收',uncertain:false},execute(paid.attemptId))
  if(mode==='budget'||mode==='choice-budget')await env.db.query('update pd_section_agent_tasks set research_count=3 where job_id=$1',[old])
  await env.db.query("UPDATE jobs SET status='failed' WHERE id=$1",[old])
  const calls=[],read=[]
  const workers={async replaySectionAttempt(_project,{attemptId}){
   read.push(attemptId);const prompt=attemptId===paid.attemptId?paidPrompt:originalPrompt,response=attemptId===paid.attemptId?paidRaw:raw
   return {prompt,response,execution:execute(attemptId),proof:{projectId:project.id,attemptId,role:'research',sessionId:'section-research-'+attemptId,policyRevision:2,transcriptHash:'f'.repeat(64),promptHash:digest(prompt),responseHash:digest(response)}}
  },async runSectionAgent(_p,{role,attemptId,prompt}){
   calls.push(role);const data=JSON.parse(prompt.split('任务数据：').at(-1))
   const response=data.fieldChoiceCorrection?{taskId:task.id,responseHash:constraint.responseHash,keepConclusions:ids,reason:'针对本节原文作出独立选择。'}:
    role==='research'?{taskId:task.id,qualificationHash:data.qualificationHash,decisions:[{originalIndex:3,decision:mode==='missing'?'need_evidence':'conditional_inference',reason:'需按实测核对原图。'}]}:
    {taskId:task.id,candidateHash:data.candidateHash,decision:mode==='missing'?'blocked':'pass',issues:mode==='missing'?['本节要求的现场核对依据仍缺失。']:[]}
   if(role==='review'&&semantic)assert.equal(data.qualification.originalClaims[0].evidence[0].quote,'项目资料。')
   return {response:JSON.stringify(response),execution:{...execute(attemptId),role,sessionId:'section-'+role+'-'+attemptId}}
  }}
  const result=await sections.runSectionAgents({store,workers,project,outline,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
  assert.deepEqual(read,[orig.attemptId,paid.attemptId])
  assert.deepEqual(calls,['semantic','missing','choice'].includes(mode)?['research','review']:mode==='valid'?['review']:[])
  assert.equal(result.status.status,['valid','semantic','choice'].includes(mode)?'completed':'blocked')
  if(mode==='choice'){
   const {rows:[paidChoice]}=await env.db.query("select receipt from pd_section_agent_attempts where job_id=$1 and role='research'",[job.id])
   assert.deepEqual(paidChoice.receipt.fieldChoiceCorrection.violations,['keep_count','index_range'])
   assert.equal(paidChoice.receipt.fieldChoiceCorrection.rejectedChoice.sourceAttemptId,paid.attemptId)
  }
  if(mode==='missing')assert.equal(result.status.sections[0].blockKind,'review')
  if(mode==='semantic'){
   const {rows:[record]}=await env.db.query("select receipt,result from pd_section_agent_attempts where job_id=$1 and role='research'",[job.id])
   const trace=record.receipt.semanticRepair
   assert.equal(record.receipt.scope,'section-agent');assert.equal(trace.qualificationHash,digest(trace.basis))
   assert.equal(trace.replayedRepair.sourceAttemptId,paid.attemptId);assert.equal(trace.sourceAttemptId,orig.attemptId)
   assert.equal(trace.qualifiedInputHash,digest(sections.applySectionQualification(trace.basis,trace.decisions)))
   assert.deepEqual(record.result.qualification.decisions,trace.decisions)
   assert.equal(result.handoff.findings[0].status,'conditional')
  }else if(mode==='valid'){
   const {rows:[record]}=await env.db.query("select receipt from pd_section_agent_attempts where job_id=$1 and role='research'",[job.id])
   assert.equal(record.receipt.sourceAttemptId,orig.attemptId)
   assert.equal(record.receipt.replayedRepair.sourceAttemptId,paid.attemptId)
   assert.deepEqual(record.receipt.replayedRepair.patch.keepConclusions,ids)
  }
 }
})

dbTest('完整请求含语法错误时由模型按同一任务重新交卡并独立审核，原答保持失败',async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),name:'研究提交格式',owner_id:'owner'},id=randomUUID()
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[id,project.id])
 const store=await createSectionAgentStore(env.db)
 const outline={version:1,draft:{conditions:[],chapters:[{id:'01'}],evidence:[{kind:'content',materialId:'known',quote:'项目原文',locator:'第1行'}]}}
 const job={id,policy_snapshot:{revision:1},payload:{researchPlan:{tasks:[task],skillCatalog:[]},inputFingerprint:'frozen'}}
 const calls=[],original=JSON.stringify(value)+'}',workers={
  async runSectionAgent(p,{role,prompt,attemptId}){
   const data=JSON.parse(prompt.split('任务数据：').at(-1)),sessionId='section-'+role+'-'+attemptId
   const execution={scope:'section-agent',role,attemptId,sessionId,requestedPolicyRevision:1,actualRoute:{provider:'test',model:'a'},outcome:'completed',parent:{requests:[{sessionId}]}}
   const response=role==='review'?JSON.stringify({taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}):calls.length?JSON.stringify(value):original
   calls.push({role,prompt,response,execution});return {execution,response,materialReads:[],webReads:[]}
  },async replaySectionAttempt(p,{attemptId}){
   const first=calls[0];assert.equal(attemptId,first.execution.attemptId)
   return {...first,proof:{projectId:p.id,attemptId,role:'research',policyRevision:1,sessionId:first.execution.sessionId,
    promptHash:digest(first.prompt),responseHash:digest(first.response),transcriptHash:'d'.repeat(64)}}
  }}
 const result=await sections.runSectionAgents({store,workers,project,outline,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.equal(result.status.counts.approved,1,JSON.stringify((await env.db.query('select state,failure from pd_section_agent_attempts where job_id=$1',[id])).rows))
 assert.deepEqual(calls.map(c=>c.role),['research','research','review'])
 assert.equal(calls[1].prompt,sections.sectionSyntaxRetryPrompt(calls[0].prompt))
 const {rows}=await env.db.query('SELECT state,receipt,result FROM pd_section_agent_attempts WHERE job_id=$1 AND role=$2 ORDER BY started_at',[id,'research'])
 assert.equal(rows[0].state,'failed');assert.equal(rows[0].result,null)
 assert.equal(rows[1].receipt.formatRetry.sourceAttemptId,rows[0].receipt.attemptId)
 assert.equal(rows[1].receipt.formatRetry.responseHash,digest(calls[1].response))
 assert.notEqual(rows[0].receipt.sessionId,rows[1].receipt.sessionId)
 assert.equal(rows[1].result.finding.answer,value.finding.answer)
 assert.equal(sections.sectionSyntaxRetryAllowed('已读取前章。\n\x60\x60\x60json\n{"finding":{"taskId":"outline-11-1","answer":"未完成'),true)
 assert.equal(sections.sectionSyntaxRetryAllowed('资料不足，建议暂缓。'),false)
 assert.equal(sections.sectionSyntaxRetryAllowed('下面提交研究卡。\n\x60\x60\x60json\n{"finding":}\n\x60\x60\x60'),true)
 assert.equal(sections.sectionSyntaxRetryAllowed(JSON.stringify({other:'bad schema'})),false)
})

dbTest('引文不合规时由专业模型逐条复核旧候选，保留十八条经过审核的结论',async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const project={id:randomUUID(),name:'研究来源核对',owner_id:'owner'},id=randomUUID()
 await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project.id,project.name])
 await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'workflow','running')",[id,project.id])
 const store=await createSectionAgentStore(env.db),calls=[]
 const outline={version:1,draft:{conditions:[],chapters:[{id:'01'}],evidence:[{kind:'content',materialId:'known',quote:'项目原文',locator:'第1行'}]}}
 const job={id,policy_snapshot:{revision:1},payload:{researchPlan:{tasks:[task],skillCatalog:[]},inputFingerprint:'frozen'}}
 const full={...value,finding:{...value.finding,conclusions:Array.from({length:18},(_,i)=>({...fact,text:'结论 '+(i+1)}))}}
 const invalid={...full,materials:[{materialId:'other-source',quote:'未经核对的内容',summary:'登记'}]}
 const workers={
  async runSectionAgent(_p,{role,prompt,attemptId}){
   const data=JSON.parse(prompt.split('任务数据：').at(-1)),sessionId='section-'+role+'-'+attemptId
   const execution={scope:'section-agent',role,attemptId,sessionId,requestedPolicyRevision:1,actualRoute:{provider:'test',model:'a'},outcome:'completed',parent:{requests:[{sessionId}]}}
   const response=role==='review'?JSON.stringify({taskId:task.id,candidateHash:data.candidateHash,decision:'pass',issues:[]}):
     JSON.stringify(calls.length?full:invalid)
   calls.push({role,prompt,response,execution,materialReads:[],webReads:[]});return calls.at(-1)
  },async replaySectionAttempt(p,{attemptId}){
   const first=calls[0];assert.equal(attemptId,first.execution.attemptId)
   return {...first,proof:{projectId:p.id,attemptId,role:'research',policyRevision:1,sessionId:first.execution.sessionId,
    promptHash:digest(first.prompt),responseHash:digest(first.response),transcriptHash:'d'.repeat(64)}}
  }}
 const result=await sections.runSectionAgents({store,workers,project,outline,job,materials:[],dossierText:'',signal:new AbortController().signal,stillCurrent:async()=>{},changed:async()=>{},activity:()=>{}})
 assert.equal(result.status.counts.approved,1)
 assert.deepEqual(calls.map(c=>c.role),['research','research','review'])
 assert.match(calls[1].prompt,/18 条判断/)
 assert.deepEqual(result.handoff.findings[0].conclusions,full.finding.conclusions)
 const {rows:[r]}=await env.db.query("SELECT receipt FROM pd_section_agent_attempts WHERE job_id=$1 AND receipt?'formatRetry'",[id])
 assert.equal(r.receipt.formatRetry.originalCount,18)
 assert.equal(r.receipt.formatRetry.sourceAttemptId,calls[0].execution.attemptId)
 assert.equal(r.receipt.formatRetry.reason,'grounding')
})
