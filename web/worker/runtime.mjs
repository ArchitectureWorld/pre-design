import {readDossierReplay} from '../app/src/dossier/replay-transcript.mjs'
import {runLayoutReference} from './layout-reference-runner.mjs'
import {runSectionAgent} from './section-agent-runner.mjs'
import {replaySectionAttempt,stoppedSectionProof,stoppedReviewProof} from './section-attempt-replay.mjs'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { MAX_PROJECT_EVIDENCE_CHILDREN } from './project-dsh-child-limit.mjs'
import { parse } from 'yaml'
import { mkdir, readFile, writeFile, mkdtemp, rm, realpath, readdir, stat } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { request } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { zstdDecompressSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import { validateSnapshot } from '../app/src/model-policy.mjs'
import { validateResearchSelection, validateReportSelection, validateReportSnapshot, reportModelRoles, publicBusinessData, researchError } from '../app/src/research-contract.mjs'
import { isolatedEnvironment, materializeModelRuntime } from './model-runtime.mjs'
import { materializeImageRuntime } from './image-runtime.mjs'
import { materializeSearchRuntime } from './search-runtime.mjs'
import { ComfyUIClient } from './comfyui-client.mjs'
import { readSearchAudit } from './search-audit.mjs'
import { readImageReceipts } from './image-receipts.mjs'
import {materialReadReceipts,publicWebReceipts} from './material-read-receipts.mjs'
import {agentActivity} from '../app/src/task-progress.mjs'
import { listProjectArtifacts, readProjectArtifact } from './research-artifacts.mjs'
const workerRoot = dirname(fileURLToPath(import.meta.url))
const signature = value => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex')
const terminal = new Set(['completed','partial','cancelled','failed','unreviewed'])

// This endpoint rejects full-capacity GLM reservations on bounded intake work.
// Flash Lite needs its verified reasoning allowance to return complete structured output.
function intakeOutputBudget(policy){
  const route=policy.routes.parent
  const cap=policy.models.find(m=>m.provider===route.primary?.provider&&m.model===route.primary?.model)?.maxOutputTokens
  if(!cap||!route.fallbacks.length)return policy
  const fallbacks=new Set(route.fallbacks.map(r=>r.provider+'\0'+r.model))
  return {...policy,models:policy.models.map(m=>m.provider==='SenseNova'&&m.model==='glm-5.3'&&fallbacks.has(m.provider+'\0'+m.model)?
    {...m,maxOutputTokens:Math.min(cap,m.maxOutputTokens??cap)}:m)}
}

// Frozen inputs let a read-only task start without carrying unrelated conversation turns.
function readOnlyTaskSession(project) {
  const kind=project.outline_task_session?'outline':project.workflow_task_session?'workflow':null
  if(!kind)return null
  if (!project.read_only || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(project.task_id)) {
    throw researchError('OUTLINE_TASK_READ_ONLY', 'OUTLINE_TASK_READ_ONLY: 核对必须绑定有效的只读作业。', 409)
  }
  return `${project.session_id}-${kind}-${project.task_id}`
}

// Recover only an explicit final text boundary. No arbitrary JSON extraction from prose.
export function workflowTerminalResponse(result) {
  const original = result.finalResponse
  if (typeof original !== 'string' || Buffer.byteLength(original) > 240000) return original
  const end = result.events?.findLast(event => event.type === 'turn/end')
  if (end?.data?.reason?.kind !== 'completed') return original
  const blocks = result.events.findLast(event => event.type === 'assistant/message')?.data?.message?.content
  if (!Array.isArray(blocks) || blocks.some(block => block?.type !== 'reasoning' &&
    (block?.type !== 'text' || typeof block.text !== 'string'))) return original
  const textBlocks = blocks.filter(block => block.type === 'text')
  if (blocks.at(-1)?.type !== 'text' || textBlocks.map(block => block.text).join('') !== original) return original

  // Some models append a Markdown source recap to a single explicitly fenced object.
  // Only ignore surrounding prose when it contains no other structured candidate.
  const fenceCount = original.match(/\x60{3}/gu)?.length ?? 0
  if(fenceCount===2){
    const fenced=/(?:^|\r?\n)[ \t]*\x60{3}json[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}[ \t]*(?=\r?\n|$)/iu.exec(original)
    if(fenced){
      const surrounding=[original.slice(0,fenced.index),original.slice(fenced.index+fenced[0].length)]
      const plain=value=>value.replace(/\[[^\[\]\r\n]{1,240}\]\(https?:\/\/[^\s()<>]+\)/giu,'')
        .replace(/\x60[A-Za-z][A-Za-z0-9._-]{0,60}\x60/gu,'')
      const recap=surrounding[1].trim()
      if((!recap||/^(?:---\s*)?#{1,4}[ \t]+(?:校验说明|来源核对|引用说明)[ \t]*$/mu.test(recap))
        &&Buffer.byteLength(surrounding[0])<=2048&&Buffer.byteLength(surrounding[1])<=8192
        &&surrounding.every(value=>!/[\x60{}\[\]<>]/u.test(plain(value)))){
        try{
          const candidate=JSON.parse(fenced[1])
          if(candidate&&typeof candidate==='object'&&!Array.isArray(candidate))return fenced[1]
        }catch{/* Preserve the original malformed reply for ordinary rejection. */}
      }
    }
  }

  let prefix, terminal
  if (textBlocks.length === 2) {
    [{text:prefix},{text:terminal}] = textBlocks
  } else if (textBlocks.length === 1) {
    const explicit = /^([^\x60{}\[\]]{1,512}?)\r?\n[ \t]*(\x60{3}json[ \t]*\r?\n[\s\S]+\r?\n\x60{3}|\{[\s\S]*\})$/u.exec(original.trim())
    if (!explicit) return original
    ;[,prefix,terminal] = explicit
  } else return original

  const message = prefix.trim()
  if (!message || Buffer.byteLength(prefix) > 512 || !/\p{L}/u.test(message) ||
      /^(?:null|true|false)$/u.test(message) || /[\x60{}\[\]<>]/u.test(message) ||
      !/^[\p{L}\p{M}\p{N}\p{P}\p{Zs}\r\n\t+＝=&％%×]+$/u.test(message)) return original
  const trimmed = terminal.trim()
  const fenced = /^\x60{3}json[ \t]*\r?\n([\s\S]+)\r?\n\x60{3}$/u.exec(trimmed)
  const candidate = (fenced?.[1] ?? trimmed).trim()
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return original
  try { JSON.parse(candidate) } catch { return original }
  return fenced ? candidate : terminal // All schema, evidence and publication checks still run.
}

export class ProjectWorkers {
  constructor(config = {}) {
    this.config = config
    this.instances = new Map()
    this.snapshots = new Map()
    this.closing = new Map()
    this.active = new Set()
    this.sectionRuns = new Map()
  }
  async configuration(snapshot, requiredRoles = ['parent'], options = {}) {
    const { settings, credentials } = this.config
    let settingsData = {}, credentialsData = {}
    if (snapshot) {
      validateSnapshot(snapshot, requiredRoles)
      if (!settings || !credentials) throw researchError('MODEL_NOT_READY', 'MODEL_NOT_READY: 未指定本机模型配置和凭据文件。', 503)
      try { settingsData = parse(await readFile(settings, 'utf8')); credentialsData = parse(await readFile(credentials, 'utf8')) }
      catch { throw researchError('MODEL_NOT_READY', 'MODEL_NOT_READY: 无法读取指定的模型配置或凭据。', 503) }
    }
    const model = materializeModelRuntime(snapshot, settingsData, credentialsData, requiredRoles, options)
    const search = materializeSearchRuntime(snapshot?.search, credentialsData, { proxyURL: this.config.searchProxyURL })
    if (snapshot?.search?.enabled && requiredRoles.includes('web') && search.availability.status !== 'ready') {
      throw researchError(search.availability.code, search.availability.reason, 503)
    }
    return { model, search }
  }
  async validateTaskConfiguration(snapshot, requiredRoles, options) { await this.configuration(snapshot, requiredRoles, options) }
  async workflowImageClient(policy) {
    // Report-page prompts come from the frozen script. They do not require a second LLM.
    const credentials = this.config.credentials ? parse(await readFile(this.config.credentials, 'utf8')) : {}
    const { imageBackend, env } = materializeImageRuntime(policy, credentials, {required:true, requiresCompanion:false})
    const headers=imageBackend.credentialEnv?{Authorization:'Bearer '+env[imageBackend.credentialEnv]}:{}
    return new ComfyUIClient({...imageBackend,headers})
  }
  async availability(policy) {
    let credentials = {}
    if (this.config.credentials) { try { credentials = parse(await readFile(this.config.credentials, 'utf8')) } catch { /* Availability reports a missing explicit reference. */ } }
    const search = materializeSearchRuntime(policy?.search, credentials, { proxyURL: this.config.searchProxyURL }).availability
    return publicBusinessData({ image: materializeImageRuntime(policy, credentials).imageAvailability,
      web: { fetch: 'available', search: search.status === 'ready' ? 'configured' : search.status, ...search },
      models: { status: policy ? 'configured' : 'not_ready' } })
  }
  async open(project, snapshot, requiredRoles = ['parent'], signal) {
    signal?.throwIfAborted()
    const closing = this.closing.get(project.id)
    if (closing) return closing.then(() => this.open(project, snapshot, requiredRoles, signal))
    const taskSession = readOnlyTaskSession(project)
    const previous = this.instances.get(project.id), key = signature({ snapshot, requiredRoles, readOnly:!!project.read_only, allowWebRead:!!project.allow_web_read, adminConcurrency:project.account_role==='admin', taskSession })
    if (previous && (snapshot === undefined || this.snapshots.get(project.id) === key)) return previous
    if (previous && this.active.has(project.id)) return Promise.reject(researchError('WORKER_TASK_BUSY', '项目已有运行中的模型任务。', 409))
    const pending = (async () => {
      if (previous) await this.dispose(await previous)
      signal?.throwIfAborted()
      return this.start(project, snapshot, requiredRoles, signal)
    })().catch(error => { if (this.instances.get(project.id) === pending) { this.instances.delete(project.id); this.snapshots.delete(project.id) } throw error })
    this.instances.set(project.id, pending)
    this.snapshots.set(project.id, key)
    return pending
  }
  async start(project, snapshot, requiredRoles = ['parent'], signal) {
    signal?.throwIfAborted()
    const { privateRoot } = this.config
    if (!privateRoot || !/^[A-Za-z0-9-]{1,100}$/u.test(project.id)) throw researchError('WORKER_PROJECT_INVALID')
    const workspace = await realpath(project.workspace)
    if (workspace !== resolve(project.workspace)) throw researchError('WORKER_PROJECT_INVALID')
    const home = join(privateRoot, project.id)
    const taskSession = readOnlyTaskSession(project), sessionId = taskSession ?? project.session_id
    const blenderMcpCommand = project.account_role === 'admin' && !project.read_only ? process.env.PRE_WEB_BLENDER_MCP_COMMAND : undefined
    await mkdir(home, { recursive: true, mode: 0o700 })
    const { model: materialized, search } = await this.configuration(snapshot, requiredRoles)
    signal?.throwIfAborted()
    if (materialized.imageBackend) {
      const backend = materialized.imageBackend
      const client = new ComfyUIClient({ ...backend, headers: backend.credentialEnv ? { Authorization: `Bearer ${materialized.env[backend.credentialEnv]}` } : {} })
      for (const mode of ['generate', 'edit']) {
        signal?.throwIfAborted()
        const probe = await client.probe({ mode, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) })
        if (!probe.ready) throw researchError('IMAGE_BACKEND_NOT_READY', 'ComfyUI 无法连接，或缺少本次 Flux3 工作流所需节点、模型；未启动生图配套模型。', 503,
          { mode, missingNodes: probe.missingNodes, missingModels: probe.missingModels })
      }
    }
    signal?.throwIfAborted()
    const temp = await mkdtemp(join(tmpdir(), 'pre-web-'))
    const socket = join(temp, 'bridge.sock'), secret = randomBytes(32).toString('hex')
    const patch = join(home, 'web.cordis.yml'), policyFile = join(home, 'task-policy.json')
    const compactTargets = (snapshot ? [snapshot.routes.parent.primary, ...snapshot.routes.parent.fallbacks] : [])
      .map(ref => snapshot.models.find(m => m.provider === ref.provider && m.model === ref.model))
      .filter(row => row?.maxOutputTokens)
      .map(row => ({provider:row.runtimeProvider,model:row.model,maxTokens:Math.min(4096,row.maxOutputTokens)}))
    await writeFile(policyFile, JSON.stringify({ snapshot, classRoutes: materialized.classRoutes, classFallbacks: materialized.classFallbacks,
      imageBackend: materialized.imageBackend, imageAvailability: materialized.imageAvailability, searchPolicy: snapshot?.search, searchAvailability: search.availability }), { mode: 0o600 })
    await writeFile(patch, JSON.stringify([
      // The host accepts positive safe integers. Use its full supported range
      // for administrators; admission gets the role from the platform account.
      { id: 'subagent', config: { maxActiveSubagents: project.account_role==='admin'?Number.MAX_SAFE_INTEGER:MAX_PROJECT_EVIDENCE_CHILDREN } },
      { id: 'llm-pi-ai', config: { providers: materialized.providers } },
      ...(compactTargets.length ? [{id:'compaction-basic',config:{modelPolicies:compactTargets}}] : []),
      ...search.patches,
      ...(blenderMcpCommand ? [{
        insert: [{
          id: 'blender-lab-mcp',
          name: join(workerRoot, 'node_modules/@deepseek-ai/dsh-mcp-client/lib/index.js'),
          config: { transport: 'stdio', serverName: 'blender', command: blenderMcpCommand },
        }],
      }] : []),
      { insert: [{ id: 'preplanning-agent', name: join(workerRoot, '.host-build/lib/index.mjs') }, { id: 'preplanning-web-bridge', name: join(workerRoot, 'web-bridge.mjs') }] },
      { id: 'sdk-jsonrpc-server', inject: ['sdkAppStartup', 'loader', 'preplanningWebBridgeReady'] },
    ]), { mode: 0o600 })
    const parent = materialized.parent ?? { provider: 'deepseek-official', model: 'deepseek-v4-flash' }
    const parentModel = snapshot?.models.find(row => row.runtimeProvider === parent.provider && row.model === parent.model)
    const harness = new DeepSeekHarness({ profile: 'sdk', patches: [patch], dshHome: join(home, 'dsh'), cwd: workspace, processCwd: workspace,
      ...parent, ...(parentModel?.maxOutputTokens ? { maxTokens: parentModel.maxOutputTokens } : {}), initializeTimeoutMs: 60000,
      env: { ...isolatedEnvironment(), ...materialized.env, ...search.env, PRE_WEB_SOCKET: socket, PRE_WEB_BRIDGE_SECRET: secret, PRE_WEB_SESSION_ID: sessionId,
        ...(taskSession ? {PRE_WEB_OUTLINE_PROJECT_SESSION:project.session_id} : {}),
        ...(blenderMcpCommand ? { PRE_WEB_ALLOW_BLENDER_INSPECTION: 'true' } : {}),
        PRE_WEB_WORKSPACE: workspace, PRE_WEB_POLICY_FILE: policyFile, PRE_WEB_READ_ONLY:project.read_only?'true':'false', PRE_WEB_ALLOW_WEB_READ:project.allow_web_read?'true':'false', ...(project.owner_id ? {PRE_WEB_CALLER_USER_ID:String(project.owner_id)} : {}), PRE_DESIGN_PRESENTATION_PROJECT_ROOT: workspace, DSH_MAX_TOKENS_AS_SUCCESS: 'false' } })
    try {
      signal?.throwIfAborted()
      await harness.start()
      signal?.throwIfAborted()
      const marker = join(home, 'session-ready')
      const previous = await readFile(marker, 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
      if (previous && previous !== project.session_id) throw researchError('WORKER_SESSION_MISMATCH')
      if (taskSession && !previous) throw researchError('WORKER_SESSION_MISMATCH')
      const session = !taskSession && previous ? await harness.resumeSession(sessionId) : harness.session(sessionId)
      await session.setWorkingDirectory(workspace)
      if (!taskSession) await writeFile(marker, project.session_id, { mode: 0o600 })
      const rpc = body => new Promise((done, reject) => {
        const req = request({ socketPath: socket, path: '/', method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, timeout: 70000 }, res => {
          let text = ''
          res.on('data', chunk => { text += chunk; if (text.length > 16 * 1024 * 1024) req.destroy(new Error('BRIDGE_RESPONSE_LIMIT')) })
          res.on('end', () => { try { const value = JSON.parse(text); if (res.statusCode !== 200) reject(researchError(value.code ?? 'BRIDGE_ERROR', value.error ?? 'BRIDGE_ERROR', res.statusCode, value.details)); else done(value) } catch (error) { reject(error) } })
        })
        req.on('timeout', () => req.destroy(new Error('BRIDGE_TIMEOUT')))
        req.on('error', reject); req.end(JSON.stringify(body))
      })
      if (taskSession) await rpc({operation:'bind-outline-task'})
      return { harness, session, rpc, temp, taskSession }
    } catch (error) { await harness.close(); await rm(temp, { recursive: true, force: true }); throw error }
  }
  async call(project, body) {
    try {
      const cached=this.instances.get(project.id)
      // A control or write operation always runs on the project's own session.
      if(cached && body.operation!=='state' && (await cached).taskSession) {
        if(this.active.has(project.id))throw researchError('WORKER_TASK_BUSY','项目已有运行中的任务。',409)
        await this.close(project.id)
      }
      return publicBusinessData(await (await this.open(project)).rpc(body), [project.workspace])
    }
    catch (error) {
      // A transport failure leaves the mutation outcome unknown. Drop the dead
      // process but never retry the operation; normal Core rejections keep it alive.
      if (!error.statusCode || error.statusCode >= 500 && error.statusCode !== 503) await this.close(project.id)
      throw error
    }
  }
  async withTask(project, snapshot, signal, job, requiredRoles = ['parent']) {
    signal?.throwIfAborted()
    if (this.active.has(project.id)) throw researchError('WORKER_TASK_BUSY', '项目已有运行中的模型任务。', 409)
    let cleanup
    const cancel = () => { cleanup ??= this.close(project.id); cleanup.catch(() => {}) }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      signal?.throwIfAborted()
      const pending = this.open(project, snapshot, requiredRoles, signal)
      this.active.add(project.id)
      const instance = await pending
      signal?.throwIfAborted()
      const result=await job(instance),publicResult=publicBusinessData(result,[project.workspace])
      // Server-only fetch receipts keep their original bytes for quote/hash verification.
      // The API accepts only verified official sources and removes these transport fields.
      if(project.allow_web_read&&result.webReads)publicResult.webReads=result.webReads
      return publicResult
    } catch (error) {
      if (signal?.aborted) { await (cleanup ??= this.close(project.id)); throw signal.reason }
      if (!error.statusCode || error.statusCode >= 500 && error.statusCode !== 503) await (cleanup ??= this.close(project.id))
      throw researchError(error.code ?? 'WORKER_EXECUTION_FAILED', publicBusinessData(String(error.message), [project.workspace, this.config.privateRoot, workerRoot]), error.statusCode ?? 500, publicBusinessData(error.details, [project.workspace]))
    } finally {
      signal?.removeEventListener('abort', cancel)
      this.active.delete(project.id)
      if (cleanup) await cleanup
    }
  }
  async readTaskTranscript(project, jobId, kind, signal) {
    signal?.throwIfAborted()
    const session=readOnlyTaskSession({...project,task_id:jobId,read_only:true,
      outline_task_session:kind==='outline',workflow_task_session:kind==='workflow'})
    const root=join(this.config.privateRoot,project.id,'dsh','sessions')
    const files=[]
    for(const leaf of await readdir(root,{withFileTypes:true})){
      if(!leaf.isDirectory())continue
      const file=join(root,leaf.name,session,'session.v4.jsonl.zstd')
      const resolved=await realpath(file).catch(error=>{if(error.code==='ENOENT')return null;throw error})
      if(resolved===file)files.push(file)
    }
    if(files.length!==1||(await stat(files[0])).size>8*1024*1024){
      throw researchError('TASK_REPLAY_UNAVAILABLE','找不到唯一的原作业模型回执。',409)
    }
    const input=await readFile(files[0])
    return zstdDecompressSync(input,{maxOutputLength:32*1024*1024}).toString('utf8').trim().split('\n').map(line=>JSON.parse(line))
  }
  replayDossier(project,jobId,signal,expectedPromptHash) {
    const sessionId=readOnlyTaskSession({...project,task_id:jobId,read_only:true,outline_task_session:true})
    return readDossierReplay({privateRoot:this.config.privateRoot,project,jobId,sessionId,expectedPromptHash,signal,terminalResponse:workflowTerminalResponse})
  }
  async replayOutline(project, jobId, signal) {
    const events=await this.readTaskTranscript(project,jobId,'outline',signal)
    const completed=events.filter(event=>event.type==='turn/end')
    const last=events.findLast(event=>event.type==='assistant/message')
    const blocks=last?.data?.message?.content
    if(completed.length!==1||completed[0].data?.reason?.kind!=='completed'||!blocks?.every(block=>['text','reasoning'].includes(block.type))){
      throw researchError('OUTLINE_REPLAY_UNAVAILABLE','原章节任务没有可核验的完整模型回复。',409)
    }
    const finalResponse=blocks.filter(block=>block.type==='text').map(block=>block.text).join('')
    return {response:workflowTerminalResponse({events,finalResponse}),eventCount:events.length,materialReads:materialReadReceipts(events),replayedFromJobId:jobId}
  }
  async readOnlyRetryEvidence(project, job) {
    const identity={projectId:project.id,jobId:job.id}
    const unverified={...identity,retryable:false}
    if(!['failed','interrupted'].includes(job.status)||!['dossier','outline','workflow'].includes(job.kind))return unverified
    if(job.kind==='workflow'&&(job.payload?.sectionAgents||job.payload?.sitePlan||job.payload?.resumeLayoutJobId))return unverified
    const kind=job.kind==='dossier'?'outline':job.kind
    const expected=readOnlyTaskSession({...project,task_id:job.id,read_only:true,outline_task_session:kind==='outline',workflow_task_session:kind==='workflow'})
    let events
    try{events=await this.readTaskTranscript(project,job.id,kind)}catch{return unverified}
    const turns=events.filter(e=>e.type==='turn/end'),reason=turns[0]?.data?.reason
    if(events[0]?.type!=='session'||events[0].id!==expected||events[0].cwd!==project.workspace||
       events.filter(e=>e.type==='turn/start').length!==1||turns.length!==1||!events.some(e=>e.type==='request/header'))return unverified
    const code=reason?.kind==='max-tokens'?'MODEL_OUTPUT_LIMIT':reason?.kind==='error'&&reason.error?.code==='RATE_LIMIT'?'MODEL_RATE_LIMIT':null
    return code?{...identity,retryable:true,code,evidence:'dsh-turn-end'}:unverified
  }
  async replayWorkflow(project, jobId, signal, {firstCompleted=false}={}) {
    const transcript=await this.readTaskTranscript(project,jobId,'workflow',signal)
    const completed=event=>event.type==='turn/end'&&event.data?.reason?.kind==='completed'
    const end=firstCompleted?transcript.findIndex(completed):transcript.findLastIndex(completed)
    const events=transcript.slice(0,end+1)
    const blocks=events.findLast(event=>event.type==='assistant/message')?.data?.message?.content
    if(transcript[end]?.data?.reason?.kind!=='completed'||!blocks?.every(block=>['text','reasoning'].includes(block.type))){
      throw researchError('TASK_REPLAY_UNAVAILABLE','上轮研究没有完整的初始回复可供续跑。',409)
    }
    const finalResponse=blocks.filter(block=>block.type==='text').map(block=>block.text).join('')
    return {response:workflowTerminalResponse({events,finalResponse}),eventCount:events.length,webReads:publicWebReceipts(events)}
  }
  async replayWorkflowRepairs(project,jobId,signal){
    const transcript=await this.readTaskTranscript(project,jobId,'workflow',signal)
    let start=0
    const replies=[]
    for(const [index,event] of transcript.entries()){
      if(event.type!=='turn/end')continue
      const events=transcript.slice(start,index+1)
      start=index+1
      if(event.data?.reason?.kind!=='completed')continue
      const blocks=events.findLast(entry=>entry.type==='assistant/message')?.data?.message?.content
      if(!blocks?.every(block=>['text','reasoning'].includes(block.type)))continue
      const finalResponse=blocks.filter(block=>block.type==='text').map(block=>block.text).join('')
      const userMessages=events.filter(e=>e.type==='user/message'&&e.data.source?.kind==='user')
      const parts=userMessages.length===1?userMessages[0].data.content:null
      const promptHash=parts?.every(b=>b.type==='text')?createHash('sha256').update(parts.map(b=>b.text).join('')).digest('hex'):undefined
      replies.push({...(promptHash?{promptHash}:{}),response:workflowTerminalResponse({events,finalResponse}),webReads:publicWebReceipts(events),eventCount:events.length})
    }
    return replies
  }
  async run(project, text, onEvent, snapshot, signal, {structuredWorkflow=false}={}) {
    signal?.throwIfAborted()
    const frozen = validateSnapshot(snapshot, ['parent'])
    const policy = structuredWorkflow&&project.read_only&&project.outline_task_session?intakeOutputBudget(frozen):frozen
    return this.withTask(project, policy, signal, async instance => {
      signal?.throwIfAborted()
      const result = await instance.session.run(text, { onNotification: notification => {
        const activity=agentActivity(notification)
        if(activity)onEvent?.(activity)
      } })
      signal?.throwIfAborted()
      const ended = result.events.findLast(event => event.type === 'turn/end')
      if(ended?.data?.reason?.kind==='error'&&ended.data.reason.error?.code==='RATE_LIMIT'){
        throw researchError('MODEL_RATE_LIMIT','模型网关已明确拒绝本次请求，请在限流窗口结束后重试。',429)
      }
      if(ended?.data?.reason?.kind==='max-tokens')throw researchError('MODEL_OUTPUT_LIMIT','本次回复达到模型输出上限，完整结果尚未取得。',409)
      if(ended?.data?.reason?.kind==='error' && ended.data.reason.error?.code==='CONTEXT_WINDOW_EXCEEDED') {
        throw researchError('MODEL_CONTEXT_TOO_LARGE','模型网关拒绝了超长请求，本次没有生成结果。',409)
      }
      if(ended?.data?.reason?.kind==='error' && ended.data.reason.error?.code==='QUOTA') {
        throw researchError('MODEL_QUOTA','模型服务额度不足，本次没有生成结果。',409)
      }
      if (ended?.data?.reason?.kind !== 'completed') throw researchError('AGENT_TURN_NOT_COMPLETED', '模型任务未完成；保留真实终态。', 409)
      // Resumed conversations may cite prior successful reads. Use the trusted
      // bound session log, then let the API recheck source path/hash/page/quote.
      const materialReads=project.read_only?await instance.rpc({operation:'material-read-receipts'}):undefined
      return { response: structuredWorkflow ? workflowTerminalResponse(result) : result.finalResponse, eventCount: result.events.length, ...(project.read_only?{materialReads:[...materialReads,...materialReadReceipts(result.events)]}:{}),...(project.allow_web_read?{webReads:publicWebReceipts(result.events)}:{}) }
    }, ['parent'])
  }
  async monitor(instance, operation, started, onEvent, signal) {
    let status = started
    for (;;) {
      signal?.throwIfAborted()
      onEvent?.({ type: operation === 'research-status' ? 'research-progress' : 'report-progress', ...status })
      if (terminal.has(status.status)) return status
      if (!['running','preparing','cancelling'].includes(status.status)) throw researchError('TASK_STATE_UNKNOWN', '核心没有可确认的活动任务；不会自动重新执行。', 409)
      await delay(this.config.pollIntervalMs ?? 1000, undefined, signal ? { signal } : undefined)
      status = await instance.rpc({ operation })
    }
  }
  async runResearch(project, selection, snapshot, onEvent, signal) {
    signal?.throwIfAborted()
    const input = validateResearchSelection(selection), policy = validateSnapshot(snapshot, ['parent','text','web'])
    return this.withTask(project, policy, signal, async instance => {
      signal?.throwIfAborted()
      return this.monitor(instance, 'research-status', await instance.rpc({ operation: 'research-run', selection: input, ...(project.outline_context ? {outlineContext:project.outline_context} : {}), ...(project.task_id ? {jobId:String(project.task_id)} : {}) }), onEvent, signal)
    }, ['parent','text','web'])
  }
  async runReport(project, selection, snapshot, onEvent, signal) {
    signal?.throwIfAborted()
    const input = validateReportSelection(selection)
    const roles = reportModelRoles(input)
    const policy = validateReportSnapshot(snapshot,input)
    return this.withTask(project, policy, signal, async instance => {
      signal?.throwIfAborted()
      return this.monitor(instance, 'report-status', await instance.rpc({ operation: 'report-run', selection: input, ...(project.outline_context ? {outlineContext:project.outline_context} : {}), ...(project.task_id ? {jobId:String(project.task_id)} : {}) }), onEvent, signal)
    }, roles)
  }
  listArtifacts(project) { return listProjectArtifacts(project.workspace) }
  readArtifact(project, id) { return readProjectArtifact(project.workspace, id) }
  async executionTrace(project, { since } = {}) {
    const trace = await (await this.open(project)).rpc({ operation: 'execution-trace', ...(since === undefined ? {} : { since }) })
    return { ...trace, ...await this.serviceTrace(project, { since }) }
  }
  async serviceTrace(project, { since } = {}) {
    return { search: await readSearchAudit(this.config.privateRoot, project.id, { since }), images: await readImageReceipts(project.workspace, { since }) }
  }
  async dispose(instance) {
    await instance.harness.close()
    if (instance.temp) await rm(instance.temp, { recursive: true, force: true })
  }
  close(id) {
    if (this.closing.has(id)) return this.closing.get(id)
    const pending = this.instances.get(id)
    if (!pending) return Promise.resolve()
    const closing = (async () => { try { await this.dispose(await pending) } finally {
      if (this.instances.get(id) === pending) { this.instances.delete(id); this.snapshots.delete(id) }
    } })().finally(() => this.closing.delete(id))
    this.closing.set(id, closing)
    return closing
  }
  runLayoutReference(input){return runLayoutReference(this,input)}
  replaySectionAttempt(project,options) { return replaySectionAttempt(this.config.privateRoot,project,options,workflowTerminalResponse) }
  stoppedReviewProof(project,expected,policy){return stoppedReviewProof(this.config.privateRoot,project,expected,policy)}
  stoppedSectionProof(project,attemptId){return stoppedSectionProof(this.config.privateRoot,project,attemptId)}
  runSectionAgent(project, options) { return runSectionAgent(this, project, options, workflowTerminalResponse) }
  async closeAll() {
    await Promise.allSettled([
      ...[...this.instances.keys()].map(id => this.close(id)),
      ...[...(this.layoutRuns ?? new Map()).values()].map(harness => harness.close()),
      ...[...this.sectionRuns.values()].map(attempt => attempt.close()),
    ])
  }
}
