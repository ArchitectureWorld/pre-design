import assert from 'node:assert/strict'
import {createHash, randomUUID} from 'node:crypto'
import {appendFile, mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises'
import {basename, dirname, join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {parseArgs,promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {scenarioChoice,selectedFlow,verifyTaskSelection,questionActions} from './scenario-decisions.mjs'
import {withLedgerLock,withScenarioLock} from './scenario-locks.mjs'
import {prepareSectionRepair,sectionRepairBody,verifySectionRepairPair,verifyUnbilledAncestor} from './scenario-section-recovery.mjs'
export {prepareSectionRepair,sectionRepairBody,verifySectionRepairPair}
export {withLedgerLock,withScenarioLock}
import {presentationRequest} from '../web/app/src/presentation-request.mjs'
import {openScenarioAudit,verifySectionEvidence,verifyCalculations,researchDeliverable} from './scenario-section-evidence.mjs'
import {layoutContinuation,verifyPublication,inspectMarkup,pdfPageCount} from './scenario-publication.mjs'
export {scenarioChoice,selectedFlow,verifyTaskSelection,questionActions}
export {verifySectionEvidence,verifyCalculations,researchDeliverable}
export {layoutContinuation,verifyPublication,inspectMarkup,pdfPageCount}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const scenarioCodes = Array.from({length:18}, (_, i) => `S${String(i+1).padStart(2,'0')}`)
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const activeJob = job => ['queued', 'running', 'cancelling'].includes(job.status)
const origin = process.env.PREDESIGN_ACCEPTANCE_ORIGIN ?? 'http://127.0.0.1:4320'
const retrySteps=['dossier','recommend','check','research','presentation']

export async function recoverSubmittedJobs(run,findSubmitted){
  const pending=[...retrySteps,'layout'].filter(step=>run.requests[step]&&!run.jobs[step])
  if(!pending.length)return []
  const rows=await findSubmitted(run.projectId,pending.map(k=>run.requests[k].body.requestId))
  const adopted=rows.map(row=>{
    const step=pending.find(k=>run.requests[k].body.requestId===row.requestId)
    assert(step&&row.projectId===run.projectId&&uuidPattern.test(row.id),'已接单记录属于其他项目或请求')
    const outlineSourceMatches=(row.outlineSourceJobId??null)===(run.requests[step].body.resumeOutlineJobId??null)
    const sectionSourceMatches=(row.repairSectionJobId??null)===(run.requests[step].body.recoverSectionRunJobId??null)
    const matches={dossier:row.kind==='dossier'&&(row.dossierSourceJobId??null)===(run.requests.dossier?.body.resumeDossierJobId??null),
      recommend:row.kind==='outline'&&row.planningMode==='recommend'&&outlineSourceMatches,
      check:row.kind==='outline'&&row.planningMode==='check'&&outlineSourceMatches,research:row.kind==='workflow'&&row.sectionResearchOnly===true&&sectionSourceMatches,
      presentation:row.kind==='workflow'&&row.generatePresentation===true&&!row.resumeLayoutJobId&&sectionSourceMatches,
      layout:row.kind==='workflow'&&row.resumeLayoutJobId&&row.resumeLayoutJobId===run.requests.layout?.body.sourceJobId}
    assert(matches[step],'已接单任务类型与本批阶段不一致')
    return {step,jobId:row.id}
  })
  assert(new Set(adopted.map(a=>a.step)).size===adopted.length,'一个已保存请求对应多个作业')
  for(const a of adopted)run.jobs[a.step]=a.jobId
  return adopted
}

export function dossierReadyForRound(dossier,run){
  if(!dossier.revision)return false
  if(!dossier.hasUnmergedInputs)return true
  const instructions=new Set(['presentation','research'].flatMap(step=>[
    run.jobs[step],...(run.jobAttempts?.[step]??[]).map(a=>a.jobId),
  ]).filter(Boolean))
  return !!dossier.pendingSources?.length&&dossier.pendingSources.every(s=>s.kind==='conversation'&&instructions.has(s.jobId)&&s.sourceId==='job:'+s.jobId)
}

export function remainingStageGap(run,jobs,step,seconds,now=Date.now()){
  if(!seconds||!retrySteps.includes(step)||run.jobs[step]||run.requests[step])return 0
  const fromTranscript=body=>body?.resumeDossierJobId||body?.resumeOutlineJobId
  const ids=new Set(retrySteps.flatMap(stage=>[
    ...(fromTranscript(run.requests[stage]?.body)?[]:[run.jobs[stage]]),
    ...(run.jobAttempts?.[stage]??[]).filter(a=>!fromTranscript(a.request?.body)).map(a=>a.jobId),
  ]).filter(Boolean))
  const finished=jobs.filter(j=>ids.has(j.id)&&!activeJob(j)).map(j=>Date.parse(j.finished_at)).filter(Number.isFinite)
  if(!finished.length)return 0
  return Math.max(0,Math.min(now,Math.max(...finished))+seconds*1000-now)
}

export function scenarioPresentationMutation(project,choice){
  return {baseRevision:project.revision,...presentationRequest(project.outline),text:'本轮委托与原件边界：'+choice.sourceBoundary}
}

function frozenSelection(outline,choice){
  return {flow:selectedFlow(outline,choice),expected:choice.expected,sourceBoundary:choice.sourceBoundary,taskChoices:choice.taskChoices,
    authorization:choice.authorization,requiredToolReceipts:choice.requiredToolReceipts??[],deliverable:choice.deliverable??'presentation'}
}

export async function prepareStageRetry(run,current,{step,jobId},readRetryEvidence){
  assert(retrySteps.includes(step)&&uuidPattern.test(jobId),'重试须给出具体阶段和原作业号')
  assert.equal(current.id,run.projectId,'重试不属于当前项目')
  if(run.jobAttempts?.[step]?.some(attempt=>attempt.jobId===jobId))return false
  assert.equal(run.jobs[step],jobId,'重试仅适用本批检查点所记录的原作业')
  assert(!retrySteps.slice(retrySteps.indexOf(step)+1).some(next=>run.jobs[next]),'已有下游作业，不能重提上游阶段')
  const job=current.jobs.find(row=>row.id===jobId)
  assert(['interrupted','failed'].includes(job?.status)&&!current.jobs.some(activeJob),'仅可显式重试已停止并可核实的失败终态')
  assert(!current.workflow?.layoutCheckpoint,'已保存排版断点，需要使用该来源续排')
  const proof=job.result?.retryEvidence??await readRetryEvidence()
  assert(proof?.projectId===run.projectId&&proof.jobId===jobId&&proof.retryable===true&&
    ['MODEL_RATE_LIMIT','RATE_LIMIT','MODEL_OUTPUT_LIMIT'].includes(proof.code)&&proof.evidence==='dsh-turn-end','缺少与本项目、本作业匹配的可重试终态收执')
  return recordPreviousAttempt(run,step,job,{retryEvidence:proof})
}

function recordPreviousAttempt(run,step,job,details){
  assert(run.requests[step]?.body?.requestId,'缺少原请求，不能生成下一次尝试')
  const timeline=run.jobAttempts??={}
  const history=timeline[step]??=[]
  history.push({jobId:job.id,status:job.status,error:job.error,request:run.requests[step],...details,at:new Date().toISOString()})
  delete run.jobs[step]
  delete run.requests[step]
  return true
}

function assertDossierReplayInputs(current,dossier,sourceRequest,sourceJobId){
  assert(sourceRequest.baseRevision===current.revision&&sourceRequest.expectedDossierRevision===dossier?.revision&&
    (!sourceRequest.inputHash||sourceRequest.inputHash===dossier.inputHash)&&
    !dossier.versions?.some(v=>v.job_id===sourceJobId),'总档回放来源已发布或冻结输入已经变化')
}

export function prepareDossierReplay(run,current,jobId,dossier){
  assert(uuidPattern.test(jobId)&&current.id===run.projectId,'总档回放须使用本批项目和明确的来源作业号')
  const previous=run.jobAttempts?.dossier
  if(previous?.some(a=>a.jobId===jobId)){
    assert(previous.at(-1).jobId===jobId&&previous.at(-1).recovery==='dossier-replay','该旧作业已由其他代际接续')
    return false
  }
  const job=current.jobs.find(j=>j.id===jobId)
  assert(run.jobs.dossier===jobId&&job?.kind==='dossier'&&['failed','interrupted'].includes(job.status),
    '仅可回放当前检查点内已终止的总档原作业')
  assert(!current.jobs.some(activeJob)&&!retrySteps.slice(1).some(s=>run.jobs[s]||run.requests[s]),'仍有运行中或已启动的下游作业，不能回放原总档')
  assert(run.requests.dossier?.path==='/projects/'+run.projectId+'/dossier/sync'&&!run.requests.dossier.body.resumeDossierJobId,'需要本项目初次模型调用对应的原总档请求')
  assertDossierReplayInputs(current,dossier,run.requests.dossier.body,jobId)
  return recordPreviousAttempt(run,'dossier',job,{recovery:'dossier-replay'})
}

function outlineReplayChain(run,step,jobId,request){
  assert(request?.path==='/projects/'+run.projectId+'/outline/draft'&&request.body.planningMode===step,'原目录请求缺少项目或阶段绑定')
  const sourceId=request.body.resumeOutlineJobId
  if(!sourceId)return [{jobId,request}]
  const history=run.jobAttempts?.[step]??[],start=history.findIndex(a=>a.jobId===sourceId),end=history.findIndex(a=>a.jobId===jobId)
  assert(start>=0&&sourceId!==jobId&&(end<0||end>start),'回放检查点没有唯一的原模型作业')
  const chain=history.slice(start,end<0?undefined:end+1)
  if(end<0)chain.push({jobId,request})
  assert(chain[0].request?.body&&!chain[0].request.body.resumeOutlineJobId&&new Set(chain.map(a=>a.jobId)).size===chain.length,'回放来源循环或原模型缺失')
  const {requestId,...frozen}=chain[0].request.body
  for(const [i,a] of chain.entries()){
    if(a.recovery)assert(a.recovery==='outline-replay'&&a.status==='failed','目录回放链包含其他阶段或已成功的作业')
    assert(a.request?.path===request.path,'回放请求不属于当前项目的目录入口')
    if(i){
      const {requestId,resumeOutlineJobId,...fields}=a.request.body
      assert.equal(resumeOutlineJobId,sourceId,'目录回放代际指向其他模型来源')
      assert.deepEqual(fields,frozen,'目录历史回放的冻结请求不同')
    }
  }
  return chain
}

const outlineAuditRefs=chain=>chain.map(a=>({jobId:a.jobId,requestId:a.request.body.requestId}))

function verifyOutlineChain(run,step,chain,records){
  const origin=records.find(j=>j.id===chain[0].jobId)
  assert(origin?.reservations===1&&!origin.outlineSourceJobId&&Number.isInteger(origin.policyRevision)&&
    /^[a-f0-9]{64}$/.test(origin.assessmentSkillHash)&&origin.parentRequests?.length&&origin.parentRequests.every(r=>
      r.sessionId==='web-'+run.projectId+'-outline-'+origin.id&&r.evidence==='request/header'&&r.provider&&r.model),
    '目录原付费作业缺少费用、实际模型或章节能力收执')
  const evidence={planningDossier:origin.planningDossier,outlineInputHash:origin.outlineInputHash,policyRevision:origin.policyRevision,
    assessmentSkillHash:origin.assessmentSkillHash,parentRequests:origin.parentRequests}
  for(const [i,a] of chain.entries()){
    const j=records.find(row=>row.id===a.jobId),b=a.request.body
    assert(j?.projectId===run.projectId&&j.kind==='outline'&&j.status==='failed'&&j.planningMode===step&&j.requestId===b.requestId&&
      j.outlineBaseVersion===b.outlineVersion&&j.baseRevision===b.baseRevision&&j.outlineInstruction===b.text&&
      j.outlineInputHash===origin.outlineInputHash&&j.assessmentSkillHash===origin.assessmentSkillHash&&!j.publishedOutlineVersion,
      '目录作业的归属、终态、冻结输入或原指令不符')
    assert.deepEqual(j.planningDossier,origin.planningDossier,'目录作业链引用的原总档不同')
    assert.deepEqual(j.submittedFlow??null,b.flow??null,'目录作业的原报送顺序不同')
    assert.equal(j.planningRevision??null,b.planningRevision??null,'原章内任务版本不同')
    if(a.sourceEvidence)assert.deepEqual(a.sourceEvidence,evidence,'原作业的冻结证据与已存回执不同')
    if(i)assert(j.outlineSourceJobId===origin.id&&j.reservations===0&&!j.parentRequests?.length,'历史回放缺少到原付费作业的零费绑定')
  }
  return {origin,evidence}
}

export function prepareOutlineReplay(run,current,dossier,step,jobId,sourceRecords){
  assert(['recommend','check'].includes(step)&&uuidPattern.test(jobId)&&current.id===run.projectId,'目录回放须给出本项目原作业和明确的推荐或核对阶段')
  const previous=run.jobAttempts?.[step]
  if(previous?.some(a=>a.jobId===jobId)){
    assert(previous.at(-1).jobId===jobId&&previous.at(-1).recovery==='outline-replay','此目录来源已由其他尝试接续')
    return false
  }
  const request=run.requests[step],outline=current.outline
  assert(run.jobs[step]===jobId,'来源并非本批最新目录尝试')
  const chain=outlineReplayChain(run,step,jobId,request)
  const {origin,evidence}=verifyOutlineChain(run,step,chain,Array.isArray(sourceRecords)?sourceRecords:[sourceRecords])
  const body=chain[0].request.body
  assert(outline.lastJob?.id===jobId&&current.jobs.some(j=>j.id===jobId&&j.kind==='outline'&&j.status==='failed')&&
    !current.jobs.some(activeJob)&&!outline.confirmedAt&&!run.requests['outline-confirm']&&
    !retrySteps.slice(retrySteps.indexOf(step)+1).some(s=>run.jobs[s]||run.requests[s]),'已有其他目录任务、确认或下游派单，无法回放')
  assert(current.revision===body.baseRevision&&outline.version===body.outlineVersion&&
    outline.currentInputHash===origin.outlineInputHash&&origin.planningDossier?.hash===dossier.snapshot?.snapshotHash&&
    origin.planningDossier?.revision===dossier.revision&&dossier.revision>0&&!dossier.hasUnmergedInputs,'原件、项目、目录或总档版本已变更')
  if(step==='check'){
    assert.deepEqual(body.flow,run.outlineSelection?.flow,'本批选择的报送顺序与原作业不同')
    assert(body.planningRevision===outline.planning?.revision,'章内任务选择版本已变更')
  }
  return recordPreviousAttempt(run,step,current.jobs.find(j=>j.id===jobId),{recovery:'outline-replay',originalJobId:origin.id,sourceEvidence:evidence})
}

function dossierReplayProof(projectId,source,replay,publicJob){
  const proof=replay.dossierReplay,sessionId='web-'+projectId+'-outline-'+source.id
  assert(source.projectId===projectId&&replay.projectId===projectId&&proof?.sourceJobId===source.id&&proof.sourceSessionId===sessionId&&
    Number.isInteger(source.policyRevision)&&proof.sourcePolicyRevision===source.policyRevision&&replay.policyRevision===source.policyRevision,
    '总档回放的原作业、会话或冻结模型策略未对应')
  assert.deepEqual(proof,publicJob?.result?.dossierReplay,'项目结果和作业存档中的回放证明不一致')
  assert([proof.transcriptHash,proof.responseHash,proof.promptHash].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))&&
    Number.isSafeInteger(proof.eventCount)&&Array.isArray(proof.requests)&&proof.requests.length>0&&proof.eventCount>proof.requests.length,
    '总档回放缺少完整会话、最终回复、原指令哈希或原请求收执')
  assert(proof.requests.every(r=>r.sessionId===sessionId&&r.provider&&r.model&&r.evidence==='request/header'&&
    Number.isSafeInteger(r.seq)&&r.seq>=0&&r.seq<proof.eventCount&&Number.isFinite(r.time)),'回放引用了当前原会话以外的模型请求')
  const fingerprint=r=>JSON.stringify([r.sessionId,r.seq,r.time,r.provider,r.model,r.evidence])
  const actual=new Set(proof.requests.map(fingerprint))
  assert(actual.size===proof.requests.length&&(source.parentRequests??[]).every(r=>actual.has(fingerprint(r))),
    '原作业已记录的模型请求与回放证明不一致')
  return proof
}

async function jsonFile(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function maybeJson(path) {
  try { return await jsonFile(path) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function writeJson(path, value) {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + '\n', {mode:0o600, flag:'wx'})
    await rename(temp, path)
  } finally {
    await rm(temp, {force:true})
  }
}

function identity(code, name) {
  const match = typeof name === 'string' && /^(?:流程验收|技能矩阵) (S\d{2})｜/.exec(name)
  return match?.[1] === code && (name.endsWith('｜合成实例') || name.includes('｜合成验收 '))
}

export function validateScenarioSources(ledger, active) {
  assert.equal(ledger.length, scenarioCodes.length, '保留清单必须恰好包含 18 个合成场景')
  assert.equal(new Set(ledger.map(row => row.projectId)).size, scenarioCodes.length, '保留清单包含重复项目')
  const selected = new Map(ledger.map(row => [row.code, row]))
  return scenarioCodes.map(code => {
    const source = selected.get(code)
    assert(source && uuidPattern.test(source.projectId), `${code} 缺少可信的原测试项目 ID`)
    const project = active.find(row => row.id === source.projectId)
    assert(project && identity(code, source.name) && project.name === source.name,
      `${code} 不对应当前启用的已知合成场景，拒绝操作`)
    return {code, sourceId: project.id, name: project.name}
  })
}

function fingerprints(materials) {
  return materials.map(material => JSON.stringify([
    material.filename, material.relativePath ?? material.relative_path ?? material.filename,
    material.sha256, Number(material.bytes),
  ])).sort()
}

export async function recheckOriginals(folder,scenario,current,api){
  assert.deepEqual(fingerprints(current.materials),fingerprints(scenario.materials),'本次复验的原件已变更')
  const result=[]
  for(const file of scenario.materials){
    const material=current.materials.find(m=>(m.relativePath??m.relative_path??m.filename)===file.relativePath)
    const path=join(folder,'originals',basename(file.file))
    const [saved,live]=await Promise.all([readFile(path),api.binary('/projects/'+current.id+'/materials/'+material.id)])
    assert(saved.length===file.bytes&&live.length===file.bytes&&sha256(saved)===file.sha256&&sha256(live)===file.sha256,'本轮项目原件或本地保全副本哈希不一致')
    const row={sourceId:material.id,sourceMaterialId:file.sourceMaterialId,filename:file.filename,relativePath:file.relativePath,
      contentHash:file.sha256,bytes:file.bytes}
    if(/\.(?:txt|md|csv|tsv|json|geojson|yaml|yml)$/i.test(file.filename)){
      try{row.text=new TextDecoder('utf-8',{fatal:true}).decode(live)}catch{/* The byte hash remains verified. */}
    }else if(/\.pdf$/i.test(file.filename)){
      try{row.text=(await promisify(execFile)('pdftotext',['-layout',path,'-'],{timeout:60_000,maxBuffer:16*1024*1024,encoding:'utf8'})).stdout}
      catch{/* A numerical claim still requires the quoted text to be available and verified. */}
    }
    result.push(row)
  }
  return result
}

export function assertSourceOnly(state, reviewedMaterials) {
  assert.deepEqual(fingerprints(state.materials), fingerprints(reviewedMaterials), '新项目材料和核验清单不一致')
  assert.equal(state.jobs.length, 0, '新项目已有历史任务')
  assert.equal(state.annotations.length, 0, '新项目已有历史批注')
  assert.equal(state.outline.version, 0, '新项目不是初始章节状态')
  assert.equal(state.workflow.current, null, '新项目已有文稿')
  assert.equal(state.workflow.visuals.current, null, '新项目已有图文成果')
  assert.equal(state.workflow.history.length, 0, '新项目已有文稿版本')
  assert.equal(state.workflow.visuals.history.length, 0, '新项目已有图文版本')
  assert.equal((state.core?.proposals ?? []).length, 0, '新项目已有历史提案')
  assert(!state.workflow.agentRun&&!state.workflow.layoutCheckpoint,'新项目已有逐节研究或排版断点')
}

export async function readPlatformResource(operation,pause=delay){
  const waits=[500,1500,3500,7000,12000]
  for(let attempt=0;;attempt++){
    try{return await operation()}
    catch(error){
      const transient=error instanceof TypeError||['TimeoutError','AbortError'].includes(error.name)||
        [502,503,504].includes(error.status)||error instanceof SyntaxError&&error.message.includes('Unexpected end of JSON')
      if(!transient||attempt===waits.length)throw error
      await pause(waits[attempt])
    }
  }
}

function makeApi(token) {
  async function request(path, options = {}) {
    const {method = 'GET', json, bytes, timeout = 90_000} = options
    assert(path.startsWith('/') && !path.startsWith('//'))
    const response = await fetch(origin + '/api' + path, {
      method,
      headers:{
        Authorization:'Bearer '+token,
        ...(json === undefined ? {} : {'Content-Type':'application/json'}),
        ...(bytes === undefined ? {} : {'Content-Type':'application/octet-stream'}),
      },
      body:json === undefined ? bytes : JSON.stringify(json),
      signal:AbortSignal.timeout(timeout),
      redirect:'error',
    })
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      const error = new Error(`${method} ${path.split('?')[0]} HTTP ${response.status} ${problem.error ?? ''}`)
      error.status = response.status
      throw error
    }
    return response
  }
  return {
    json:async (path, body) => body===undefined?readPlatformResource(async()=>(await request(path)).json()):(await request(path,{method:'POST',json:body})).json(),
    binary:(path, timeout) => readPlatformResource(async()=>Buffer.from(await (await request(path,{timeout})).arrayBuffer())),
    upload:async (id, fields, bytes) => (await request(`/projects/${id}/materials?${new URLSearchParams(fields)}`, {method:'POST', bytes})).json(),
  }
}

async function snapshot(api, install, dir, ledgerFile, runId, revalidate=false,selectedCodes=scenarioCodes) {
  const manifestPath = join(dir, 'manifest.json')
  const existing = await maybeJson(manifestPath)
  if (existing) {
    assert.equal(existing.runId, runId)
    assert.equal(existing.installation, install)
    assert.equal(existing.origin, origin)
    assert.deepEqual(existing.scenarios.map(s=>s.code),scenarioCodes,'原件清单缺少已锁定的场景')
    if(revalidate){
      const active=await api.json('/projects')
      for(const s of existing.scenarios){
        const folder=join(dir,s.code),progress=await maybeJson(join(folder,'checkpoint.json'))
        const id=progress?.archivedAt?progress.projectId:s.sourceId
        assert(active.some(p=>p.id===id&&identity(s.code,p.name)),'预检来源或本批替换实例已不在活动清单')
        await recheckOriginals(folder,s,await api.json('/projects/'+id+'/state'),api)
      }
    }
    return existing
  }
  const ledger = await jsonFile(ledgerFile)
  const sources = validateScenarioSources(ledger.rows ?? ledger, await api.json('/projects'))
  const scenarios = []
  for (const source of sources) {
    const state = await api.json(`/projects/${source.sourceId}/state`)
    assert(identity(source.code, state.name) && state.name === source.name, `${source.code} 项目身份已变化`)
    if(selectedCodes.includes(source.code))assert(!state.jobs.some(activeJob), `${source.code} 旧项目还有正在执行的任务`)
    assert(state.materials.length > 0, `${source.code} 缺少原始材料`)
    const metadata = Object.fromEntries(['type','location','regionDetail','brief'].map(key => [key, typeof state[key] === 'string' ? state[key] : '']))
    const folder = join(dir, source.code, 'originals')
    await mkdir(folder, {recursive:true, mode:0o700})
    const materials = []
    for (const material of state.materials) {
      assert(uuidPattern.test(material.id), '原始材料 ID 无效')
      const content = await api.binary(`/projects/${source.sourceId}/materials/${material.id}`)
      assert.equal(content.length, Number(material.bytes), `${source.code} 原件字节数不一致`)
      assert.equal(sha256(content), material.sha256, `${source.code} 原件 SHA256 不一致`)
      const name = material.id + '.bin'
      await writeFile(join(folder, name), content, {mode:0o600})
      materials.push({
        sourceMaterialId:material.id, file:name, filename:material.filename,
        relativePath:material.relativePath ?? material.relative_path ?? material.filename,
        bytes:content.length, sha256:material.sha256,
      })
    }
    scenarios.push({...source, metadata, materials})
    console.log(source.code, materials.length, '原始材料已核验，未创建项目')
  }
  const manifest = {runId, origin, installation:install, capturedAt:new Date().toISOString(), scenarios}
  await writeJson(manifestPath, manifest)
  return manifest
}

export async function updateActiveScenario(path,manifest,scenario,checkpoint,api){
  assert(checkpoint.archivedAt&&checkpoint.projectId!==scenario.sourceId,'只有已核验并完成替换的独立项目可以更新活动清单')
  const stored=await maybeJson(path)
  const rows=stored?.rows??manifest.scenarios.map(s=>({code:s.code,projectId:s.sourceId,name:s.name}))
  const previous=rows.find(row=>row.code===scenario.code)
  assert(previous?.name===scenario.name&&[scenario.sourceId,checkpoint.projectId].includes(previous.projectId),
    '当前活动清单对应其他批次实例，停止替换')
  if(stored&&previous.projectId===checkpoint.projectId)return
  const updated=rows.map(row=>row.code===scenario.code?{...row,projectId:checkpoint.projectId}:row)
  validateScenarioSources(updated,await api.json('/projects'))
  await writeJson(path,{runId:manifest.runId,updatedAt:new Date().toISOString(),rows:updated})
}

export function scopedRunner({api,dir,runId,scenario,waitMinutes,until='presentation',keepPrior=false,choice,retry,continueLayout,resumeDossier,resumeOutline,repairSections,audit,program,stageGapSeconds=0,preparedOnly=false}) {
  const sc = join(dir, scenario.code)
  const checkpoint = join(sc, 'checkpoint.json')
  const logPath = join(sc, 'events.jsonl')
  let run,observingStage,verifiedOriginals,failureEvidence={}
  const requestId = step => 'fresh-' + sha256(JSON.stringify([runId, scenario.sourceId, step])).slice(0,40)
  const save = () => writeJson(checkpoint, run)
  const state = async () => {
    const current=await api.json(`/projects/${run.projectId}/state`)
    assert.equal(current.id,run.projectId,'状态来自其他项目')
    assert(current.id!==scenario.sourceId&&identity(scenario.code,current.name),'本轮项目不是独立、新建的同场景合成实例')
    if(run.requests.create?.body.name)assert.equal(current.name,run.requests.create.body.name,'项目名与本轮创建记录不匹配')
    if(run.cleanAt)assert.deepEqual(fingerprints(current.materials),fingerprints(scenario.materials),'本轮原件与清零核验记录不一致')
    return current
  }
  async function originals(){
    if(!verifiedOriginals)verifiedOriginals=await recheckOriginals(sc,scenario,await state(),api)
    return verifiedOriginals
  }
  async function note(event, data={}) {
    const entry = {at:new Date().toISOString(), code:scenario.code, event, ...data}
    await appendFile(logPath, JSON.stringify(entry)+'\n', {mode:0o600})
    console.log(scenario.code, event, JSON.stringify(data))
  }
  async function change(step, path, body) {
    let submitted=run.requests[step]
    if(!submitted){
      const attempt=run.jobAttempts?.[step]?.length??0
      submitted={path, body:{requestId:requestId(attempt?`${step}-retry-${attempt}`:step),...body}}
      run.requests[step]=submitted
      await save()
    }
    assert.equal(submitted.path,path)
    return api.json(path,submitted.body)
  }
  async function waitJob(stage,id) {
    observingStage=stage
    const deadline = Date.now()+waitMinutes*60_000
    let last
    while(Date.now()<deadline){
      let current
      try{current=await state()}catch(error){
        if(error.status>=500||error instanceof TypeError||error.name==='TimeoutError'){
          await delay(4000)
          continue
        }
        throw error
      }
      const job=current.jobs.find(row=>row.id===id)
      assert(job,`平台未返回该任务 ${id}`)
      const position=job.status+':' +(job.progress?.stage??'')
      if(position!==last){
        last=position
        await note(stage,{jobId:id,status:job.status,progress:job.progress?.label,error:job.error})
      }
      if(!activeJob(job)){
        if(!['research','presentation'].includes(stage)&&job.status!=='completed'&&!(stage==='dossier'&&job.status==='partial'))throw Error(`${stage}: ${job.error??job.status}`)
        return current
      }
      await delay(4000)
    }
    throw Object.assign(Error(`观察 ${stage} 已到时限，使用相同批次继续核对作业 ${id}`),{code:'OBSERVATION_TIMEOUT'})
  }
  async function stage(step, path, body) {
    observingStage=step
    const previous=run.jobAttempts?.[step]?.at(-1)
    if(previous?.recovery==='outline-replay'){
      const [origin]=outlineReplayChain(run,step,previous.jobId,previous.request)
      const {requestId,...frozen}=origin.request.body
      body={...frozen,resumeOutlineJobId:origin.jobId}
    }
    if(previous?.recovery==='section-repair')body=sectionRepairBody(run,step)
    let job=run.jobs[step]
    if(!job){
      if(stageGapSeconds&&!body.resumeDossierJobId&&!body.resumeOutlineJobId&&!run.requests[step]&&retrySteps.includes(step)){
        const remaining=remainingStageGap(run,(await state()).jobs,step,stageGapSeconds)
        if(remaining){
          await note('stage-gap',{stage:step,seconds:Math.ceil(remaining/1000)})
          await delay(remaining)
        }
      }
      const queued=await change(step,`/projects/${run.projectId}/${path}`,body)
      assert(uuidPattern.test(queued.id), `${step} 未返回任务 ID`)
      job=run.jobs[step]=queued.id
      await save()
    }
    return waitJob(step,job)
  }
  async function reset(){
    const freshName=keepPrior ? scenario.name.split('｜合成验收 ')[0].slice(0,113-runId.length)+'｜合成验收 '+runId : scenario.name
    if(!run.projectId){
      const source=(await api.json('/projects')).find(p=>p.id===scenario.sourceId)
      assert(source&&source.name===scenario.name&&identity(scenario.code,source.name),'来源项目已被替换或更名，请重新核对活动清单')
      const fresh=await change('create','/projects',{name:freshName,metadata:scenario.metadata})
      assert(fresh.id!==scenario.sourceId&&uuidPattern.test(fresh.id)&&fresh.name===freshName,'项目创建返回无效')
      run.projectId=fresh.id
      await save()
    }
    if(!run.cleanAt){
      const before=await state()
      assertSourceOnly(before,before.materials)
      for(const file of scenario.materials){
        const bytes=await readFile(join(sc,'originals',basename(file.file)))
        assert.equal(sha256(bytes),file.sha256,'本地快照文件发生变化')
        assert.equal(bytes.length,file.bytes,'本地快照文件长度发生变化')
        const responses=before.materials.filter(m=>(m.relativePath??m.filename)===file.relativePath)
        if(responses.length){
          assert.equal(responses.length,1,'发现重复快照上传')
          assert.equal(responses[0].sha256,file.sha256,'新项目出现非原始材料')
          continue
        }
        const current=await state()
        const uploaded=await api.upload(run.projectId,{
          requestId:requestId('upload-'+file.sourceMaterialId),baseRevision:current.revision,
          filename:file.filename,relativePath:file.relativePath,
        },bytes)
        assert.equal(uploaded.sha256,file.sha256,'新项目上传哈希不一致')
      }
      const fresh=await state()
      assertSourceOnly(fresh,scenario.materials)
      const [dossier,bindings,artifacts]=await Promise.all([
        api.json(`/projects/${fresh.id}/dossier`),api.json(`/projects/${fresh.id}/layout-bindings`),api.json(`/projects/${fresh.id}/artifacts`),
      ])
      assert.equal(dossier.revision,0,'新项目已有历史总档')
      assert.equal(bindings.revision,0,'新项目已有历史版式')
      assert.equal(artifacts.length,0,'新项目已有历史成果')
      run.cleanAt=new Date().toISOString()
      await writeJson(join(sc,'baseline.json'),{
        projectId:fresh.id,outlineVersion:fresh.outline.version,workflow:fresh.workflow.current,
        jobs:fresh.jobs.length,annotations:fresh.annotations.length,dossierRevision:dossier.revision,
        layoutRevision:bindings.revision,artifacts:artifacts.length,sourceFiles:fingerprints(fresh.materials),
      })
      await save()
      await note('clean-baseline',{projectId:fresh.id,sourceId:scenario.sourceId,materials:fresh.materials.length})
    }
    if(!keepPrior&&!run.archivedAt){
      const active=await api.json('/projects')
      const prior=active.find(project=>project.id===scenario.sourceId)
      const fresh=active.find(project=>project.id===run.projectId)
      assert(fresh&&fresh.name===scenario.name,'新项目不可用，旧实例继续保留在总览')
      if(prior){
        assert(prior.name===scenario.name&&identity(scenario.code,prior.name),'旧项目身份已变化，拒绝归档')
        const oldState=await api.json(`/projects/${scenario.sourceId}/state`)
        assert.deepEqual(fingerprints(oldState.materials),fingerprints(scenario.materials),'旧项目复测预检后新增或修改了资料，停止归档')
        assert(!oldState.jobs.some(activeJob),'旧项目正在运行本轮之外的任务，停止归档')
        run.archiveIntent={sourceId:scenario.sourceId,at:new Date().toISOString()}
        await save()
        await api.json(`/projects/${scenario.sourceId}/archive`,{archived:true})
      }else assert(run.archiveIntent?.sourceId===scenario.sourceId,'旧项目已由其他操作替换，停止更新活动实例')
      run.archivedAt=new Date().toISOString()
      await save()
      await note('prior-archived',{sourceId:scenario.sourceId,projectId:run.projectId})
    }
  }
  async function writeOutcome(outcome,evidence={}){
    const requests=[...Object.entries(run.jobs).map(([step,jobId])=>({jobId,requestId:run.requests[step]?.body.requestId})),
      ...Object.values(run.jobAttempts??{}).flat().map(a=>({jobId:a.jobId,requestId:a.request.body.requestId}))]
    let jobProvenance=[],originalChecks=[]
    try{originalChecks=(await originals()).map(({text,...source})=>source)}
    catch(error){
      if(outcome!=='technical-failure')throw error
      evidence={...evidence,sourceVerificationError:error.message}
    }
    if(audit){
      try{jobProvenance=await audit.provenance(run.projectId,requests)}
      catch(error){
        if(outcome!=='technical-failure')throw error
        evidence={...evidence,provenanceError:error.message}
      }
    }
    const receipt={
      schemaVersion:2,code:scenario.code,runId,projectId:run.projectId,priorProjectId:scenario.sourceId,
      observedAt:new Date().toISOString(),cleanAt:run.cleanAt,archivedAt:run.archivedAt,keepPrior,
      materials:scenario.materials.map(({sourceMaterialId,filename,relativePath,sha256,bytes})=>({sourceMaterialId,filename,relativePath,sha256,bytes})),
      jobs:{...run.jobs},jobAttempts:run.jobAttempts??{},choice,expected:choice?.expected??[],outcome,expectedBranch:choice?.expected?.includes(outcome)??false,
      outlineDecisionRecord:choice?{submittedBy:'scenario-acceptance-runner',declaredAuthority:choice.authorization?.kind??null,source:choice.authorization?.source??null,
        confirmOutline:choice.confirmOutline,confirmationRequestId:run.requests['outline-confirm']?.body?.requestId??null}:null,
      platformProduction:{platform:'Pre-design Web',workflowJobId:evidence.sourceJobId??null,publicationJobId:evidence.deliveryJobId??null,
        roleSessions:(evidence.research?.attempts??[]).filter(a=>a.sessionId&&a.actualRoute&&a.requests?.length)
          .map(({jobId,taskId,attemptId,role,kind,sessionId,actualRoute})=>({jobId,taskId,attemptId,role,kind,sessionId,actualRoute}))},
      program,jobProvenance,originalChecks,...(run.dossierReplay?{dossierReplay:run.dossierReplay}:{}),
      ...(run.outlineReplays?{outlineReplays:run.outlineReplays}:{}),humanReview:{status:'pending'},...evidence,
    }
    const filename=join(sc,'receipt.json'),previous=await maybeJson(filename)
    if(previous){
      const archives=join(sc,'receipt-history')
      await mkdir(archives,{recursive:true,mode:0o700})
      await writeJson(join(archives,sha256(JSON.stringify(previous))+'.json'),previous)
    }
    await writeJson(filename,receipt)
    await note('outcome',{outcome,expectedBranch:receipt.expectedBranch,projectId:run.projectId,jobs:run.jobs})
    return receipt
  }
  async function stageOutline(current,step){
    const filename=join(sc,'outline-'+step+'.json'),jobId=run.jobs[step]
    const saved=await maybeJson(filename)
    if(saved){
      assert(saved.runId===runId&&saved.projectId===current.id&&saved.jobId===jobId,'目录记录不属于这次作业')
      if(resumeOutline&&until===step)assert((saved.replay?.requestedJobId??saved.replay?.sourceJobId)===resumeOutline&&current.outline.lastJob?.id===jobId&&
        current.outline.version===saved.outline.version,'工作台当前目录已由后续版本替换')
      return saved
    }
    assert(jobId&&current.outline.lastJob?.id===jobId&&current.outline.draft&&current.outline.version>0,'目录推荐或核对缺少本轮作业或版本依据')
    const previous=run.jobAttempts?.[step]?.at(-1)
    let replay
    if(previous?.recovery==='outline-replay'){
      const chain=outlineReplayChain(run,step,previous.jobId,previous.request)
      const records=await audit.provenance(run.projectId,[...outlineAuditRefs(chain),{jobId,requestId:run.requests[step].body.requestId}])
      const {origin}=verifyOutlineChain(run,step,chain,records)
      const job=records.find(j=>j.id===jobId),result=current.jobs.find(j=>j.id===jobId)?.result
      const frozen=previous.sourceEvidence,oldBody=chain[0].request.body
      assert(origin?.projectId===run.projectId&&origin.status===previous.status&&origin.planningMode===step&&job?.projectId===run.projectId&&job.status==='completed'&&
        job.planningMode===step&&job.outlineSourceJobId===origin.id&&job.replayedFromJobId===origin.id&&result?.replayedFromJobId===origin.id&&
        result.outlineVersion===current.outline.version&&job.publishedOutlineVersion===current.outline.version&&job.outlineBaseVersion===oldBody.outlineVersion&&
        current.outline.version===oldBody.outlineVersion+1&&job.replayEventCount===result.eventCount&&result.eventCount>0&&
        job.assessmentSkillHash===frozen.assessmentSkillHash&&current.outline.currentInputHash===frozen.outlineInputHash&&
        job.outlineInputHash===frozen.outlineInputHash&&!job.parentRequests?.length&&job.reservations===0,
        '目录回放与原模型作业、提交范围、新版本或零新增调用的收执不同')
      assert.deepEqual(job.planningDossier,frozen.planningDossier,'回放作业引用了其他总档')
      assert.deepEqual(current.outline.planning?.dossier,frozen.planningDossier,'已保存目录未绑定原总档')
      assert.deepEqual(origin.parentRequests,frozen.parentRequests,'原模型请求收执已变化')
      if(step==='check'){
        assert.deepEqual(current.outline.flow,oldBody.flow,'回放后报送顺序发生变化')
        assert.deepEqual(job.submittedFlow,oldBody.flow,'回放作业未采用来源的报送顺序')
      }
      replay={stage:step,sourceJobId:origin.id,requestedJobId:previous.jobId,failedReplayJobIds:chain.slice(1).map(a=>a.jobId),
        jobId,sourceRequests:origin.parentRequests,sourcePolicyRevision:origin.policyRevision,
        eventCount:result.eventCount,dossier:frozen.planningDossier,outlineInputHash:frozen.outlineInputHash,reservations:job.reservations,
        parentRequests:job.parentRequests??[],submittedFlow:oldBody.flow??null,jobProvenance:records}
      const replays=run.outlineReplays??={}
      replays[step]=replay
      await save()
    }
    const receipt={code:scenario.code,runId,projectId:current.id,jobId,outline:current.outline,program,choice,
      ...(replay?{replay,jobProvenance:replay.jobProvenance}:audit?{jobProvenance:await audit.provenance(run.projectId,[{jobId,requestId:run.requests[step].body.requestId}])}:{})}
    await writeJson(filename,receipt)
    await note('outline-'+step,{projectId:current.id,jobId,version:current.outline.version})
    return receipt
  }
  async function sectionAncestors(step,sourceAudit){
    const previousAttempts=run.jobAttempts?.[step]??[]
    const chain=[],priorIds=new Set(),priorAudits=[],sectionRepairs=[]
    let child=sourceAudit,next=child.run?.sourceJobId
    if(run.requests[step].body.recoverSectionRunJobId)assert(next===run.requests[step].body.recoverSectionRunJobId&&
      sourceAudit.job.payload.sectionRecovery?.jobId===next,'返修尚未形成与指定来源绑定的逐节作业')
    while(next){
      const prior=previousAttempts.find(a=>a.jobId===next)
      assert(prior&&!priorIds.has(next),'本批之外的研究复用来源或来源循环')
      const old=await audit.load(run.projectId,next)
      assert(old.run&&old.job.id===next&&old.job.requestId===prior.request.body.requestId&&old.run.projectId===run.projectId&&
        old.run.planHash===child.run.planHash&&old.run.policyRevision===child.run.policyRevision&&old.run.outlineVersion===child.run.outlineVersion,
        '复用来源的研究范围或版本不一致')
      if(child.job.payload.sectionRecovery){
        assert(prior.recovery==='section-repair'&&prior.contractHash===old.job.payload.sectionContractHash&&prior.inputHash===old.run.inputHash&&
          prior.dossierHash===old.dossier?.snapshotHash,'逐节返修的来源与本批显式记录不一致')
        sectionRepairs.unshift({...verifySectionRepairPair(child,old,prior.eligible),eligible:prior.eligible})
      }else assert.equal(old.run.inputHash,child.run.inputHash,'普通逐节复用采用了不同输入')
      priorIds.add(next);priorAudits.unshift(old);chain.unshift(...old.attempts);child=old;next=old.run.sourceJobId
    }
    for(const repair of sectionRepairs){
      const i=priorAudits.findIndex(a=>a.job.id===repair.sourceJobId)
      for(const proof of (repair.eligible??[]).filter(e=>e.localPreflights?.length))verifyUnbilledAncestor(proof,priorAudits[i],priorAudits.slice(0,i))
    }
    return {chain,priorIds,priorAudits,sectionRepairs}
  }
  async function generate() {
    let current=await state()
    let dossier=await api.json(`/projects/${current.id}/dossier`)
    const previous=run.jobAttempts?.dossier?.at(-1)
    const replay=previous?.recovery==='dossier-replay'?previous:null
    assert(run.jobs.dossier||run.requests.dossier||replay||!dossier.revision,'本项目已有未关联本批请求的资料总档')
    if(run.jobs.dossier||run.jobAttempts?.dossier?.length||!dossier.revision||dossier.hasUnmergedInputs){
      let body={baseRevision:current.revision,expectedDossierRevision:dossier.revision,inputHash:dossier.inputHash}
      if(replay){
        const {requestId,...frozen}=replay.request.body
        if(!run.requests.dossier&&!run.jobs.dossier){
          assertDossierReplayInputs(current,dossier,frozen,replay.jobId)
        }
        body={...frozen,resumeDossierJobId:replay.jobId}
      }
      current=await stage('dossier','dossier/sync',body)
      dossier=await api.json(`/projects/${current.id}/dossier`)
      assert(dossierReadyForRound(dossier,run),'本轮原件或新增资料尚未全部整理')
      if(replay){
        const jobId=run.jobs.dossier
        const records=await audit.provenance(run.projectId,[{jobId:replay.jobId,requestId:replay.request.body.requestId},
          {jobId,requestId:run.requests.dossier.body.requestId}])
        const source=records.find(j=>j.id===replay.jobId),job=records.find(j=>j.id===jobId)
        assert(source?.kind==='dossier'&&source.status===replay.status&&job?.kind==='dossier'&&jobId!==replay.jobId&&
          ['completed','partial'].includes(job.status)&&job.dossierSourceJobId===replay.jobId&&!job.parentRequests?.length&&job.reservations===0,
          '总档回放缺少原作业绑定、成功终态或零新增调用与计费依据')
        const version=dossier.versions?.find(v=>v.job_id===jobId&&v.revision===dossier.revision)
        assert(version&&/^[a-f0-9]{64}$/.test(version.snapshot_hash),'发布的总档版本与回放作业未对应')
        const proof=dossierReplayProof(run.projectId,source,job,current.jobs.find(j=>j.id===jobId))
        run.dossierReplay={sourceJobId:replay.jobId,sourceStatus:source.status,jobId,revision:version.revision,
          snapshotHash:version.snapshot_hash,reservations:job.reservations,parentRequests:job.parentRequests??[],proof,jobProvenance:records}
        await save()
      }
    }
    if(until==='dossier'){
      await writeJson(join(sc,'dossier.json'),{runId,code:scenario.code,projectId:run.projectId,jobId:run.jobs.dossier,
        revision:dossier.revision,inputHash:dossier.inputHash,state:dossier.state,program,...(replay?{replay:run.dossierReplay}:{})})
      return
    }
    if(!run.jobs.recommend||(!run.jobs.check&&current.outline.status!=='confirmed')){
      assert(run.jobs.recommend||run.jobAttempts?.recommend?.at(-1)?.recovery==='outline-replay'||!current.outline.draft,'没有本批作业依据，不能采用现成目录')
      current=await stage('recommend','outline/draft',{
        baseRevision:current.revision,outlineVersion:current.outline.version,planningMode:'recommend',
        text:'本次为合成场景全新复测。请根据当前项目委托和原始材料独立判断适用章节、可交付任务与证据缺口。',
      })
    }
    const recommendation=await stageOutline(current,'recommend')
    if(until==='recommend')return
    assert(choice,'核对及后续步骤须提供本批次、当前场景的 --choices 文件')
    const selection=frozenSelection(recommendation.outline,choice)
    if(run.outlineSelection)assert.deepEqual(selection,{requiredToolReceipts:[],deliverable:'presentation',...run.outlineSelection},'核对已采用的报送范围、原件边界或授权来源已变化')
    else {run.outlineSelection=selection;await save()}
    if(!selection.flow.length){
      const {draft}=recommendation.outline
      const applicable=draft.chapters.filter(c=>c.disposition!=='exclude')
      const gaps=applicable.filter(c=>c.readiness==='blocked').map(({id,gaps,unlockWhen,canDo})=>({chapterId:id,gaps,unlockWhen,canDo}))
      const outcome=applicable.length&&gaps.length===applicable.length&&gaps.every(row=>row.gaps?.length&&row.unlockWhen?.length)?'business-hold':'awaiting-decision'
      return writeOutcome(outcome,{stage:'recommend',gaps,questions:draft.questions,version:recommendation.outline.version})
    }
    if(!run.jobs.check){
      const replayingCheck=run.jobAttempts?.check?.at(-1)?.recovery==='outline-replay'
      for(const task of replayingCheck?[]:selection.taskChoices){
        verifyTaskSelection(recommendation.outline,task)
        const key='task-'+task.chapterId+'-'+task.index
        if(!run.requests[key])verifyTaskSelection(current.outline,task)
        const {chapterId,index,action,text}=task
        await change(key,`/projects/${current.id}/outline/tasks`,{baseRevision:current.revision,version:current.outline.version,
          planningRevision:current.outline.planning.revision,chapterId,index,action,...(text?{text}:{})})
        current=await state()
      }
      const {outline}=current
      const priorCheck=run.jobAttempts?.check?.at(-1)?.jobId
      assert((outline.lastJob?.id===run.jobs.recommend&&outline.status==='draft'||priorCheck&&outline.lastJob?.id===priorCheck&&outline.status==='stale')
        &&!outline.planningInputsChanged,'推荐后资料或目录版本已变化')
      current=await stage('check','outline/draft',{
        baseRevision:current.revision,outlineVersion:outline.version,planningRevision:outline.planning.revision,planningMode:'check',flow:selection.flow,
        text:'按此轮合成委托核对所选章节，区分已核原件、条件性结论与仍需追问的资料。原件与研究边界：'+choice.sourceBoundary,
      })
    }else current=await waitJob('check',run.jobs.check)
    await stageOutline(current,'check')
    let outline=current.outline
    assert(outline.lastJob?.id===run.jobs.check&&outline.flowReviewed&&outline.status!=='stale','章节尚未完成当前批次核对')
    assert.deepEqual(outline.flow,selection.flow,'实际报送目录与本次选择不同')
    if(until==='check')return
    if(outline.status!=='confirmed'){
      const decisions=questionActions(outline,choice)
      for(const decision of decisions.deferred){
        await change('defer-'+decision.questionId,`/projects/${current.id}/outline/decisions`,{
          baseRevision:current.revision,version:outline.version,inputHash:outline.inputHash,questionId:decision.questionId,action:'skip',reason:decision.reason,
        })
        current=await state()
        outline=current.outline
      }
      if(decisions.pending.length||!choice.confirmOutline){
        return writeOutcome(decisions.outcome??'awaiting-decision',{stage:'check',outlineVersion:outline.version,flow:outline.flow,
          questions:decisions.pending,waivers:outline.waivers})
      }
      await change('outline-confirm',`/projects/${current.id}/outline/confirm`,{
        baseRevision:current.revision,version:outline.version,inputHash:outline.inputHash,
      })
      current=await state()
    }
    assert.equal(current.outline.status,'confirmed')
    assert(run.requests['outline-confirm'],'当前目录未关联本批明确授权的确认')
    const applied=questionActions(current.outline,choice)
    if(!choice.confirmOutline)return writeOutcome('awaiting-decision',{stage:'check',outlineVersion:current.outline.version,
      flow:current.outline.flow,questions:applied.pending,waivers:current.outline.waivers,reason:'本次选择未授权沿用已确认目录开展派单'})
    assert(!applied.pending.length&&!applied.deferred.length,'本轮声明的疑点决定与已确认目录的实际暂缓不同')
    const permission=run.requests['outline-confirm']?.body
    assert(permission?.version===current.outline.version&&permission.inputHash===current.outline.currentInputHash,
      '确认请求不属于当前目录版本与原件')
    const researchOnly=selection.deliverable==='section-research',step=researchOnly?'research':'presentation'
    const context={stage:step,outlineVersion:current.outline.version,flow:current.outline.flow,
      outlineInputHash:current.outline.currentInputHash,questions:current.outline.draft.questions,waivers:current.outline.waivers,
      confirmedAt:current.outline.confirmedAt,confirmedBy:current.outline.confirmedBy,confirmationAuthority:choice.authorization}
    if(!researchOnly&&!run.publicationBaseline){
      assert(!run.requests.presentation&&!run.jobs.presentation,'已有请求缺少提交前的成果版本，不能将旧成果作为本批产物')
      const draft=current.workflow.current,deck=current.workflow.visuals.current
      run.publicationBaseline={draftId:draft?.id??null,draftVersion:draft?.version??0,visualId:deck?.id??null,visualVersion:deck?.version??0}
      await save()
    }
    if(continueLayout)assert(continueLayout===run.jobs.presentation,'指定的续排来源不在当前场景检查点中')
    let generated=researchOnly
      ?await stage(step,'workflow/section-research',{baseRevision:current.revision,outlineVersion:current.outline.version})
      :await stage(step,'workflow/presentation',scenarioPresentationMutation(current,choice))
    const sourceJobId=run.jobs[step],sourceJob=generated.jobs.find(j=>j.id===sourceJobId)
    assert(audit,'正式验收需要逐节存档的只读核验入口')
    const sourceAudit=await audit.load(run.projectId,sourceJobId)
    const auditFile='section-audit-'+sourceJobId+'.json'
    await writeJson(join(sc,auditFile),sourceAudit)
    failureEvidence={...context,sourceJobId,sourceJobStatus:sourceJob.status,auditFile}
    const {chain,priorIds,priorAudits,sectionRepairs}=await sectionAncestors(step,sourceAudit)
    const research=verifySectionEvidence(generated,{...sourceAudit,attempts:[...chain,...sourceAudit.attempts]},
      {projectId:run.projectId,jobId:sourceJobId,requestId:run.requests[step].body.requestId,priorJobIds:[...priorIds],priorAudits,researchOnly,
        originals:(await originals()).filter(s=>typeof s.text==='string')})
    if(sectionRepairs.length)research.repairs=sectionRepairs
    const researchFile='section-evidence-'+sourceJobId+'.json'
    await writeJson(join(sc,researchFile),research)
    const details={...failureEvidence,jobId:sourceJobId,researchFile,research}
    failureEvidence=details
    if(research.outcome!=='research-approved'){
      assert(!run.jobs.layout&&!sourceJob.result?.visualId,'阻断与下游发布状态不一致')
      return writeOutcome(research.outcome,details)
    }
    if(researchOnly){
      const {outcome,...extra}=researchDeliverable(generated,sourceJobId,research,choice)
      return writeOutcome(outcome,{...details,...extra})
    }
    let deliveryJobId=sourceJobId
    if(run.jobs.layout||continueLayout){
      assert(continueLayout===undefined||continueLayout===sourceJobId,'续排来源与本批已保存稿件不同')
      if(!run.layoutSource){
        const body=layoutContinuation(generated,sourceJobId,continueLayout)
        run.layoutSource={sourceJobId:body.sourceJobId,draftId:generated.workflow.layoutCheckpoint.draftId,
          outlineVersion:body.outlineVersion,media:sourceAudit.media}
        await save()
      }
      const source=run.layoutSource
      assert(source.sourceJobId===sourceJobId&&source.outlineVersion===generated.outline.version,'检查点不属于本轮稿件')
      if(!run.requests.layout)layoutContinuation(generated,sourceJobId,source.sourceJobId)
      generated=await stage('layout','workflow/presentation/continue-layout',{
        baseRevision:generated.revision,outlineVersion:source.outlineVersion,sourceJobId})
      deliveryJobId=run.jobs.layout
      const layout=await audit.load(run.projectId,deliveryJobId)
      assert(layout.job.id===deliveryJobId&&layout.job.projectId===run.projectId&&layout.job.requestId===run.requests.layout.body.requestId&&
        layout.job.payload.resumeLayoutJobId===sourceJobId&&layout.job.payload.layoutDraftId===source.draftId&&
        layout.job.policyRevision===sourceAudit.job.policyRevision&&!layout.run&&!layout.attempts.length&&
        !layout.job.parentRequests?.length&&layout.job.reservations===0,'续排作业缺少来源绑定或产生了新的模型任务')
      assert.deepEqual(layout.media,source.media,'仅排版后媒体任务或原图哈希发生变化')
      details.layout={jobId:deliveryJobId,sourceJobId,draftId:source.draftId,reusedMedia:source.media}
    }else if(sourceJob.status!=='completed'){
      return writeOutcome('technical-failure',{...details,error:sourceJob.error,layoutCheckpoint:generated.workflow.layoutCheckpoint??null})
    }
    const artifacts=await api.json('/projects/'+run.projectId+'/artifacts')
    const published=verifyPublication(generated,{sourceJobId,deliveryJobId,layoutDraftId:run.layoutSource?.draftId,baseline:run.publicationBaseline},research,artifacts)
    const artifactPath='/projects/'+run.projectId+'/artifacts/'
    const [html,pdf]=await Promise.all([api.binary(artifactPath+published.htmlId,180000),api.binary(artifactPath+published.pdfId,240000)])
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-','平台导出没有有效 PDF 文件头')
    const checked=inspectMarkup(html,generated.workflow.visuals.current,published.pageIds)
    const pdfPath=join(sc,'presentation.pdf')
    await writeFile(pdfPath,pdf,{mode:0o600})
    await writeFile(join(sc,'presentation.html'),html,{mode:0o600})
    const pdfPages=await pdfPageCount(pdfPath)
    const toolsUsed=new Set(research.sections.flatMap(s=>s.toolExecutions.map(e=>e.tool)))
    const missingToolReceipts=selection.requiredToolReceipts.filter(tool=>!toolsUsed.has(tool))
    const error=missingToolReceipts.length?'交付缺少本场景约定的实际工具收执':
      checked.missingVisuals.length?'部分页面缺少实际可见的图像或图表':
      pdfPages!==published.pages?'PDF 页数与逐页发布记录不符':null
    return writeOutcome(error?'technical-failure':'delivery',{...details,...published,...checked,pdfPages,pdfSha256:sha256(pdf),
      platformDraftApproval:generated.workflow.current.approval,missingToolReceipts,error})
  }
  return async mode=>{
    run=(await maybeJson(checkpoint))??{runId,code:scenario.code,sourceId:scenario.sourceId,requests:{},jobs:{},keepPrior}
    assert.equal(run.sourceId,scenario.sourceId,'检查点对应其他场景原件')
    assert.equal(run.keepPrior??false,keepPrior,'同一批次的保留或替换旧项目选项必须一致')
    assert((!run.runId||run.runId===runId)&&(!run.code||run.code===scenario.code),'检查点对应其他批次或场景')
    const repairStep=run.outlineSelection?.deliverable==='section-research'?'research':'presentation'
    if(repairSections){
      const previous=run.jobAttempts?.[repairStep]?.at(-1)
      assert(until==='presentation'&&run.projectId&&run.cleanAt&&(run.archivedAt||keepPrior)&&run.requests['outline-confirm']&&
        (run.jobs[repairStep]===repairSections||previous?.jobId===repairSections&&previous.recovery==='section-repair'),
        '逐节返修须使用本批已有、已确认目录的当前失败或部分完成作业')
    }
    if(resumeDossier){
      assert(run.projectId&&run.cleanAt&&(run.archivedAt||keepPrior)&&
        (run.jobs.dossier===resumeDossier||run.jobAttempts?.dossier?.some(a=>a.jobId===resumeDossier&&a.recovery==='dossier-replay')),
        '总档回放只适用于已有干净实例检查点内的本批总档作业')
    }
    if(resumeOutline){
      const previous=run.jobAttempts?.[until]?.at(-1)
      assert(['recommend','check'].includes(until)&&run.projectId&&run.cleanAt&&(run.archivedAt||keepPrior)&&
        (run.jobs[until]===resumeOutline||previous?.jobId===resumeOutline&&previous.recovery==='outline-replay'),
        '目录回放只适用于本轮已有的推荐或核对检查点')
    }
    if(run.projectId)assert(run.requests.create?.body?.requestId===requestId('create'),'检查点的创建请求不属于本批次')
    for(const [step,request] of Object.entries(run.requests)){
      const n=run.jobAttempts?.[step]?.length??0
      assert.equal(request.body.requestId,requestId(n?step+'-retry-'+n:step),'作业请求不属于本批次或对应其他尝试')
    }
    for(const [step,history] of Object.entries(run.jobAttempts??{}))for(const [n,attempt] of history.entries()){
      assert.equal(attempt.request.body.requestId,requestId(n?step+'-retry-'+n:step),'历史尝试不属于本批次')
    }
    if(run.projectId&&audit?.verifyProject)await audit.verifyProject(run.projectId,requestId('create'))
    run.runId=runId
    run.code=scenario.code
    if(mode==='run')await mkdir(sc,{recursive:true,mode:0o700})
    if(mode==='run'&&preparedOnly)assert(run.projectId&&run.cleanAt&&(run.archivedAt||keepPrior),'运行阶段需要已核验的干净实例')
    else await reset()
    if(mode==='run'){
      if(audit){
        const recovered=await recoverSubmittedJobs(run,audit.findSubmitted)
        if(recovered.length){
          await save()
          await note('recovered-submission',{recovered})
        }
      }
      if(retry&&await prepareStageRetry(run,await state(),retry,()=>api.json(`/projects/${run.projectId}/jobs/${retry.jobId}/retry-evidence`))){
        await save()
        await note('explicit-retry',{stage:retry.step,previousJobId:retry.jobId,generation:run.jobAttempts[retry.step].length+1})
      }
      if(resumeDossier){
        const current=await state(),dossier=await api.json('/projects/'+run.projectId+'/dossier')
        if(prepareDossierReplay(run,current,resumeDossier,dossier)){
          await save()
          await note('dossier-replay-requested',{sourceJobId:resumeDossier,generation:run.jobAttempts.dossier.length+1})
        }
      }
      if(resumeOutline&&run.jobs[until]===resumeOutline){
        if(until==='check'){
          assert(choice&&run.outlineSelection,'核对回放须保留本批原选择')
          const original=await jsonFile(join(sc,'outline-recommend.json'))
          assert(original.runId===runId&&original.projectId===run.projectId&&original.jobId===run.jobs.recommend,'原目录推荐收据不属于当前批次')
          assert.deepEqual(frozenSelection(original.outline,choice),{requiredToolReceipts:[],deliverable:'presentation',...run.outlineSelection},
            '回放报送顺序、原件范围或本轮选择与原作业不同')
        }
        const chain=outlineReplayChain(run,until,resumeOutline,run.requests[until])
        const [current,dossier,records]=await Promise.all([state(),api.json('/projects/'+run.projectId+'/dossier'),
          audit.provenance(run.projectId,outlineAuditRefs(chain))])
        if(prepareOutlineReplay(run,current,dossier,until,resumeOutline,records)){
          await save()
          await note('outline-replay-requested',{stage:until,requestedJobId:resumeOutline,sourceJobId:chain[0].jobId,generation:run.jobAttempts[until].length+1})
        }
      }
      if(repairSections&&run.jobs[repairStep]===repairSections){
        assert(choice?.confirmOutline&&run.outlineSelection,'逐节返修需要沿用原选择文件和已许可的目录')
        const original=await jsonFile(join(sc,'outline-recommend.json'))
        assert(original.runId===runId&&original.projectId===run.projectId&&original.jobId===run.jobs.recommend,'原目录推荐不属于本批场景')
        assert.deepEqual(frozenSelection(original.outline,choice),{requiredToolReceipts:[],deliverable:'presentation',...run.outlineSelection},
          '当前返修范围、原件边界或目录授权与原作业不同')
        const [current,dossier,source]=await Promise.all([state(),api.json('/projects/'+run.projectId+'/dossier'),audit.load(run.projectId,repairSections)])
        const decisions=questionActions(current.outline,choice)
        assert(!decisions.pending.length&&!decisions.deferred.length&&dossierReadyForRound(dossier,run),'确认后出现新资料或待决定的问题')
        const {priorAudits}=await sectionAncestors(repairStep,source)
        if(prepareSectionRepair(run,current,dossier,repairStep,repairSections,source,priorAudits)){
          await save()
          await note('section-repair-requested',{stage:repairStep,sourceJobId:repairSections,generation:run.jobAttempts[repairStep].length+1})
        }
      }
      try{return await generate()}
      catch(error){
        const outcome=error.code==='OBSERVATION_TIMEOUT'?'running':'technical-failure'
        const receipt=await writeOutcome(outcome,{...failureEvidence,stage:observingStage??'startup',error:error.message})
        console.error(scenario.code,error.message)
        return receipt
      }
    }
  }
}

async function main(){
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    help:{type:'boolean',short:'h'},
    installation:{type:'string'},'run-id':{type:'string'},cases:{type:'string'},concurrency:{type:'string'},
    ledger:{type:'string'},'wait-minutes':{type:'string'},apply:{type:'boolean'},until:{type:'string'},'keep-prior':{type:'boolean'},choices:{type:'string'},
    'retry-stage':{type:'string'},'retry-job':{type:'string'},'continue-layout':{type:'string'},'stage-gap-seconds':{type:'string'},
    'resume-dossier':{type:'string'},'resume-outline':{type:'string'},'repair-sections':{type:'string'},
  }})
  if(values.help)return console.log(`正式合成场景验收

node scripts/run-clean-scenario-acceptance.mjs preflight --run-id ROUND
node scripts/run-clean-scenario-acceptance.mjs reset --run-id ROUND --cases S01,S09 --apply
node scripts/run-clean-scenario-acceptance.mjs run --run-id ROUND --cases S01,S09 --until recommend --apply
node scripts/run-clean-scenario-acceptance.mjs run --run-id ROUND --cases S01 --until check --choices decisions.json --apply
node scripts/run-clean-scenario-acceptance.mjs run --run-id ROUND --cases S01 --choices decisions.json --apply
node scripts/run-clean-scenario-acceptance.mjs status --run-id ROUND --cases S01,S09

preflight 读取 18 个来源并核验原件。reset 建立干净实例，核验后归档所选历史实例。--keep-prior 保留来源和原活动清单。
run 复用同批检查点。--until 可选 dossier、recommend、check、presentation。跨阶段继续时沿用 run-id 和原件快照。
--concurrency 1 --stage-gap-seconds 65 依次运行并按本场景实际结束时刻给下一次新模型调用留出间隔。
不同场景可分别继续。同一场景跨批互斥，旧版正在使用的全局锁会等到原进程释放。
--retry-stage dossier --retry-job 原作业UUID 只用于一个场景的可核实技术失败。可选阶段为 dossier、recommend、check、research、presentation。
--resume-dossier 原作业UUID 只回放该场景的总档。平台从原作业读取已结束的 DSH 回复，按冻结输入复核并记录新总档版本。
--resume-outline 本批最近失败作业UUID 配合 --until recommend 或 --until check 回放目录。失败回放可显式续一代，每次复用唯一原付费作业。核对时沿用原选择文件。
--repair-sections 本批当前逐节失败作业UUID 配合原选择文件，按原专项研究或整套图文入口派单。候选回放、字段返修、独立审核及父作业预约分别记录。
--continue-layout 原作业UUID 只从本批已保存的稿及图片续排。已有运行中作业由相同命令继续观察。
status 只读显示当前作业、本批回执和人工业务评审状态。

decisions.json 按批次及场景锁定选择，每个 taskChoices 项含 chapterId、index、expectedText、action 和可选的新版 text。
deferQuestions 按本次核对结果指明 questionId、原 prompt 及 reason。confirmOutline 记录这次目录采用授权。
deliverable 选择 presentation 或 section-research。预期分支可为 delivery、research-delivery、business-hold、awaiting-decision。
{"runId":"ROUND","scenarios":{"S09":{"sourceBoundary":"仅按所列经营参数复算","expected":["delivery","business-hold"],"flow":"recommended","confirmOutline":true,"taskChoices":[],"deferQuestions":[],"requiredToolReceipts":["preplanning_calculate"],"authorization":{"kind":"scenario-test","source":"本轮合成委托的预设决定"}}}}

目录建议和核对存于各场景的 outline-recommend.json 和 outline-check.json。receipt.json 记录当前结果，历次结果在 receipt-history 内。`)
  const [mode='preflight']=positionals
  assert(positionals.length<=1&&['preflight','reset','run','status'].includes(mode),'模式仅支持 preflight、reset、run 或 status')
  const resumeDossier=values['resume-dossier'],until=values.until??(resumeDossier?'dossier':'presentation'),keepPrior=values['keep-prior']??false
  assert(['dossier','recommend','check','presentation'].includes(until),'--until 请选择 dossier、recommend、check 或 presentation')
  assert(values['run-id']&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(values['run-id']),'必须指定可复用的 --run-id')
  if(['reset','run'].includes(mode))assert(values.apply,'请在核对 preflight 结果后明确使用 --apply')
  const installation=resolve(values.installation??process.cwd())
  const dir=join(installation,'.cache','presentation-acceptance-20261123',values['run-id'])
  const acceptance=join(installation,'.local','skill-acceptance','18流程-20261123')
  const currentLedger=join(acceptance,'active-scenario-projects.json')
  const cases=values.cases?.split(',')??scenarioCodes
  assert(cases.length&&cases.every(code=>scenarioCodes.includes(code))&&new Set(cases).size===cases.length,'--cases 必须是唯一的 S01–S18 编号列表')
  let retry
  const continueLayout=values['continue-layout']
  const resumeOutline=values['resume-outline']
  const repairSections=values['repair-sections']
  if(repairSections)assert(mode==='run'&&until==='presentation'&&cases.length===1&&uuidPattern.test(repairSections)&&
    !resumeOutline&&!resumeDossier&&!continueLayout&&!values['retry-stage']&&!values['retry-job'],'--repair-sections 需要单一场景及其本批原逐节作业号，请沿用原选择文件')
  if(resumeOutline)assert(mode==='run'&&['recommend','check'].includes(until)&&cases.length===1&&uuidPattern.test(resumeOutline)&&
    !resumeDossier&&!continueLayout&&!values['retry-stage']&&!values['retry-job'],'--resume-outline 需要一个场景、明确的 recommend 或 check 阶段及其原作业 UUID')
  if(resumeDossier)assert(mode==='run'&&until==='dossier'&&cases.length===1&&uuidPattern.test(resumeDossier)&&!continueLayout&&!values['retry-stage']&&!values['retry-job'],
    '--resume-dossier 需要一个场景、已结束的原总档作业号及单独的 dossier 阶段')
  if(continueLayout)assert(mode==='run'&&until==='presentation'&&cases.length===1&&uuidPattern.test(continueLayout)&&!values['retry-stage']&&!values['retry-job'],
    '--continue-layout 需要一个场景及本批真实来源作业 ID，并单独运行')
  if(values['retry-stage']||values['retry-job']){
    retry={step:values['retry-stage'],jobId:values['retry-job']}
    assert(mode==='run'&&cases.length===1&&retrySteps.includes(retry.step)&&uuidPattern.test(retry.jobId)
      &&retrySteps.indexOf(retry.step)<=retrySteps.indexOf(until),'--retry-stage 和 --retry-job 仅能指定一个场景、本轮范围内的阶段和旧作业 ID')
  }
  const choices=new Map()
  if(mode==='run'&&(!['dossier','recommend'].includes(until)||values.choices)){
    assert(values.choices,'核对目录、确认和交付需要 --choices 本轮选择文件')
    const book=await jsonFile(resolve(values.choices))
    for(const code of cases)choices.set(code,scenarioChoice(book,values['run-id'],code))
  }
  const concurrency=Number(values.concurrency??3),waitMinutes=Number(values['wait-minutes']??45)
  const stageGapSeconds=Number(values['stage-gap-seconds']??0)
  assert(Number.isSafeInteger(stageGapSeconds)&&stageGapSeconds>=0&&stageGapSeconds<=86_400,'--stage-gap-seconds 须为 0–86400 秒')
  assert(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=8,'--concurrency 须为 1–8')
  assert(Number.isInteger(waitMinutes)&&waitMinutes>=1&&waitMinutes<=180,'--wait-minutes 须为 1–180')
  const config=await jsonFile(join(installation,'.local','web','config.json'))
  const token=config.users.find(user=>user.role==='admin')?.token
  assert(token,'缺少平台验收账号')
  const api=makeApi(token)
  const audit=['run','status','reset'].includes(mode)?openScenarioAudit(config.database,config.worker):null
  if(mode==='status'){
    try{
      const manifest=await jsonFile(join(dir,'manifest.json'))
      assert(manifest.runId===values['run-id']&&manifest.origin===origin&&manifest.installation===installation,'当前批次与安装目录不匹配')
      for(const s of manifest.scenarios.filter(row=>cases.includes(row.code))){
        const sc=join(dir,s.code),[progress,receipt]=await Promise.all([maybeJson(join(sc,'checkpoint.json')),maybeJson(join(sc,'receipt.json'))])
        const requests=Object.entries(progress?.jobs??{}).map(([step,jobId])=>({jobId,requestId:progress.requests[step].body.requestId}))
        const latest=progress?.projectId?await audit.provenance(progress.projectId,requests):[]
        console.log(JSON.stringify({code:s.code,runId:manifest.runId,projectId:progress?.projectId??null,stageJobs:progress?.jobs??{},
          current:latest.map(({id,kind,status,error,finishedAt})=>({id,kind,status,error,finishedAt})),lastReceipt:receipt?.outcome??null,
          receiptAt:receipt?.observedAt??null,...(progress?.dossierReplay?{dossierReplay:{sourceJobId:progress.dossierReplay.sourceJobId,
            jobId:progress.dossierReplay.jobId,revision:progress.dossierReplay.revision,reservations:progress.dossierReplay.reservations}}:{}),
          humanReview:receipt?.humanReview??{status:'pending'}}))
      }
    }finally{await audit.close()}
    return
  }
  const program=mode==='run'?await programVersion(installation):null
  await mkdir(dir,{recursive:true,mode:0o700})
  const lockRoot=dirname(dir),runId=values['run-id']
  const recoveryOnly=!!(resumeDossier||resumeOutline||continueLayout||retry||repairSections)
  const withLedger=fn=>withLedgerLock(lockRoot,runId,waitMinutes,fn)
  try{
    const manifest=await withLedger(async()=>{
      if(recoveryOnly)assert(await maybeJson(join(dir,'manifest.json')),'续跑需要已有的本批原件清单与检查点')
      const savedLedger=await maybeJson(currentLedger)
      const ledger=resolve(values.ledger??(savedLedger?currentLedger:join(acceptance,'visual-coverage.json')))
      return snapshot(api,installation,dir,ledger,runId,mode==='preflight',cases)
    })
    if(mode==='preflight')return console.log('原件核验完成，未进行平台写入',dir)
    const pending=manifest.scenarios.filter(s=>cases.includes(s.code)),errors=[]
    async function executeScenario(scenario){
      const code=scenario.code
      return withScenarioLock(lockRoot,code,runId,async()=>{
        const runner=scopedRunner({api,dir,runId,scenario,waitMinutes,until,keepPrior,choice:choices.get(code),retry,continueLayout,
          resumeDossier,resumeOutline,repairSections,audit,program,stageGapSeconds,preparedOnly:true})
        try{
          if(!recoveryOnly){
            await withLedger(async()=>{
              await runner('reset')
              if(!keepPrior){
                const cp=await jsonFile(join(dir,code,'checkpoint.json'))
                await updateActiveScenario(currentLedger,manifest,scenario,cp,api)
              }
            })
          }
          if(mode==='run'){
            const receipt=await runner('run')
            if(receipt?.outcome&&!receipt.expectedBranch)errors.push(code)
          }
        }catch(error){
          await appendFile(join(dir,code,'events.jsonl'),JSON.stringify({at:new Date().toISOString(),code,event:'failed',step:mode,error:error.message})+'\n',{mode:0o600})
          throw error
        }
      })
    }
    await Promise.all(Array.from({length:Math.min(concurrency,pending.length)},async()=>{
      while(pending.length){
        const scenario=pending.shift()
        try{await executeScenario(scenario)}
        catch(error){errors.push(scenario.code);console.error(scenario.code,error.message)}
      }
    }))
    if(errors.length){
      console.error('以下场景本轮未完成',errors.sort().join('、'))
      process.exitCode=1
    }
  }finally{if(audit)await audit.close()}
}

async function programVersion(installation){
  const files=['web/app/src/server.mjs','web/app/src/section-agents.mjs','web/app/src/section-agent-store.mjs','web/app/src/workflow-store.mjs',
    'web/app/src/workflow-visual-store.mjs','web/worker/runtime.mjs','web/worker/section-agent-runner.mjs','web/app/src/presentation-request.mjs',
    'web/app/src/section-calculation.mjs','web/worker/section-agent-guard.mjs','web/app/src/research-matrix.mjs','web/app/src/dossier/capability-registry.json',
    'web/app/src/outline-contract.mjs','web/app/src/outline-store.mjs','web/app/src/outline-assessment.mjs','web/app/src/dossier/contract.mjs',
    'web/app/src/dossier/service.mjs','web/app/src/dossier/store.mjs','web/app/src/dossier/replay-transcript.mjs',
    'scripts/run-clean-scenario-acceptance.mjs','scripts/scenario-decisions.mjs','scripts/scenario-section-evidence.mjs','scripts/scenario-publication.mjs',
    'scripts/scenario-locks.mjs','scripts/scenario-section-recovery.mjs','scripts/scenario-scope-review.mjs','web/worker/section-attempt-replay.mjs',
    'web/app/src/section-recovery-source.mjs','web/app/src/section-research-lineage.mjs','web/app/src/section-response.mjs','web/worker/task-transcript.mjs']
  const hashes=Object.fromEntries(await Promise.all(files.map(async path=>[path,sha256(await readFile(join(installation,path)))])))
  const {stdout}=await promisify(execFile)('git',['-C',installation,'rev-parse','HEAD'],{encoding:'utf8'})
  const platformFiles=Object.entries(hashes).filter(([name])=>name.startsWith('web/'))
  const runnerFiles=Object.entries(hashes).filter(([name])=>name.startsWith('scripts/'))
  return {checkout:stdout.trim(),sourceFiles:hashes,platformSourceFingerprint:sha256(JSON.stringify(platformFiles)),
    runnerFingerprint:sha256(JSON.stringify(runnerFiles)),observedAt:new Date().toISOString()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(error=>{console.error(error.message);process.exitCode=1})
}
