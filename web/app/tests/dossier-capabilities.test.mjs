import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import Fastify from 'fastify'
import {JSDOM} from 'jsdom'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createDossierIntegration} from '../src/dossier/service.mjs'
import {nextSnapshot} from '../src/dossier/contract.mjs'
import {registerDossierRoutes} from '../src/dossier/routes.mjs'
import {mountDossier} from '../src/dossier/dossier-ui.js'

const registryBytes=await readFile(new URL('../src/dossier/capability-registry.json',import.meta.url))
const registry=JSON.parse(registryBytes)
const emptyOutline=async()=>({status:'empty',version:0})
async function fixture(t,currentOutline=emptyOutline){
  const env=await createTestDb()
  t.after(env.close)
  await createBaseTables(env.db)
  const p={id:randomUUID(),name:'能力矩阵隔离项目',workspace:'/isolated/project'}
  await env.db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[p.id,p.name,{}])
  const integration=await createDossierIntegration({db:env.db,currentOutline})
  const app=Fastify()
  t.after(()=>app.close())
  app.addHook('onRequest',async req=>{req.user={id:'评审用户'}})
  registerDossierRoutes({app,integration,project:async req=>{
    if(req.params.id!==p.id)throw Object.assign(new Error('项目不存在'),{statusCode:404})
    return p
  }})
  const request=async(path,options={})=>{
    const response=await app.inject({url:'/api'+path,method:options.method??'GET',payload:options.body})
    assert.equal(response.statusCode,200,response.body.slice(0,300))
    return response.json()
  }
  const url='/projects/'+p.id+'/dossier'
  return {db:env.db,p,request,postReview:(id,body,projectId=p.id)=>app.inject({method:'POST',url:'/api/projects/'+projectId+'/dossier/capabilities/'+id+'/reviews',payload:body}),capabilities:()=>request(url+'/capabilities')}
}

test('登记保持原字节、11章75节98个唯一编号、2280条有效职责关系和七个角色',()=>{
  assert.equal(createHash('sha256').update(registryBytes).digest('hex'),'e993ac65104d924a3f442efb2ed181353633ec993488ddd52615331c5acf8660')
  assert.deepEqual([registry.chapters.length,registry.sections.length,registry.skills.length,registry.relations.length],[11,75,98,2280])
  const skillIds=new Set(registry.skills.map(s=>s.id)),sectionIds=new Set(registry.sections.map(s=>s.id))
  assert.equal(skillIds.size,98)
  assert.equal(sectionIds.size,75)
  assert.deepEqual(Object.keys(registry.roles),['owner','support','reference','review','produce','layout','deliver'])
  assert.equal(registry.skills.filter(s=>s.family==='C').length,39)
  assert.equal(new Set(registry.relations.map(r=>[r.skillId,r.sectionId,r.role].join('/'))).size,2280)
  for(const r of registry.relations)assert.ok(skillIds.has(r.skillId)&&sectionIds.has(r.sectionId)&&Object.hasOwn(registry.roles,r.role))
})

test('既有项目总档接口逐项列正式编号、分工、输入、产物、入口及本项目凭据',async t=>{
  const f=await fixture(t),response=await f.capabilities()
  assert.deepEqual(response.matrix,registry)
  assert.equal(response.capabilities.length,98)
  assert.deepEqual(response.capabilities.map(({id,name,family})=>({id,name,family})),registry.skills)
  for(const row of response.capabilities){
    for(const field of ['owner','collaborators','trigger','inputs','outputs','reviewer','entryPoint','executionKind','boundary'])
      assert.ok(typeof row[field]==='string'&&row[field].trim(),row.id+' '+field)
    assert.ok(['defined','connected','connected_limited'].includes(row.state),row.id)
    for(const key of ['declarations','modelReviews','executions','businessReviews'])assert.deepEqual(row.projectEvidence[key],[],row.id+' '+key)
  }
  const byId=new Map(response.capabilities.map(s=>[s.id,s]))
  assert.equal(byId.get('C08.04').owner,'前期设计 Agent')
  assert.equal(byId.get('C07.03').owner,'前期设计 Agent')
  assert.equal(byId.get('C09.04').owner,'研究 Agent')
  assert.equal(byId.get('C10.02').owner,'研究 Agent')
  assert.match(byId.get('V14').entryPoint,/参考/)
  assert.match(byId.get('Q07').entryPoint,/Chromium/)
  assert.match(byId.get('S03').executionKind,/平台/)
  assert.equal(byId.get('R03').state,'defined')
})

function waitForDom(doc,ready){
  if(ready())return Promise.resolve()
  return new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>{observer.disconnect();reject(Error('窗口未显示预期状态'))},4000)
    const observer=new doc.defaultView.MutationObserver(()=>{if(ready()){observer.disconnect();clearTimeout(deadline);resolve()}})
    observer.observe(doc.body,{childList:true,subtree:true})
  })
}
async function openMatrix(t,f){
  const dom=new JSDOM('<div class="top-right"></div>'),doc=dom.window.document
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const original=globalThis.document
  globalThis.document=doc
  const ui=mountDossier({getProject:()=>f.p,request:f.request})
  t.after(()=>{ui.dispose();dom.window.close();globalThis.document=original})
  await ui.open()
  doc.querySelector('[data-tab="capabilities"]').click()
  await waitForDom(doc,()=>doc.querySelector('[data-skill-detail]'))
  return {doc,dom}
}

test('从总档原窗口筛选98个Skill、查看节职责与分项证据，并返回同一行',async t=>{
  const f=await fixture(t),{doc,dom}=await openMatrix(t,f)
  assert.equal(doc.querySelectorAll('[data-skill-row]').length,98)
  assert.match(doc.querySelector('[data-tab="capabilities"]').textContent,/开发进度/)
  const chapter=doc.querySelector('[data-matrix-chapter]')
  chapter.value='08';chapter.dispatchEvent(new dom.window.Event('change'))
  const search=doc.querySelector('[data-matrix-search]')
  search.value='C08.04';search.dispatchEvent(new dom.window.Event('input'))
  assert.equal(doc.querySelectorAll('[data-skill-row]').length,1)
  const button=doc.querySelector('[data-skill-detail="C08.04"]')
  button.click()
  const side=doc.querySelector('[data-side]')
  for(const label of ['前期设计 Agent','触发条件','输入','产物','审核方','实际入口','研究卡声明','工具与工程回执','用户业务评审'])
    assert.ok(side.textContent.includes(label),label)
  side.querySelector('[data-back-matrix]').click()
  assert.equal(doc.activeElement,button)
})

test('原件登记只给D01工程收执，尚未读件时不计D02、不计研究或人工评审',async t=>{
  const f=await fixture(t),id=randomUUID(),sha='a'.repeat(64)
  await f.db.query('INSERT INTO materials(id,project_id,filename,path,sha256,bytes) VALUES($1,$2,$3,$4,$5,$6)',[id,f.p.id,'原件.txt',f.p.workspace+'/原始资料/原件.txt',sha,120])
  const rows=new Map((await f.capabilities()).capabilities.map(s=>[s.id,s]))
  assert.equal(rows.get('D01')?.projectEvidence?.executions?.[0]?.sourceHash,sha)
  assert.deepEqual(rows.get('D02').projectEvidence.executions,[])
  assert.deepEqual(rows.get('D01').projectEvidence.businessReviews,[])
  assert.deepEqual(rows.get('D01').reviewTargets,[])
  const data=await f.request('/projects/'+f.p.id+'/dossier')
  const snapshot=nextSnapshot(null,{projectId:f.p.id,inputHash:data.inputHash,sources:data.inventory,authoritativeSources:true})
  await f.db.query('INSERT INTO pd_dossier_versions(project_id,revision,input_hash,snapshot_hash,payload) VALUES($1,$2,$3,$4,$5)',
    [f.p.id,1,snapshot.inputHash,snapshot.snapshotHash,snapshot])
  const target=(await f.capabilities()).capabilities.find(s=>s.id==='D01').reviewTargets[0]
  assert.equal(target?.sourceHash,sha)
  assert.equal(target.snapshotHash,snapshot.snapshotHash)
})

test('当前目录及当前尝试限域，只展示研究卡明示项；同节审核、工程回执和人工意见分别记账',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
  const {createSectionAgentStore}=await import('../src/section-agent-store.mjs')
  const {createWorkflowStore}=await import('../src/workflow-store.mjs')
  const {createLayoutLibrary}=await import('../src/layout-library/store.mjs')
  const {workflowFingerprint}=await import('../src/workflow-contract.mjs')
  const outline={status:'confirmed',version:2,inputHash:'b'.repeat(64),currentInputHash:'b'.repeat(64),confirmedAt:'2026-11-18T10:00:00.000Z',
    flow:['08'],draft:{chapters:[{id:'08',tasks:['节点要求']}]},waivers:[],retainedWaivers:[]}
  const f=await fixture(t,async()=>outline)
  const store=await createSectionAgentStore(f.db)
  await createWorkflowStore(f.db,{layoutLibrary:await createLayoutLibrary(f.db)})
  const other=randomUUID()
  await f.db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[other,'隔离项目',{}])
  async function record(projectId,skillId,fingerprint=workflowFingerprint(outline)){
    const jobId=randomUUID(),taskId='outline-08-1'
    await f.db.query("INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,'workflow',$3,'running')",
      [jobId,projectId,{outlineVersion:2,inputFingerprint:fingerprint,outlineInputHash:outline.inputHash,sectionAgents:true}])
    await store.open({projectId,jobId,ownerId:'owner',outlineVersion:2,policyRevision:4,inputHash:'isolated-context',
      tasks:[{id:taskId,chapterId:'08',title:'节点要求',depth:'conditional',skillIds:['C08.01','C08.04'],dependsOn:[]}]})
    const r=await store.claim(jobId)
    const receipt=c=>({attemptId:c.attemptId,sessionId:'section-'+c.role+'-'+c.attemptId,role:c.role,scope:'section-agent',outcome:'completed',
      requestedPolicyRevision:4,actualRoute:{provider:'controlled',model:'controlled'},parent:{status:'recorded',requests:[{seq:3}]}})
    await store.saveResearch(jobId,r.attemptId,{finding:{taskId,skillIds:[skillId],status:'conditional',answer:'受资料支持的暂定节点'},
      evidence:[],candidateHash:'f'.repeat(64)},receipt(r))
    const v=await store.claim(jobId)
    await store.saveReview(jobId,v.attemptId,{decision:'pass',issues:[]},receipt(v))
    return {jobId,attemptId:r.attemptId,reviewId:v.attemptId}
  }
  const {calculateWorksheet}=await import('../src/section-calculation.mjs')
  const text='售出40单，每单10元。',sourceId='material:'+randomUUID()
  const proof=calculateWorksheet({title:'营业收入',inputs:[
    {id:'count',label:'订单',literal:'40',unit:'单',sourceId,quote:text,basis:'source'},
    {id:'price',label:'单价',literal:'10',unit:'元/单',sourceId,quote:text,basis:'source'}],
    steps:[{id:'revenue',label:'营业收入',operation:'product',operands:['count','price'],unit:'元'}]},
    [{sourceId,text,contentHash:createHash('sha256').update(text).digest('hex')}])
  const calculation={...proof,callId:'tool-result-1'}
  const inspected=await record(f.p.id,'C08.04')
  await f.db.query("UPDATE pd_section_agent_attempts SET result=jsonb_set(result,'{calculations}',$2::jsonb) WHERE id=$1",[inspected.attemptId,JSON.stringify([calculation])])
  const publishedText='规划公开原文中记载的水岸空间条件。'
  const publicRecord={kind:'official_policy',sourceId:'policy:'+createHash('sha256').update('水岸').digest('hex'),title:'水岸空间条件',
    url:'https://example.gov.cn/plan',quote:publishedText,contentHash:'2'.repeat(64),snapshot:publishedText,retrievedAt:'2026-11-25T01:00:00Z'}
  const savePublic=source=>f.db.query("UPDATE pd_section_agent_attempts SET result=jsonb_set(result,'{evidence}',$2::jsonb) WHERE id=$1",
    [inspected.attemptId,JSON.stringify([source])])
  await savePublic(publicRecord)
  assert.deepEqual((await f.capabilities()).capabilities.find(s=>s.id==='R02').projectEvidence.executions,[])
  publicRecord.contentHash=createHash('sha256').update(publishedText).digest('hex')
  await savePublic(publicRecord)
  const r02=async()=>(await f.capabilities()).capabilities.find(s=>s.id==='R02')
  let webSkill=await r02()
  assert.deepEqual(webSkill.projectEvidence.executions,[],'已有网页快照只能证明本节引用')
  assert.equal(webSkill.projectEvidence.references[0]?.sourceHash,publicRecord.contentHash)
  assert.equal(webSkill.projectEvidence.references[0].snapshot,undefined)
  assert.ok(webSkill.reviewTargets.some(target=>target.sourceHash===publicRecord.contentHash))
  const fetch={tool:'web_fetch',attemptId:inspected.attemptId,sessionId:'section-research-'+inspected.attemptId,callId:'fetch-1',requestSeq:5,resultSeq:6,
    url:publicRecord.url,contentHash:publicRecord.contentHash,retrievedAt:publicRecord.retrievedAt}
  const saveFetch=value=>f.db.query("UPDATE pd_section_agent_attempts SET receipt=jsonb_set(receipt,'{webFetches}',$2::jsonb) WHERE id=$1",[inspected.attemptId,JSON.stringify([value])])
  for(const invalid of [{...fetch,sessionId:'foreign'},{...fetch,contentHash:'b'.repeat(64)},{...fetch,resultSeq:3},{...fetch,url:publicRecord.url+'/other'}]){
    await saveFetch(invalid)
    assert.deepEqual((await r02()).projectEvidence.executions,[])
  }
  await saveFetch(fetch)
  webSkill=await r02()
  assert.equal(webSkill.projectEvidence.executions[0]?.callId,fetch.callId)
  assert.equal(webSkill.projectEvidence.executions[0].url,publicRecord.url)
  const excluded=await record(other,'C08.01')
  const old=await record(f.p.id,'C08.01','old-fingerprint')
  let response=await f.capabilities()
  let byId=new Map(response.capabilities.map(s=>[s.id,s.projectEvidence]))
  assert.equal(byId.get('C08.04')?.declarations?.[0]?.attemptId,inspected.attemptId)
  assert.equal(byId.get('C08.04').modelReviews[0]?.attemptId,inspected.reviewId)
  assert.equal(byId.get('C08.04').modelReviews[0].decision,'pass')
  assert.deepEqual(byId.get('C08.04').executions,[])
  assert.deepEqual(byId.get('C08.04').businessReviews,[])
  assert.deepEqual(byId.get('C08.01').declarations,[])
  assert.deepEqual(byId.get('R04').executions,[])
  const forged={...calculation,steps:[{...calculation.steps[0],value:401}]}
  await f.db.query("UPDATE pd_section_agent_attempts SET result=jsonb_set(result,'{calculations}',$2::jsonb),receipt=jsonb_set(receipt,'{calculations}',$2::jsonb) WHERE id=$1",[inspected.attemptId,JSON.stringify([forged])])
  assert.equal((await f.capabilities()).capabilities.find(s=>s.id==='R04').projectEvidence.executions.length,0,'相同的伪造数值仍须校验工具摘要')
  await f.db.query("UPDATE pd_section_agent_attempts SET result=jsonb_set(result,'{calculations}',$2::jsonb) WHERE id=$1",[inspected.attemptId,JSON.stringify([calculation])])
  const writes=[{...calculation,hash:'e'.repeat(64)},calculation]
  for(const proof of writes){
    await f.db.query("UPDATE pd_section_agent_attempts SET receipt=jsonb_set(receipt,'{calculations}',$2::jsonb) WHERE id=$1",[inspected.attemptId,JSON.stringify([proof])])
    const claim=(await f.capabilities()).capabilities.find(s=>s.id==='R04').projectEvidence
    assert.equal(claim.executions.length,proof===calculation?1:0)
    if(proof===calculation){
      assert.equal(claim.executions[0].calculationHash,calculation.hash)
      assert.equal(claim.executions[0].attemptId,inspected.attemptId)
      assert.equal(claim.executions[0].steps[0].value,400)
      assert.deepEqual(claim.businessReviews,[])
    }
  }
  assert.ok(!JSON.stringify(response).includes(excluded.jobId))
  assert.ok(!JSON.stringify(response).includes(old.jobId))

  const target=response.capabilities.find(s=>s.id==='C08.04').reviewTargets.find(target=>target.attemptId===inspected.reviewId)
  assert.ok(target,'可选择具体的受审作业证据')
  const review={requestId:randomUUID(),basisId:target.id,expectedReviewRevision:0,decision:'needs_revision',comment:'请补点位与河岸的关系。'}
  const saved=await f.postReview('C08.04',review)
  assert.equal(saved.statusCode,200,saved.body)
  assert.equal(saved.json().reviewedBy,'评审用户')
  assert.equal(saved.json().revision,1)
  assert.deepEqual((await f.postReview('C08.04',review)).json(),saved.json())
  assert.equal((await f.postReview('C08.04',{...review,comment:'另一条内容'})).statusCode,409)
  assert.equal((await f.postReview('C08.04',{...review,requestId:randomUUID()})).statusCode,409)
  assert.equal((await f.postReview('C08.01',{...review,requestId:randomUUID()})).statusCode,409)
  assert.equal((await f.postReview('C08.04',review,other)).statusCode,404)
  const adopted={...review,requestId:randomUUID(),expectedReviewRevision:1,decision:'accepted',comment:'与项目原始资料核对，可以采用。'}
  assert.equal((await f.postReview('C08.04',adopted)).json().revision,2)
  const reviewed=(await f.capabilities()).capabilities.find(s=>s.id==='C08.04').projectEvidence.businessReviews
  assert.equal(reviewed[0].decision,'accepted')
  assert.equal(reviewed[0].revision,2)
  const continued=randomUUID()
  await f.db.query("INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,'workflow',$3,'running')",
    [continued,f.p.id,{outlineVersion:2,inputFingerprint:workflowFingerprint(outline),outlineInputHash:outline.inputHash,sectionAgents:true}])
  await store.open({jobId:continued,projectId:f.p.id,ownerId:'owner',outlineVersion:2,policyRevision:4,inputHash:'isolated-context',resumeFromJobId:inspected.jobId,
    tasks:[{id:'outline-08-1',chapterId:'08',title:'节点要求',depth:'conditional',skillIds:['C08.01','C08.04'],dependsOn:[]}]})
  const carried=await r02()
  assert.deepEqual(carried.projectEvidence.executions,[],'沿用旧候选时不可将原尝试的联网标成新作业执行')
  assert.equal(carried.projectEvidence.references[0].sourceJobId,inspected.jobId)
  assert.ok(carried.reviewTargets.length)
  const replayAttempt=randomUUID(),replayProof={scope:'section-replay',role:'research',sourceAttemptId:inspected.attemptId,sourceJobId:inspected.jobId,
    proof:{projectId:f.p.id,attemptId:inspected.attemptId,sessionId:fetch.sessionId,role:'research',transcriptHash:'3'.repeat(64)}}
  await f.db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt)
    SELECT $1,$2,task_id,role,revision,'saved',result,$3 FROM pd_section_agent_attempts WHERE id=$4`,[replayAttempt,continued,replayProof,inspected.attemptId])
  await f.db.query('UPDATE pd_section_agent_tasks SET candidate_id=$1 WHERE job_id=$2 AND task_id=$3',[replayAttempt,continued,'outline-08-1'])
  const reused=await r02()
  assert.deepEqual(reused.projectEvidence.executions,[])
  assert.equal(reused.projectEvidence.references[0]?.sourceHash,publicRecord.contentHash,'正式只读回放产出的候选仍能审阅其引用')
  assert.equal(reused.projectEvidence.references[0].sourceJobId,inspected.jobId)
  const {doc:matrixDoc}=await openMatrix(t,f)
  matrixDoc.querySelector('[data-skill-detail="R02"]').click()
  const detail=matrixDoc.querySelector('[data-side]')
  assert.match(detail.textContent,/引用来源（1）/)
  assert.match(detail.textContent,/工具与工程回执（0）/)
  assert.equal(detail.querySelector('[data-review-basis]').options.length,2)

  outline.status='stale'
  response=await f.capabilities()
  assert.equal(response.capabilities.find(s=>s.id==='C08.04').projectEvidence.declarations.length,0)
  assert.equal(response.capabilities.find(s=>s.id==='C08.04').projectEvidence.businessReviews.length,0)
  assert.equal((await f.postReview('C08.04',{...adopted,expectedReviewRevision:2,requestId:randomUUID()})).statusCode,409)
})


test('缺少真实项目作业或成果基线时拒绝手工业务评审',async t=>{
  const f=await fixture(t)
  const r=await f.postReview('C08.04',{requestId:randomUUID(),basisId:'0'.repeat(64),expectedReviewRevision:0,decision:'accepted',comment:'人工意见'})
  assert.equal(r.statusCode,409)
})


test('用户从同一能力窗口明确选择证据、保存可读的业务意见，新总档版本重新审阅',async t=>{
  const f=await fixture(t)
  const data=await f.request('/projects/'+f.p.id+'/dossier')
  async function publish(previous){
    const doc=nextSnapshot(previous,{projectId:f.p.id,inputHash:data.inputHash,sources:data.inventory,authoritativeSources:true})
    await f.db.query('INSERT INTO pd_dossier_versions(project_id,revision,input_hash,snapshot_hash,payload) VALUES($1,$2,$3,$4,$5)',
      [f.p.id,doc.revision,doc.inputHash,doc.snapshotHash,doc])
    return doc
  }
  const snap=await publish(null)
  const {doc}=await openMatrix(t,f)
  doc.querySelector('[data-skill-detail="D07"]').click()
  const side=doc.querySelector('[data-side]'),basis=side.querySelector('[data-review-basis]')
  assert.equal(basis.value,'')
  const id=basis.options[1].value
  basis.value=id
  side.querySelector('[data-review-decision]').value='needs_revision'
  const comment='补上与原件对应的条目 <i>具体页码</i>'
  side.querySelector('[data-review-comment]').value=comment
  side.querySelector('[type="submit"]').click()
  await waitForDom(doc,()=>side.querySelector('article')?.textContent.includes(comment))
  assert.ok(side.textContent.includes('需改进'))
  assert.equal(side.querySelector('article i'),null)
  const historical=(await f.capabilities()).capabilities.find(s=>s.id==='D07')
  assert.equal(historical.projectEvidence.businessReviews[0].basis.snapshotHash,snap.snapshotHash)
  await publish(snap)
  const current=(await f.capabilities()).capabilities.find(s=>s.id==='D07')
  assert.notEqual(current.reviewTargets[0].id,id)
  assert.equal(current.projectEvidence.businessReviews.length,0)
  assert.equal(current.reviewTargets[0].reviewRevision,0)
})

test('整稿确认只记交接；图文检查须对应当前稿与当前绑定，续排显示实际图文作业',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
  const {createWorkflowStore}=await import('../src/workflow-store.mjs')
  const {createLayoutLibrary}=await import('../src/layout-library/store.mjs')
  const {createSectionAgentStore}=await import('../src/section-agent-store.mjs')
  const {workflowFingerprint}=await import('../src/workflow-contract.mjs')
  const outline={status:'confirmed',version:1,inputHash:'c'.repeat(64),currentInputHash:'c'.repeat(64),confirmedAt:'2026-11-18T10:00:00.000Z',
    flow:['01'],draft:{chapters:[{id:'01',tasks:['项目目标']}]},waivers:[],retainedWaivers:[]}
  const f=await fixture(t,async()=>outline)
  await createSectionAgentStore(f.db)
  await createWorkflowStore(f.db,{layoutLibrary:await createLayoutLibrary(f.db)})
  const {createWorkflowVisualMedia}=await import('../src/workflow-visual-media.mjs')
  await createWorkflowVisualMedia(f.db,{})
  const jobId=randomUUID(),layoutJob=randomUUID(),draftId=randomUUID(),visualId=randomUUID()
  const payload={inputFingerprint:workflowFingerprint(outline)}
  await f.db.query("INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,'workflow',$3,'completed')",[jobId,f.p.id,payload])
  await f.db.query("INSERT INTO jobs(id,project_id,kind,payload,result,status) VALUES($1,$2,'workflow',$3,$4,'completed')",
    [layoutJob,f.p.id,{resumeLayoutJobId:jobId},{visualId,visualVersion:1,workflowDraftId:draftId}])
  await f.db.query('INSERT INTO workflow_drafts(id,project_id,job_id,version,outline_version,input_hash,document) VALUES($1,$2,$3,1,1,$4,$5)',
    [draftId,f.p.id,jobId,outline.inputHash,{clientReport:{skills:['W01','W02','W03']},blocks:[{id:'outline-01-1'}]}])
  await f.db.query('INSERT INTO workflow_approvals(project_id,draft_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4,$5)',
    [f.p.id,draftId,randomUUID(),'test',{draftId,approvedBy:'owner',approvedAt:new Date().toISOString()}])
  const {default:sharp}=await import('sharp')
  const pixels=await sharp({create:{width:3,height:3,channels:3,background:'#007844'}}).webp().toBuffer()
  const img={promptId:randomUUID(),requestKey:'image-key',sha256:createHash('sha256').update(pixels).digest('hex'),
    dataUrl:'data:image/webp;base64,'+pixels.toString('base64'),provider:'controlled',model:'controlled'}
  const visual={pages:[{id:'p1',nativeAssets:{generated:{illustration:img}}}],renderedHtmlHash:'a'.repeat(64),layoutSkillIds:['V13','Q07'],layoutBindingRevision:0}
  await f.db.query('INSERT INTO workflow_visuals(id,project_id,version,draft_id,document) VALUES($1,$2,1,$3,$4)',[visualId,f.p.id,draftId,visual])
  const evidence=async()=>new Map((await f.capabilities()).capabilities.map(skill=>[skill.id,skill.projectEvidence]))
  let byId=await evidence()
  assert.equal(byId.get('W05').executions[0].draftId,draftId)
  assert.deepEqual(byId.get('W05').businessReviews,[])
  assert.deepEqual(byId.get('W01').executions,[])
  assert.deepEqual(byId.get('W02').executions,[])
  assert.deepEqual(byId.get('W03').executions,[])
  await f.db.query('UPDATE workflow_drafts SET document=$1 WHERE id=$2',[
    {clientReport:{title:'本轮项目研判',skills:['W01','W02','W03','V09']},chapters:[{id:'01',title:'项目基本情况'}],
     blocks:[{id:'outline-01-1',sectionText:'判断',internalNotes:['面积尚待核实'],items:[{id:'item-01',title:'当前任务',presentation:{layout:'focus'}}]}]},draftId])
  const writer=await evidence()
  for(const id of ['W01','W03','V09'])assert.equal(writer.get(id).executions[0]?.draftId,draftId,id)
  assert.deepEqual(writer.get('W03').businessReviews,[])
  assert.deepEqual(byId.get('Q07').executions,[])
  assert.deepEqual(byId.get('V13').executions,[])
  assert.equal(byId.get('V12').executions[0].jobId,layoutJob)
  assert.deepEqual(byId.get('V04').executions,[])
  await f.db.query("INSERT INTO workflow_visual_media(project_id,request_key,state,prompt_id,output) VALUES($1,$2,'completed',$3,$4)",
    [f.p.id,img.requestKey,img.promptId,img])
  const imageProof=(await evidence()).get('V04')
  assert.equal(imageProof.executions[0]?.imageHash,img.sha256)
  assert.equal(imageProof.executions[0].promptId,img.promptId)
  assert.equal(imageProof.executions[0].visualId,visualId)
  assert.deepEqual(imageProof.businessReviews,[])
  visual.layoutQa={renderer:'native',checkedAt:new Date().toISOString(),pageCount:1,formats:['html']}
  await f.db.query('UPDATE workflow_visuals SET document=$1 WHERE id=$2',[visual,visualId])
  byId=await evidence()
  assert.equal(byId.get('Q07').executions[0].jobId,layoutJob)
  assert.equal(byId.get('Q07').executions[0].pageCount,1)
  assert.deepEqual(byId.get('Q07').businessReviews,[])
  await f.db.query('INSERT INTO layout_project_bindings(project_id,draft_id,revision,document) VALUES($1,$2,1,$3)',[f.p.id,draftId,{}])
  byId=await evidence()
  assert.deepEqual(byId.get('Q07').executions,[])
  assert.deepEqual(byId.get('V12').executions,[])
})
