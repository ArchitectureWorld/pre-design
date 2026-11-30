import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { zstdCompressSync } from 'node:zlib'
import { ProjectWorkers } from '../../worker/runtime.mjs'
import { isolatedEnvironment } from '../../worker/model-runtime.mjs'
import { defaultPolicy } from '../src/model-policy.mjs'

const requireWorker = createRequire(new URL('../../worker/runtime.mjs', import.meta.url))
const { DeepSeekHarness } = await import(requireWorker.resolve('@deepseek-ai/dsh-sdk-client'))
const runtimeProvider = 'section-offline'
const sourceFile = '原始资料/委托书.md'
const sourceText = '仅本项目原件中有这一行。'
const frozen = revision => {
  const policy = defaultPolicy()
  policy.revision = revision
  const [vision, fallback, text] = ['sensenova-6.8-flash-lite', 'deepseek-flash', 'glm-5.3'].map(id => {
    const row = policy.models.find(m => m.provider === 'SenseNova' && m.model === id)
    row.status = 'verified'
    row.capabilities.tools = true
    row.runtimeProvider = runtimeProvider
    row.maxOutputTokens = 2000 + revision
    return { provider: row.provider, model: row.model }
  })
  policy.routes.text = { primary: text, fallbacks: [fallback] }
  policy.routes.vision = { primary: vision, fallbacks: [] }
  policy.search = { enabled: true, provider: 'ddg', maxResults: 2, maxQueries: 2, timeoutMs: 2000 }
  return policy
}

function respond({ res, body }, { text, readPath, search }) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const chunk = (delta, finish_reason) => res.write('data: ' + JSON.stringify({
    id: 'section-fixture', object: 'chat.completion.chunk', created: 1,
    model: body.model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n')
  if (readPath || search) {
    chunk({ role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
      function: search ? { name: 'web_search', arguments: JSON.stringify({ queries: [search] }) } :
        { name: 'preplanning_read_material', arguments: JSON.stringify({ path: readPath }) } }] }, null)
    chunk({}, 'tool_calls')
  } else {
    chunk({ role: 'assistant', content: text }, null)
    chunk({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'section-worker-'))
  const project = { id: randomUUID(), session_id: 'web-' + randomUUID(), workspace: join(root, 'workspace') }
  const privateRoot = join(root, 'workers'), home = join(privateRoot, project.id)
  const settings = join(root, 'settings.json'), credentials = join(root, 'credentials.json')
  await mkdir(join(project.workspace, '原始资料'), { recursive: true })
  await mkdir(home, { recursive: true })
  await writeFile(join(project.workspace, sourceFile), sourceText)
  await writeFile(join(project.workspace, '私有.txt'), 'PRIVATE_NEVER_READ')
  await symlink(join(project.workspace, '私有.txt'), join(project.workspace, '原始资料', '越界.md'))
  // The ordinary SDK session owns the durable binding. No model prompt is submitted to it.
  const ordinary = new DeepSeekHarness({ profile: 'sdk', dshHome: join(home, 'dsh'),
    cwd: project.workspace, processCwd: project.workspace, env: isolatedEnvironment() })
  try { await ordinary.session(project.session_id).setWorkingDirectory(project.workspace) }
  finally { await ordinary.close() }
  await writeFile(join(home, 'session-ready'), project.session_id)
  const calls = [], searches = []
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    if (req.url === '/tools/search') {
      searches.push({ authorization: req.headers.authorization, body: JSON.parse(data) })
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        results: [{ url: 'https://example.org/source', title: '本机搜索返回的独立来源', snippet: '受控服务原始摘要。', date: null }],
      }))
    } else calls.push({ res, body: JSON.parse(data) })
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  await writeFile(settings, JSON.stringify({ 'llm-pi-ai': { providers: {
    [runtimeProvider]: { api: 'openai-completions', baseURL: 'http://127.0.0.1:' + server.address().port + '/v1', apiKeyEnv: 'FIXTURE' },
  } } }))
  await writeFile(credentials, JSON.stringify({ refs: { FIXTURE: 'offline-fixture-only', SEARCH: 'offline-search-only' } }))
  const workers = new ProjectWorkers({ privateRoot, settings, credentials })
  t.after(async () => {
    await workers.closeAll()
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    await rm(root, { recursive: true, force: true })
  })
  const next = async (prompt, index = 0) => {
    for (let poll = 0; poll < 600; poll++) {
      const match = calls.filter(x => x.body.messages.some(m => m.role === 'user' && m.content === prompt))[index]
      if (match) return match
      await delay(50)
    }
    throw Error('隔离提供方未收到指定逐节请求 ' + prompt + ' ' + index)
  }
  const runtimeDir = attemptId => join(home, 'section-agents', attemptId, 'runtime')
  return { project, root, workers, calls, searches, next, runtimeDir, searchURL: 'http://127.0.0.1:' + server.address().port + '/tools' }
}

test('真实 DSH 并发执行同一项目的专业与审核，冻结配置按尝试隔离；单独取消审核保留研究工具、原件及实际备用路由收执', { timeout: 90000 }, async t => {
  assert.equal(typeof ProjectWorkers.prototype.runSectionAgent, 'function', '需要可独立运行的逐节入口')
  const { project, workers, calls, searches, searchURL, next, runtimeDir } = await fixture(t)
  const text = frozen(7), vision = frozen(8), a = randomUUID(), b = randomUUID()
  const controller = new AbortController()
  text.search = { ...text.search, provider: 'deepseek-search-api', credentialRef: 'credential:SEARCH', baseURL: searchURL }
  const run = (role, attemptId, prompt, policy, options) => workers.runSectionAgent(project,
    { role, attemptId, prompt, policy, allowWebRead: true, ...options })
  const research = run('research', a, '第一节冻结研究', text)
  const reviewed = run('review', b, '第二节冻结核对', vision, { signal: controller.signal })
  research.catch(() => {}); reviewed.catch(() => {})
  const [first, second] = await Promise.all([next('第一节冻结研究'), next('第二节冻结核对')])
  assert.equal(first.body.model, 'glm-5.3')
  assert.equal(first.body.max_tokens ?? first.body.max_completion_tokens, 2007)
  assert.equal(second.body.model, 'sensenova-6.8-flash-lite')
  assert.equal(second.body.max_tokens ?? second.body.max_completion_tokens, 2008)
  assert.deepEqual(first.body.tools.map(tool => tool.function.name).sort(),
    ['preplanning_get_context', 'preplanning_read_material', 'web_fetch', 'web_search'].sort())
  assert.equal(second.body.tools?.length ?? 0, 0)
  assert.doesNotMatch(JSON.stringify(second.body.messages), /第一节冻结研究|PRIVATE_NEVER_READ|仅本项目原件中有这一行/)
  for (const [id, revision, models] of [[a, 7, ['glm-5.3', 'deepseek-flash']], [b, 8, ['sensenova-6.8-flash-lite']]]) {
    const authority = join(runtimeDir(id), 'policy.json'), patch = join(runtimeDir(id), 'section.cordis.yml')
    const saved = JSON.parse(await readFile(authority, 'utf8')), config = JSON.parse(await readFile(patch, 'utf8'))
    assert.equal(saved.snapshot.revision, revision)
    assert.deepEqual(config.find(x => x.id === 'llm-pi-ai').config.providers[runtimeProvider].models.map(m => m.id).sort(), models.sort())
    assert.equal((await stat(authority)).mode & 0o777, 0o600)
    assert.equal((await stat(patch)).mode & 0o777, 0o600)
  }
  await assert.rejects(run('review', b, '冲突尝试', vision), e => e.code === 'SECTION_ATTEMPT_ALREADY_EXISTS')
  controller.abort(new Error('USER_CANCELLED'))
  await assert.rejects(reviewed, e => {
    assert.equal(e.execution.attemptId, b)
    assert.equal(e.execution.role, 'review')
    assert.equal(e.execution.outcome, 'cancelled')
    assert.equal(e.execution.actualRoute.model, second.body.model)
    return true
  })
  await assert.rejects(stat(runtimeDir(b)), { code: 'ENOENT' })
  assert.ok((await stat(runtimeDir(a))).isDirectory())
  // Change the caller-owned object during the run. The fallback must still use revision 7.
  text.routes.text.fallbacks.length = 0
  first.res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'fixture reject', type: 'authentication_error' } }))
  respond(await next('第一节冻结研究', 1), { readPath: '原始资料/越界.md' })
  const refused = await next('第一节冻结研究', 2)
  assert.doesNotMatch(JSON.stringify(refused.body.messages), /PRIVATE_NEVER_READ/)
  respond(refused, { readPath: sourceFile })
  const afterRead = await next('第一节冻结研究', 3)
  assert.ok(afterRead.body.messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes(sourceText)))
  respond(afterRead, { search: '冻结检索问题' })
  const afterSearch = await next('第一节冻结研究', 4)
  assert.equal(searches.length, 1)
  assert.equal(searches[0].body.query, '冻结检索问题')
  assert.equal(searches[0].authorization, 'Bearer offline-search-only')
  assert.ok(afterSearch.body.messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes('本机搜索返回的独立来源')))
  respond(afterSearch, { text: '{"answer":"核验完毕"}' })
  const result = await research
  assert.equal(result.response, '{"answer":"核验完毕"}')
  assert.equal(result.execution.outcome, 'completed')
  assert.equal(result.execution.role, 'research')
  assert.equal(result.execution.attemptId, a)
  assert.equal(result.execution.requestedRole, 'text')
  assert.equal(result.execution.requestedPolicyRevision, 7)
  assert.deepEqual(result.execution.requestedRoute, { provider: 'SenseNova', model: 'glm-5.3' })
  assert.deepEqual(result.execution.actualRoute, { provider: runtimeProvider, model: 'deepseek-flash' })
  assert.deepEqual(result.execution.parent.requests.map(item => item.model), ['glm-5.3', 'deepseek-flash'])
  assert.ok(result.execution.parent.requests.every(item => item.sessionId === result.execution.sessionId && item.evidence === 'request/header' && Number.isSafeInteger(item.seq)))
  assert.deepEqual(result.execution.calls.map(item => item.model), calls.filter(x => x !== second).map(x => x.body.model))
  assert.ok(result.execution.calls.every(item => item.sessionId === result.execution.sessionId && item.evidence === 'llm/stream'))
  assert.equal(result.execution.turn.start.evidence, 'turn/start')
  assert.equal(result.execution.turn.end.evidence, 'turn/end')
  assert.equal(result.materialReads.length, 1)
  assert.equal(result.materialReads[0].sourceRelativePath, sourceFile)
  assert.equal(result.materialReads[0].contentHash, createHash('sha256').update(sourceText).digest('hex'))
  assert.deepEqual(result.webReads, [])
  assert.ok(result.eventCount > result.execution.parent.requests.length)
  await assert.rejects(stat(runtimeDir(a)), { code: 'ENOENT' })
  await assert.rejects(run('research', a, '历史重启冲突', frozen(7)), e => e.code === 'SECTION_ATTEMPT_ALREADY_EXISTS')

  const c = randomUUID(), d = randomUUID()
  const third = run('review', c, '第三节独立核对', vision)
  const fourth = run('review', d, '第四节独立核对', vision)
  third.catch(() => {}); fourth.catch(() => {})
  const [reviewCall, fourthCall] = await Promise.all([next('第三节独立核对'), next('第四节独立核对')])
  assert.equal(reviewCall.body.tools?.length ?? 0, 0)
  assert.doesNotMatch(JSON.stringify(reviewCall.body.messages), /第二节冻结核对|第一节冻结研究|核验完毕/)
  respond(reviewCall, { text: '{"decision":"reviewed"}' })
  const review = await third
  assert.equal(review.execution.requestedRole, 'vision')
  assert.equal(review.execution.role, 'review')
  assert.notEqual(review.execution.sessionId, result.execution.sessionId)
  assert.equal(review.execution.parent.requests.length, 1)
  assert.deepEqual(review.materialReads, [])
  assert.deepEqual(review.webReads, [])
  assert.equal(fourthCall.res.writableEnded, false)
  await workers.closeAll()
  await assert.rejects(fourth, e => e.execution.outcome === 'cancelled' && e.execution.attemptId === d)
  await assert.rejects(stat(runtimeDir(d)), { code: 'ENOENT' })
})

test('原件库绑定不接受另一个项目的会话或工作区，研究与审核分别要求指定冻结角色', { timeout: 40000 }, async t => {
  assert.equal(typeof ProjectWorkers.prototype.runSectionAgent, 'function')
  const { workers, project, root, calls, next } = await fixture(t)
  const foreign = join(root, 'another-project')
  await mkdir(join(foreign, '原始资料'), { recursive: true })
  const run = (p, role, policy) => workers.runSectionAgent(p, { attemptId: randomUUID(), role, prompt: '冻结输入', policy })
  for (const mismatched of [{ ...project, workspace: foreign }, { ...project, session_id: 'foreign-session' }]) {
    await assert.rejects(run(mismatched, 'research', frozen(7)), e => e.code === 'WORKER_SESSION_MISMATCH' &&
      e.execution.outcome === 'not_started' && e.execution.actualRoute === null)
  }
  for (const [role, route] of [['research', 'text'], ['review', 'vision']]) {
    const policy = frozen(7)
    policy.routes[route] = { primary: null, fallbacks: [] }
    await assert.rejects(run(project, role, policy), e => e.code === 'MODEL_POLICY_NOT_READY' && e.execution.actualRoute === null)
  }
  assert.equal(calls.length, 0)
  const permitted = run(project, 'research', frozen(7))
  permitted.catch(() => {})
  const localOnly = await next('冻结输入')
  assert.deepEqual(localOnly.body.tools.map(tool => tool.function.name).sort(), ['preplanning_get_context', 'preplanning_read_material'])
  respond(localOnly, { text: '本轮只用冻结输入。' })
  assert.deepEqual((await permitted).webReads, [])
})

test('并发核验压缩会话的首行，16 KiB 后的换行有效，超限一个字节则返回绑定失败', async t => {
  const { workers, project, root, next, calls } = await fixture(t)
  const sessions = join(root, 'workers', project.id, 'dsh', 'sessions')
  const sessionFile = (await readdir(sessions, { recursive: true })).find(path => path.endsWith('session.v4.jsonl.zstd'))
  const file = join(sessions, sessionFile)
  const header = Buffer.from(JSON.stringify({ type: 'session', id: project.session_id, cwd: project.workspace }))
  const fullHeader = Buffer.concat([header, Buffer.alloc(16 * 1024 - header.length, 0x20)])
  const prompt = '核验首行边界', policy = frozen(7)
  const run = () => workers.runSectionAgent(project, { role: 'research', attemptId: randomUUID(), prompt, policy })

  await writeFile(file, zstdCompressSync(Buffer.concat([fullHeader, Buffer.from(' \n')])))
  await Promise.all(Array.from({ length: 16 }, () => assert.rejects(run(), error =>
    error.code === 'WORKER_SESSION_MISMATCH' && error.execution.outcome === 'not_started')))
  assert.equal(calls.length, 0)

  const history = Buffer.from(JSON.stringify({ type: 'tool/result', text: 'x'.repeat(512 * 1024) }) + '\n')
  await writeFile(file, Buffer.concat([zstdCompressSync(Buffer.concat([fullHeader, Buffer.from('\n')])), zstdCompressSync(history)]))
  const permitted = run()
  const request = await Promise.race([next(prompt), permitted.then(() => assert.fail('应先发出模型请求'))])
  respond(request, { text: '已核验首行。' })
  assert.equal((await permitted).execution.outcome, 'completed')
})

test('closeAll 在配置尚未就绪时取消逐节尝试，未提交的请求没有 DSH 调用收据', async () => {
  const workers = new ProjectWorkers({ privateRoot: '/not-created' })
  const gate = Promise.withResolvers()
  workers.configuration = () => gate.promise
  const project = { id: randomUUID(), session_id: 'unopened', workspace: '/not-created' }
  const controller = new AbortController()
  controller.abort()
  const run = signal => workers.runSectionAgent(project, { attemptId: randomUUID(), role: 'review', policy: frozen(8), prompt: '冻结核对', signal })
  await assert.rejects(run(controller.signal), e => e.execution.outcome === 'cancelled' && e.execution.actualRoute === null && e.execution.sessionId === null)
  const pending = run()
  const rejected = assert.rejects(pending, e => e.execution.outcome === 'cancelled' && e.execution.calls.length === 0 && e.execution.sessionId === null)
  const closing = workers.closeAll()
  gate.resolve({ model: {}, search: {} })
  await Promise.all([closing, rejected])
  assert.equal(workers.sectionRuns.size, 0)
})

test('已提交后丢失 DSH 终态或调用头时保留不确定，无输出的明确失败保留原终态', async () => {
  const runner = await import('../../worker/section-agent-runner.mjs').catch(() => ({}))
  assert.equal(typeof runner.runSectionTurn, 'function', '独立处理 SDK 提交与真实终态')
  const attemptId = randomUUID(), sessionId = 'section-' + attemptId
  const header = { type: 'request/header', time: 10, seq: 2, data: { turn: 1, step: 1, header: { config: { provider: runtimeProvider, model: 'glm-5.3' } } } }
  const call = { type: 'section/model-call', time: 11, seq: 3, data: { provider: runtimeProvider, model: 'glm-5.3' } }
  const terminal = (kind, error) => ({ type: 'turn/end', seq: 4, time: 12, data: { turn: 1, reason: { kind, error } } })
  const checks = [
    [[header, call], true, 'uncertain', 'glm-5.3'],
    [[terminal('completed')], false, 'uncertain', null],
    [[header, terminal('completed')], false, 'uncertain', null],
    [[header, call, terminal('error', { code: 'QUOTA', message: 'PRIVATE_PROVIDER_BODY' })], false, 'failed', 'glm-5.3'],
    [[header, call, terminal('max-tokens')], false, 'failed', 'glm-5.3'],
    [[header, terminal('blocked')], false, 'failed', null],
    [[header, call, terminal('error', { code: 'QUOTA' })], true, 'failed', 'glm-5.3'],
  ]
  for (const [events, disconnect, outcome, actual] of checks) {
    const session = { id: sessionId, async run(_prompt, { onNotification }) {
      for (const event of events) onNotification({ method: 'session.event', params: { sessionId, event } })
      if (disconnect) throw Error('PRIVATE_PROVIDER_BODY')
      return { sessionId, finalResponse: '不能当作成功的文本', events }
    } }
    await assert.rejects(runner.runSectionTurn(session, { attemptId, sessionId, role: 'research', modelRole: 'text', policy: frozen(7), prompt: '冻结' }), e => {
      assert.equal(e.execution.outcome, outcome)
      assert.equal(e.execution.actualRoute?.model ?? null, actual)
      assert.equal(e.execution.attemptId, attemptId)
      assert.equal(e.execution.parent.requests.length, events.includes(header) ? 1 : 0)
      assert.doesNotMatch(JSON.stringify(e.execution) + e.message, /PRIVATE_PROVIDER_BODY/)
      return true
    })
  }
})

test('R04 经已授权的独立 DSH 研究会话执行，工具回执保留实际数值', {timeout:45000},async t=>{
 const {workers,project,next}=await fixture(t)
 const original='试验厅已核实座位为10排，每排12席。',sourceId=randomUUID(),contentHash=createHash('sha256').update(original).digest('hex')
 const path='原始资料/数量依据.txt';await writeFile(join(project.workspace,path),original)
 const run=workers.runSectionAgent(project,{attemptId:randomUUID(),role:'research',prompt:'执行有据的席位复算',policy:frozen(7),
  calculationContext:{materials:[{sourceId,path,sha256:contentHash}],evidence:[]}})
 run.catch(()=>{})
 const first=await next('执行有据的席位复算');respond(first,{readPath:path})
 const c=await next('执行有据的席位复算',1)
 assert.ok(c.body.tools.some(t=>t.function.name==='preplanning_calculate'),'符合 R04 分工的任务有只读预定义计算工具')
 const inputs=[{id:'rows',label:'排数',unit:'排',literal:'10'},{id:'seats',label:'每排座位',unit:'席/排',literal:'12'}].map(v=>({...v,sourceId,quote:original,basis:'source'}))
 const steps=[{id:'all',label:'座位数',operation:'product',operands:['rows','seats'],unit:'席'}]
 c.res.writeHead(200,{'content-type':'text/event-stream'})
 const chunk=(delta,finish_reason)=>c.res.write('data: '+JSON.stringify({id:'calc-stream',object:'chat.completion.chunk',created:1,model:c.body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n')
 chunk({role:'assistant',tool_calls:[{index:0,id:'calc-test',type:'function',function:{name:'preplanning_calculate',arguments:JSON.stringify({title:'座位复算',inputs,steps})}}]},null)
 chunk({},'tool_calls');c.res.end('data: [DONE]\n\n')
 const final=await next('执行有据的席位复算',2)
 assert.match(JSON.stringify(final.body.messages),/120/)
 respond(final,{text:'核算结束。'})
 const result=await run
 assert.equal(result.execution.calculations.length,1);assert.equal(result.execution.calculations[0].steps[0].value,120)
 assert.equal(result.execution.calculations[0].callId,'calc-test')
})

