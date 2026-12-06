import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { createOutlineStore } from '../src/outline-store.mjs'
import { outlineInputHash } from '../src/outline-contract.mjs'
import { verifiedPolicySources, verifiedPublicSources } from '../src/policy-evidence.mjs'
import { createWorkflowStore } from '../src/workflow-store.mjs'
import { draft } from './fixtures/outline.mjs'
import { createBaseTables, createTestDb } from './support/dossier-db.mjs'

const pgTest = (name, fn) => test(name, { skip: !process.env.PRE_DOSSIER_TEST_DATABASE }, fn)
const publicUrl = 'https://www.gooood.cn/verified-riverside.htm'
const excerpt = '市民通过旧码头进入沿河慢行步道，沿线设有连续的树荫。'
const policyUrl = 'https://www.gov.cn/zhengce/verified-river.html'
const policyQuote = '规划规定沿河两岸应当维持连续完整的防护林带。'
const lead = '旧码头是沿河步道的入口。'
const read = (url, quote) => {
  const text = quote + '\n完整的原始网页，包含独立的审计标记。'
  return { url, text, contentHash: createHash('sha256').update(text).digest('hex'), retrievedAt: '2026-11-01T00:00:00Z' }
}
const source = (url, quote) => ({ url, quote, title: url === publicUrl ? '滨水步道建成实录' : '河岸防护规定', publisher: '原发布单位',
  publishedDate: '2026年', scope: '河岸区域', summary: quote, status: '原文已核对' })
function page(id, heading, sectionText, paragraph, point, indexes) {
  return { id, heading, sectionText, sectionEvidenceIndexes: indexes,
    items: [{ title: heading, paragraphs: [paragraph], points: [point], presentation: { layout:'points', note:'展示对应要点。' }, evidenceIndexes:indexes }],
    internalNotes: [] }
}

async function fixture(t, { chapter = '01', policy = true, acquireWebFigure } = {}) {
  const env = await createTestDb()
  t.after(env.close)
  assert.equal(env.engine, 'postgresql')
  const db = env.db
  await createBaseTables(db)
  await createOutlineStore(db)
  const store = await createWorkflowStore(db, { acquireWebFigure })
  const p = { id:randomUUID(), name:'步道研究隔离测试', metadata:{} }, materialId = randomUUID()
  await db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[p.id,p.name,p.metadata])
  await db.query('INSERT INTO materials(id,project_id,filename,relative_path,path,sha256) VALUES($1,$2,$3,$3,$4,$5)',
    [materialId,p.id,'任务书.txt','/tmp/isolated/task.txt','a'.repeat(64)])
  const {rows:files} = await db.query('SELECT * FROM materials WHERE project_id=$1 ORDER BY id',[p.id])
  const hash = outlineInputHash(p,files), data = draft(materialId)
  data.questions = []
  data.chapters.find(c=>c.id===chapter).tasks = ['河岸入口', policy ? '政策背景' : '沿河林带']
  const outline = { version:1, confirmedAt:'2026-11-01T00:00:00Z', status:'confirmed', inputHash:hash, currentInputHash:hash,
    flow:[chapter], draft:data, waivers:[], retainedWaivers:[] }
  await db.query('INSERT INTO outline_versions(project_id,version,input_hash,draft,confirmed_at,flow) VALUES($1,1,$2,$3,now(),$4)',
    [p.id,hash,data,JSON.stringify(outline.flow)])
  async function makeJob(changes) {
    const body = {outlineVersion:1,...changes}, payload = {...body,...await store.prepare(p,outline,body)}
    const id=randomUUID()
    await db.query("INSERT INTO jobs(id,project_id,kind,status,payload) VALUES($1,$2,'workflow','running',$3)",[id,p.id,payload])
    return {id,payload}
  }
  const job = await makeJob({researchMatrix:true})
  const web = read(publicUrl,excerpt), policyRead = read(policyUrl,policyQuote)
  const [published] = verifiedPublicSources([{...source(publicUrl,excerpt),topic:'benchmark'}],[web])
  const [official] = verifiedPolicySources([source(policyUrl,policyQuote)],[policyRead])
  const local = {...data.evidence[0],locator:'第2行',quote:'仓库入口紧邻旧码头。',summary:'入口关系',startLine:2,endLine:2}
  const extra = policy ? [official,published,local] : [published,local]
  const firstIndexes = policy ? [2,3] : [1,2], secondIndexes = policy ? [1] : [2]
  const findings = job.payload.researchPlan.tasks.map((task,index)=>({
    taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',answer:index ? '岸线保留连续林带。' : '已审核的旧码头入口判断。',
    conclusions:[{kind:'fact',text:index ? policyQuote : excerpt,evidenceIndexes:index ? secondIndexes : firstIndexes,assumptions:[]}],gaps:[],
  }))
  job.sectionHandoff = {runJobId:randomUUID(),findings,evidence:extra,webReads:[web,policyRead]}
  Object.assign(job.payload,{policyResearch:policy,publicResearch:true,publicEvidence:policy?[official]:[]})
  const first = page(`outline-${chapter}-1`,'旧码头入口','仓库与码头之间有步行联系。',lead,'沿河树荫连接多个入口。',firstIndexes)
  first.items[0].figure = {source:'web',publicationUrl:publicUrl,evidenceExcerpt:excerpt,caption:'旧码头与沿河步道'}
  const second = page(`outline-${chapter}-2`,policy?'河岸防护政策':'沿河林带','河岸两侧保留连续的生态空间。','河岸林带连续分布。','沿河防护空间连贯。',secondIndexes)
  const writing = {reportTitle:'河岸入口与连续林带',blocks:[first,second]}
  return {db,p,outline,job,store,makeJob,writing,local}
}

pgTest('正式写作沿用逐节审核、全局证据和原图收执，在事务中保留研究来源', async t => {
  const {store,p,outline,job,writing} = await fixture(t)
  const prompt = await store.prompt(p,outline,job)
  assert.match(prompt,/已审核的旧码头入口判断/)
  assert.doesNotMatch(prompt,/本轮研究编排（程序冻结|只返回一次总JSON|完整的原始网页，包含独立的审计标记/)
  const input = JSON.parse(prompt.split('任务数据：').at(-1))
  assert.deepEqual(input.evidence.map(e=>[e.index,e.kind]),[[0,'content'],[1,'official_policy'],[2,'official_public'],[3,'content']])
  const outputShape = JSON.parse(prompt.split('最终严格返回JSON：')[1].split('。paragraphs')[0])
  for(const field of ['researchFindings','policySources','externalSources'])assert.ok(!Object.hasOwn(outputShape,field))
  assert.deepEqual(outputShape.blocks[0].sectionEvidenceIndexes,[])
  assert.ok(!prompt.includes('新检索的政策原文排在该证据表之后'))
  const deepPrompt=await store.prompt(p,outline,{...job,payload:{...job.payload,deepReport:true}})
  assert.ok(!deepPrompt.includes('到下一轮检索已不能补充或改变判断时才收束'))
  const response = JSON.stringify(writing)
  assert.equal(await store.checkWriting(p,outline,job,response,[]),undefined)
  const result = await store.save(p,outline,job,response,[])
  assert.equal(result.jobId,job.id)
  assert.deepEqual(result.research,{plan:{...job.payload.researchPlan,mode:'section-agents',acceptance:'independently-reviewed'},
    findings:job.sectionHandoff.findings,jobId:job.sectionHandoff.runJobId,reviewStatus:'approved',reportReferenceScopes:{}})
  assert.equal(job.payload.researchPlan.mode,'combined-research-and-writing')
  assert.deepEqual(result.evidence.map(e=>e.kind),['content','official_policy','official_public','content'])
  assert.deepEqual(result.clientReport.policyResearch,{requested:true,status:'ready',evidenceIndexes:[1],gaps:[]})
  assert.equal(result.blocks[0].items[0].figure.publicationUrl,publicUrl)
  assert.deepEqual((await store.current(p,false)).current.research,result.research)
})

pgTest('写稿收到独立范围审核保留的前提和缺口，同版研究记录保留范围', async t => {
  const {store,p,outline,job,writing} = await fixture(t)
  const finding=job.sectionHandoff.findings[0]
  finding.status='conditional'
  finding.gaps=['沿河入口的开放时间未经核定。']
  const scope={taskId:finding.taskId,scopeHash:'a'.repeat(64),sourceCandidateHash:'b'.repeat(64),
    conditions:['沿河通行以入口开放为前提。'],remainingGaps:[...finding.gaps]}
  job.sectionHandoff.scopeReviews=[scope]
  const prompt=await store.prompt(p,outline,job)
  assert.deepEqual(JSON.parse(prompt.split('任务数据：').at(-1)).scopeReviews,[scope])
  const doc=await store.save(p,outline,job,JSON.stringify(writing),[])
  assert.deepEqual(doc.research.scopeReviews,[scope])
})

pgTest('正式写稿不能回传或改写已审核的研究卡、政策与公开资料，引用超出本节依据会退回', async t => {
  const {store,p,outline,job,writing,db} = await fixture(t)
  for (const extra of [{researchFindings:[]},{policySources:[]},{externalSources:[]},
    {researchFindings:job.sectionHandoff.findings.map(f=>({...f,answer:'替换已审核事实'}))}]) {
    const response = JSON.stringify({...writing,...extra})
    await assert.rejects(store.checkWriting(p,outline,job,response,[]),/已审核/)
    await assert.rejects(store.save(p,outline,job,response,[]),/已审核/)
  }
  const wrong = structuredClone(writing)
  wrong.blocks[0].sectionEvidenceIndexes=[1]
  const feedback=await store.checkWriting(p,outline,job,JSON.stringify(wrong),[])
  assert.ok(feedback.some(issue=>issue.field==='研究依据'&&issue.target==='outline-01-1'))
  await assert.rejects(store.save(p,outline,job,JSON.stringify(wrong),[]))
  assert.equal((await db.query('SELECT count(*)::int AS n FROM workflow_drafts')).rows[0].n,0)
})

pgTest('逐节模式缺少审核交接时不能退回旧式一次调用重新研究',async t=>{
  const {store,p,outline,job,writing}=await fixture(t)
  job.payload.sectionAgents=true
  delete job.sectionHandoff
  await assert.rejects(store.prompt(p,outline,job),/审核/)
  await assert.rejects(store.checkWriting(p,outline,job,JSON.stringify(writing),[]),/审核/)
})

pgTest('文字修订继承逐节审核和全部新增原件，原有引用序号保持到下一个版本', async t => {
  const {store,p,outline,job,makeJob,writing} = await fixture(t)
  const original = await store.save(p,outline,job,JSON.stringify(writing),[])
  const revision = await makeJob({baseDraftId:original.id,blockId:'outline-01-1',itemId:'outline-01-1-item-1',text:'写清旧码头与入口。'})
  const updated = {...writing.blocks[0].items[0],id:'outline-01-1-item-1',title:'进入旧码头的步行路径'}
  const patch=JSON.stringify({blocks:[{id:'outline-01-1',items:[updated],internalNotes:[]}]})
  assert.equal(await store.checkWriting(p,outline,revision,patch,[]),undefined)
  const saved=await store.save(p,outline,revision,patch,[])
  assert.deepEqual(saved.evidence,original.evidence)
  assert.deepEqual(saved.research,{...original.research,writingOnlyRevision:true})
  assert.deepEqual(saved.blocks[0].items[0].evidenceIndexes,[2,3])
})

pgTest('逐节证据中没有原政策时保留政策缺口，原图仍要求已读取的发布页', async t=>{
  const {store,p,outline,job,writing} = await fixture(t,{policy:false})
  const response=JSON.stringify(writing)
  const missing=await store.save(p,outline,job,response,[])
  assert.equal(missing.clientReport.policyResearch.status,'missing')
  assert.equal(missing.clientReport.policyResearch.requested,true)
  const unverified={...job,sectionHandoff:{...job.sectionHandoff,webReads:[]}}
  await assert.rejects(store.checkWriting(p,outline,unverified,response,[]),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
})

pgTest('已审核交接继续校验真实案例、网页配图及写作阶段新取得的图片回执', async t=>{
  const {store,p,outline,job,writing}=await fixture(t,{chapter:'05',policy:false})
  job.payload.deepReport=true
  writing.editorial={subtitle:'滨水入口与沿河空间',chapters:[{id:'05',heading:'滨水步道',lead}]}
  const result=await store.checkWriting(p,outline,job,JSON.stringify(writing),[])
  assert.ok(result.some(issue=>issue.field==='案例展开'))
  delete job.payload.deepReport
  const reads=job.sectionHandoff.webReads
  job.sectionHandoff.webReads=[]
  assert.equal(await store.checkWriting(p,outline,job,JSON.stringify(writing),reads),undefined)
})

pgTest('项目基本情况保留以往已读政策，自动政策节无需更改其他任务的审核卡', async t=>{
  const {store,p,outline,job,writing,makeJob}=await fixture(t,{policy:false})
  const policyRead=read(policyUrl,policyQuote)
  const [archived]=verifiedPolicySources([source(policyUrl,policyQuote)],[policyRead])
  job.sectionHandoff.evidence.push(archived)
  job.payload.publicEvidence=[archived]
  const policy=page('outline-01-3','河岸保护规定','沿河两岸需要维持防护林带。','沿岸防护空间连续。','河岸林带连贯。',[3])
  const response=JSON.stringify({...writing,blocks:[...writing.blocks,policy]})
  assert.equal(await store.checkWriting(p,outline,job,response,[]),undefined)
  const saved=await store.save(p,outline,job,response,[])
  assert.equal(saved.blocks[2].policyTopic,true)
  assert.deepEqual(saved.research.findings,job.sectionHandoff.findings)
  assert.deepEqual(saved.clientReport.policyResearch.evidenceIndexes,[3])
  const revision=await makeJob({baseDraftId:saved.id,blockId:policy.id,text:'调整政策节的写法。'})
  assert.equal(await store.checkWriting(p,outline,revision,JSON.stringify({blocks:[policy]}),[]),undefined)
})

pgTest('首章其他审核任务采用的本地政策原件可支撑附加政策节和后续文字修订',async t=>{
  const {store,p,outline,job,writing,makeJob}=await fixture(t,{policy:false})
  const [first,second]=job.sectionHandoff.findings
  first.conclusions[0].evidenceIndexes=[1]
  writing.blocks[0].sectionEvidenceIndexes=[1]
  writing.blocks[0].items[0].evidenceIndexes=[1]
  Object.assign(job.sectionHandoff.evidence[1],{summary:'河岸防护规定',quote:policyQuote})
  second.conclusions[0].text=policyQuote
  const policy=page('outline-01-3','河岸防护规定','河道两岸保留连续林带。','沿岸防护林连贯分布。','规划覆盖河道两侧。',[2])
  const response=JSON.stringify({...writing,policyEvidenceIndexes:[2],blocks:[...writing.blocks,policy]})
  assert.equal(await store.checkWriting(p,outline,job,response,[]),undefined)
  const saved=await store.save(p,outline,job,response,[])
  assert.deepEqual(saved.clientReport.policyResearch.evidenceIndexes,[2])
  const revision=await makeJob({baseDraftId:saved.id,blockId:policy.id,text:'调整表达。'})
  assert.equal(await store.checkWriting(p,outline,revision,JSON.stringify({blocks:[policy]}),[]),undefined)
})

pgTest('已审核图文在网络原图下载失败时仍逐页退回',async t=>{
  const attempted=[]
  const f=await fixture(t,{acquireWebFigure:async figure=>{
    attempted.push(figure.publicationUrl)
    throw Object.assign(new Error('受控下载错误'),{httpStatus:403})
  }})
  const {store,p,outline,job,writing}=f
  Object.assign(job.payload,{deepReport:true,generatePresentation:true})
  writing.editorial={subtitle:'滨水入口和岸线条件',chapters:[{id:'01',heading:'滨水步道',lead}]}
  writing.blocks[0].items[0].presentation.visualAnchor='旧码头'
  const second=writing.blocks[1].items[0]
  second.presentation.visualAnchor='河岸林带'
  second.illustrations=[{id:'riverside',kind:'example',caption:'河岸林带',textAnchor:'河岸林带',prompt:'从河面看连续成带的河岸林带。'}]
  const feedback=await store.checkWriting(p,outline,job,JSON.stringify(writing),[])
  assert.deepEqual(attempted,[publicUrl])
  assert.ok(feedback.some(issue=>issue.target==='outline-01-1-item-1'&&issue.field==='网络实景下载'))
})

pgTest('写作使用已确认的分节口径，待核候选与未采用的网页快照不进写稿上下文',async t=>{
 const {store,p,outline,job}=await fixture(t)
 const id=job.sectionHandoff.findings[0].taskId
 job.payload.scopedResearch={[id]:{instruction:'仅比较公开原文指标，经营缺项进内部备注。',claims:['未审候选不可交接'],publicEvidence:[{snapshot:'原始核对快照不可交接'}]}}
 const prompt=await store.prompt(p,outline,job),data=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.deepEqual(data.userConfirmedSectionScopes,[{taskId:id,instruction:job.payload.scopedResearch[id].instruction}])
 assert.doesNotMatch(prompt,/未审候选不可交接|原始核对快照不可交接/)
})
pgTest('用户追加的呈现决定随对应节交给写稿模型',async t=>{
 const {p,job,store,outline}=await fixture(t)
 const taskId=job.sectionHandoff.findings[0].taskId
 job.payload.scopedResearch={[taskId]:{instruction:'已审原范围',presentationDecisions:['按拟议表达，实际约定列内部备注。']}}
 const input=JSON.parse((await store.prompt(p,outline,job)).split('任务数据：').at(-1))
 assert.deepEqual(input.userConfirmedSectionScopes[0].presentationDecisions,job.payload.scopedResearch[taskId].presentationDecisions)
})

pgTest('已审大节超过五项内部备注时完整保存，正文仍独立',async t=>{
 const {store,p,outline,job,writing}=await fixture(t)
 const notes=Array.from({length:8},(_,i)=>'事项 '+i+' 待核实。')
 notes[6]='待核事项及其适用条件。'.repeat(24)
 writing.blocks[0].internalNotes=notes
 const saved=await store.save(p,outline,job,JSON.stringify(writing),[])
 for(const note of notes)assert.ok(saved.blocks[0].internalNotes.includes(note))
 assert.ok(!saved.blocks[0].sectionText.includes(notes[0]))
})
pgTest('四段正文逐段交给排版并完整保存',async t=>{
 const {store,p,outline,job,writing}=await fixture(t)
 job.payload.deepReport=true
 writing.editorial={subtitle:'滨水片区的服务联系',chapters:[{id:'01',heading:'旧码头与河岸',lead:writing.blocks[0].items[0].paragraphs[0]}]}
 const item=writing.blocks[0].items[0]
 item.paragraphs.push('沿河廊道穿过旧仓库。','入口面向相邻街道。','步行空间连接码头。')
 const v=await store.save(p,outline,job,JSON.stringify(writing),[])
 assert.deepEqual(v.blocks[0].items[0].paragraphs,item.paragraphs)
})
