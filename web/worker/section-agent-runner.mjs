import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createZstdDecompress } from 'node:zlib'
import { validateSnapshot } from '../app/src/model-policy.mjs'
import { publicBusinessData, researchError } from '../app/src/research-contract.mjs'
import { agentActivity } from '../app/src/task-progress.mjs'
import { modelRequestReceipts } from './execution-trace.mjs'
import { sectionWebFetches } from './section-web-fetches.mjs'
import { materialReadReceipts, calculationReceipts } from './material-read-receipts.mjs'
import { isolatedEnvironment } from './model-runtime.mjs'
import { withSectionReviewDeadline } from './section-review-deadline.mjs'

const guardPath = fileURLToPath(new URL('./section-agent-guard.mjs', import.meta.url))
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu
const safeId = /^[A-Za-z0-9-]{1,100}$/u
const mismatch = () => researchError('WORKER_SESSION_MISMATCH', '项目会话与原件目录的绑定无法核验。', 409)
const duplicate = () => researchError('SECTION_ATTEMPT_ALREADY_EXISTS', '此逐节尝试编号已使用。', 409)

// The ordinary SDK persists the project's immutable cwd in the first JSONL record.
// Read only that record even when the parent transcript contains large tool results.
async function boundWorkspace(home, project, signal) {
  const workspace = await realpath(project.workspace)
  if (workspace !== resolve(project.workspace) || await readFile(join(home, 'session-ready'), 'utf8') !== project.session_id) throw mismatch()
  const sessions = join(home, 'dsh', 'sessions'), files = []
  for (const dir of await readdir(sessions, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const file = join(sessions, dir.name, project.session_id, 'session.v4.jsonl.zstd')
    const canonical = await realpath(file).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (canonical !== undefined && canonical !== file) throw mismatch()
    if (canonical) files.push(canonical)
  }
  if (files.length !== 1) throw mismatch()
  const input = createReadStream(files[0], { signal })
  const decoder = createZstdDecompress()
  input.on('error', error => decoder.destroy(error))
  try {
    const pieces = []
    let length = 0
    // Iterate the decoder itself so an early return still observes its teardown errors.
    for await (const chunk of input.pipe(decoder)) {
      const newline = chunk.indexOf(10), part = newline === -1 ? chunk : chunk.subarray(0, newline)
      length += part.length
      if (length > 16384) throw mismatch()
      pieces.push(part)
      if (newline !== -1) break
    }
    const header = JSON.parse(Buffer.concat(pieces).toString('utf8'))
    if (header.type !== 'session' || header.id !== project.session_id || header.cwd !== workspace) throw mismatch()
    return workspace
  } finally { input.destroy() }
}

function receipt({ attemptId, sessionId, sessionOpened, role, modelRole, policy }, events, outcome) {
  const requests = modelRequestReceipts(events, sessionId)
  const calls = events.filter(e => e.type === 'section/model-call' && typeof e.data?.provider === 'string' && typeof e.data?.model === 'string')
    .map(e => ({ sessionId, seq: e.seq, time: e.time, provider: e.data.provider, model: e.data.model, evidence: 'llm/stream' }))
  const last = calls.at(-1), start = events.find(e => e.type === 'turn/start')
  const end = events.findLast(e => e.type === 'turn/end')
  const boundary = e => e ? { seq: e.seq, time: e.time, turn: e.data?.turn, evidence: e.type } : null
  const requested = policy?.routes?.[modelRole]?.primary
  return {
    scope: 'section-agent', attemptId, sessionId: sessionOpened || events.length ? sessionId : null, role, requestedRole: modelRole,
    requestedPolicyRevision: Number.isSafeInteger(policy?.revision) ? policy.revision : null,
    requestedRoute: requested ? { provider: requested.provider, model: requested.model } : null,
    actualRoute: last ? { provider: last.provider, model: last.model } : null,
    parent: { status: requests.length ? 'recorded' : 'not_recorded', requests }, calls, turn: { start: boundary(start), end: boundary(end) },
    turnOutcome: end?.data?.reason?.kind ?? null, eventCount: events.length, outcome,
  }
}

const errorWithReceipt = (code, message, execution, status = 409) => Object.assign(researchError(code, message, status), { execution })
const cancelled = (context, events) =>
  errorWithReceipt('SECTION_AGENT_CANCELLED', '已取消本次逐节执行。', receipt(context, events, 'cancelled'))

/** A completed turn without its request header cannot qualify as a successful professional execution. */
export async function runSectionTurn(session, context, terminalResponse = result => result.finalResponse) {
  const { sessionId, signal, onEvent, role, allowWebRead, policy, modelRole } = context
  let events = [], result
  if (signal?.aborted) throw cancelled(context, events)
  try {
    const response = await session.run(context.prompt, { onNotification(notification) {
      if (notification.method !== 'session.event' || notification.params?.sessionId !== sessionId) return
      const event = notification.params.event
      events.push(event)
      const activity = agentActivity(notification)
      if (activity) onEvent?.(activity)
    } })
    if (response.sessionId !== sessionId) throw Error('SECTION_SESSION_RESULT_MISMATCH')
    result = response
    events = result.events
  } catch { /* Notifications already received may contain a definitive failure. */ }
  if (signal?.aborted) throw cancelled(context, events)
  const execution = receipt(context, events, 'completed')
  const reason = events.findLast(e => e.type === 'turn/end')?.data?.reason
  if (reason?.kind === 'aborted') throw cancelled(context, events)
  if (['error', 'blocked', 'max-tokens'].includes(reason?.kind)) {
    const causes = {
      QUOTA: ['MODEL_QUOTA', '模型服务额度不足。'],
      CONTEXT_WINDOW_EXCEEDED: ['MODEL_CONTEXT_TOO_LARGE', '本节输入超过模型可接受的长度。'],
      blocked: ['SECTION_MODEL_BLOCKED', 'DSH 已阻止本节继续执行。'],
      'max-tokens': ['SECTION_MODEL_OUTPUT_LIMIT', '本节模型输出达到长度上限。'],
    }
    const cause = reason.kind === 'error' ? reason.error?.code : reason.kind
    const [errorCode, message] = Object.hasOwn(causes, cause) ? causes[cause] : ['SECTION_MODEL_FAILED', 'DSH 返回本节模型执行失败。']
    throw errorWithReceipt(errorCode, message, { ...execution, outcome: 'failed' })
  }
  const header = execution.parent.requests.at(-1)
  if (!result || reason?.kind !== 'completed' || !execution.actualRoute || !header) {
    throw errorWithReceipt('SECTION_EXECUTION_UNCERTAIN', '缺少本节的实际请求记录或结束标记。', { ...execution, outcome: 'uncertain' })
  }
  const route = policy.routes[modelRole]
  const allowed = [route.primary, ...route.fallbacks].map(ref => policy.models.find(row => row.provider === ref.provider && row.model === ref.model))
  if ([...execution.parent.requests, ...execution.calls].some(request => !allowed.some(row => row.runtimeProvider === request.provider && row.model === request.model))
    || header.provider !== execution.actualRoute.provider || header.model !== execution.actualRoute.model) {
    throw errorWithReceipt('SECTION_MODEL_ROUTE_MISMATCH', '实际模型请求与本节冻结路由不符。', { ...execution, outcome: 'failed' })
  }
  if (typeof result.finalResponse !== 'string' || !result.finalResponse.trim()) {
    throw errorWithReceipt('SECTION_MODEL_EMPTY_RESPONSE', '模型已结束本轮，未返回本节成果。', { ...execution, outcome: 'failed' })
  }
  if(role==='research'&&context.calculationContext)execution.calculations=calculationReceipts(events)
  const web=role==='research'&&allowWebRead?sectionWebFetches(events,context.attemptId,sessionId):{reads:[],receipts:[]}
  if(web.receipts.length)execution.webFetches=web.receipts
  return { response: terminalResponse(result), execution, eventCount: events.length,
    materialReads: role === 'research' ? materialReadReceipts(events) : [],
    webReads:web.reads }
}

async function execute(workers, project, context, terminalResponse) {
  const { sessionId, attemptId, role, modelRole, signal, allowWebRead } = context
  let runtime, harness, closeHarness, finalExecution
  try {
    signal.throwIfAborted()
    context.policy = validateSnapshot(context.policy, [modelRole])
    const { policy } = context
    const { model, search } = await workers.configuration(policy, [modelRole], { parentRole: modelRole })
    signal.throwIfAborted()
    const home = join(await realpath(workers.config.privateRoot), project.id)
    if (await realpath(home) !== home) throw mismatch()
    const projectWorkspace = role === 'research' ? await boundWorkspace(home, project, signal) : null
    const attemptsRoot = join(home, 'section-agents')
    await mkdir(attemptsRoot, { recursive: true, mode: 0o700 })
    if (await realpath(attemptsRoot) !== attemptsRoot) throw mismatch()
    const folder = join(attemptsRoot, attemptId.toLowerCase())
    try { await mkdir(folder, { mode: 0o700 }) }
    catch (error) { if (error.code === 'EEXIST') throw duplicate(); throw error }
    runtime = join(folder, 'runtime')
    await mkdir(runtime, { mode: 0o700 })
    const workspace = projectWorkspace ?? folder, policyFile = join(runtime, 'policy.json'), patch = join(runtime, 'section.cordis.yml')
    await writeFile(policyFile, JSON.stringify({ snapshot: policy, role, sessionId, workspace, allowWebRead,allowOriginalRead:context.allowOriginalRead,originalReadPaths:context.originalReadPaths,calculationContext:context.calculationContext,
      ...(allowWebRead ? { searchAvailability: search.availability } : {}) }), { mode: 0o600, flag: 'wx' })
    await writeFile(patch, JSON.stringify([
      { id: 'llm-pi-ai', config: { providers: model.providers } },
      ...(allowWebRead ? search.patches : [{ id: 'web-search-deepseek', disabled: true }]),
      { insert: [{ id: 'pre-section-agent', name: guardPath }] },
      { id: 'sdk-jsonrpc-server', inject: ['sdkAppStartup', 'loader', 'preDesignSectionReady'] },
    ]), { mode: 0o600, flag: 'wx' })
    signal.throwIfAborted()
    const selected = policy.models.find(row => row.runtimeProvider === model.parent.provider && row.model === model.parent.model)
    harness = new DeepSeekHarness({ profile: 'sdk', patches: [patch], dshHome: join(folder, 'dsh'),
      cwd: workspace, processCwd: folder, ...model.parent, ...(selected.maxOutputTokens ? { maxTokens: selected.maxOutputTokens } : {}),
      initializeTimeoutMs: 60000, env: { ...isolatedEnvironment(), ...model.env, ...(allowWebRead ? search.env : {}),
        PRE_WEB_SECTION_POLICY_FILE: policyFile, DSH_MAX_TOKENS_AS_SUCCESS: 'false' } })
    closeHarness = () => { void harness.close().catch(() => {}) }
    signal.addEventListener('abort', closeHarness, { once: true })
    await harness.start()
    signal.throwIfAborted()
    const session = harness.session(sessionId)
    await session.setWorkingDirectory(workspace)
    context.sessionOpened = true
    signal.throwIfAborted()
    const result = await runSectionTurn(session, context, terminalResponse)
    finalExecution = result.execution
    return { ...result, response: publicBusinessData(result.response, [workspace, workers.config.privateRoot]) }
  } catch (error) {
    if (error.execution) { finalExecution = error.execution; throw error }
    if (signal.aborted) throw cancelled(context, [])
    const keep = error.statusCode && /^[A-Z_]+$/u.test(error.code ?? '')
    throw errorWithReceipt(keep ? error.code : 'SECTION_AGENT_START_FAILED',
      keep ? error.message : '逐节执行环境未能就绪。', receipt(context, [], 'not_started'), keep ? error.statusCode : 503)
  } finally {
    if (closeHarness) signal.removeEventListener('abort', closeHarness)
    try {
      if (harness) await harness.close()
      if (runtime) await rm(runtime, { recursive: true, force: true })
    }
    catch { throw errorWithReceipt('SECTION_CLEANUP_UNCERTAIN', '逐节 DSH 运行环境的资源释放状态待核查。',
      { ...(finalExecution ?? receipt(context, [], 'uncertain')), outcome: 'uncertain' }, 503) }
  }
}

export async function runSectionAgent(workers, project, options, terminalResponse) {
  const { attemptId, role, prompt, signal, policy, onEvent, allowWebRead = false, allowOriginalRead = true, originalReadPaths } = options ?? {}
  if (typeof attemptId !== 'string' || !uuid.test(attemptId) || !['research', 'review'].includes(role) || typeof prompt !== 'string' || !prompt.trim() ||
      typeof allowWebRead !== 'boolean' || typeof allowOriginalRead !== 'boolean' ||
      originalReadPaths!==undefined&&(!Array.isArray(originalReadPaths)||!originalReadPaths.length||originalReadPaths.some(path=>typeof path!=='string'||!path.startsWith('原始资料/'))) ||
      typeof project?.id !== 'string' || !safeId.test(project.id) ||
      typeof project.session_id !== 'string' || !safeId.test(project.session_id) ||
      typeof project.workspace !== 'string' || !workers.config.privateRoot) {
    throw researchError('SECTION_AGENT_INPUT_INVALID', '逐节执行缺少有效的项目、尝试编号、角色或冻结提示。')
  }
  const key = project.id + '/' + attemptId.toLowerCase()
  if (workers.sectionRuns.has(key)) throw duplicate()
  const controller = new AbortController()
  const context = { attemptId, sessionId: 'section-' + role + '-' + attemptId, role, modelRole: role === 'research' ? 'text' : 'vision',
    prompt, policy, onEvent, allowWebRead: role === 'research' && allowOriginalRead && allowWebRead,allowOriginalRead,originalReadPaths,calculationContext:role==='research'&&allowOriginalRead?options.calculationContext:undefined }
  const done = withSectionReviewDeadline({role,signal,controller,
    run: activeSignal => {context.signal=activeSignal;return execute(workers,project,context,terminalResponse)},
    asDeadlineError: prior => errorWithReceipt('SECTION_REVIEW_DEADLINE','独立审核超过运行时限，已经停止等待。必须核实原调用回执，不能自动补发。',{
      ...(prior?.execution ?? receipt(context, [], 'uncertain')), outcome:'uncertain'
    },504)
  })
  workers.sectionRuns.set(key, { close: () => { controller.abort(); return done } })
  try { return await done } finally { workers.sectionRuns.delete(key) }
}
