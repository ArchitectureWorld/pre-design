import {withRetiredSenseNova} from './fixtures/model-policy-history.mjs'
import {confirmedOutlineFixture} from './fixtures/outline.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODEL_CATALOG, defaultPolicy, migrateServicePolicy, validatePolicy, validateSnapshot } from '../src/model-policy.mjs'

const sense = model => ({ provider: 'SenseNova', model })
const official = model => ({ provider: 'deepseek-official', model })
const yaoguang = { provider: 'yaoguang-codex', model: 'yaoguang02-gpt-6-astra' }
const find = (policy, key) => policy.models.find(item => item.provider === key.provider && item.model === key.model)
const invalid = action => assert.throws(action, error => error.statusCode === 400)
const ready = () => {
  const policy = defaultPolicy()
  const primary = find(policy, sense('sensenova-6.8-flash-lite'))
  primary.status = 'verified'
  primary.capabilities = { text: true, tools: true, vision: true, image: false }
  return policy
}

test('normalizes the thirteen active identities without merging independent budgets', () => {
  const policy = validatePolicy(defaultPolicy())
  assert.deepEqual(policy.models.map(({ provider, model }) => [provider, model]), [
    ['SenseNova', 'sensenova-6.8-flash-lite'],
    ['SenseNova', 'deepseek-flash'],
    ['SenseNova', 'glm-5.3'], ['SenseNova', 'kimi-k3'],
    ['deepseek-official', 'deepseek-flash'], ['deepseek-official', 'deepseek-v4-flash'],
    ['deepseek-official', 'deepseek-v4-pro'], ['deepseek-official', 'deepseek-v4-flash-vision-exp'],
    ['Comfyui-PIC', 'Klein'], ['启航引擎AIGC组', 'tt-image-2.5'],
    ['启航引擎AIGC组', 'tt-image-2.5-flare'], ['启航引擎AIGC组', 'tt-image-2.5-sunburst'],
    ['yaoguang-codex', 'yaoguang02-gpt-6-astra'],
  ])
  assert.deepEqual(policy.models.filter(row=>row.provider==='SenseNova').map(({ contextWindow, maxOutputTokens }) => [contextWindow, maxOutputTokens]), [
    [262144, 65536], [1048576, 65536], [1048576, 131072], [1048576, 131072],
  ])
  assert.deepEqual(policy.models.filter(row=>row.provider==='deepseek-official').map(({ contextWindow, maxOutputTokens }) => [contextWindow, maxOutputTokens]), [
    [undefined, 393216], [undefined, 393216], [undefined, 393216], [undefined, 393216],
  ])
  assert.equal(find(policy, sense('kimi-k3')).compat.maxTokensField, 'max_completion_tokens')
  assert.equal(find(policy, { provider: 'Comfyui-PIC', model: 'Klein' }).imageConfig.modelFile, 'flux3-image-klein-bf16.safetensors')
  assert.ok(MODEL_CATALOG.every(item => item.source && item.declaredCapabilities && item.status === 'unverified'))
  assert.equal(find(policy, official('deepseek-v4-flash-vision-exp')).capabilities.vision, false)
  find(policy, sense('deepseek-flash')).maxOutputTokens = 32000
  const normalized = validatePolicy(policy)
  assert.equal(find(normalized, official('deepseek-flash')).maxOutputTokens, 393216)
})

test('瑶光02仅声明文本能力，真实工具能力通过验证后才可执行文本任务', () => {
  const policy = defaultPolicy(), row = find(policy, yaoguang)
  assert.deepEqual(row, { source: '瑶光', ...yaoguang, runtimeProvider: 'yaoguang-codex', status: 'unverified',
    declaredCapabilities: { text: true, tools: false, vision: false, image: false },
    capabilities: { text: true, tools: false, vision: false, image: false },
    maxOutputTokens: 8192, compat: { protocol: 'openai-responses' } })
  policy.routes.text.primary = { ...yaoguang }
  assert.doesNotThrow(() => validatePolicy(policy))
  assert.throws(() => validateSnapshot(policy, ['text']), error => error.code === 'MODEL_POLICY_NOT_READY')
  row.status = 'verified'
  invalid(() => validateSnapshot(policy, ['text']))
  row.capabilities.tools = true
  const snapshot = validateSnapshot(policy, ['text'])
  assert.deepEqual(snapshot.routes.text.primary, yaoguang)
  assert.equal(find(snapshot, yaoguang).declaredCapabilities.tools, false)
})

test('瑶光豁免只接受精确身份和Responses协议，拒绝别名与其他来源伪装', () => {
  const changes = [
    row => { row.provider = 'yaoguang02' },
    row => { row.model = 'yaoguang01-gpt-6-astra' },
    row => { row.model = 'gpt-6-astra' },
    row => { row.runtimeProvider = 'yaoguang02' },
    row => { row.runtimeProvider = 'YAOGUANG-CODEX' },
    row => { row.runtimeProvider = 'ｙａｏｇｕａｎｇ－ｃｏｄｅｘ' },
    row => { row.runtimeProvider = 'safe-looking-adapter' },
    row => { row.runtimeProvider = 'SenseNova' },
    row => { row.source = 'SenseNova' },
    row => { row.compat.protocol = 'openai-completions' },
    row => { delete row.compat },
    row => { row.declaredCapabilities.tools = true },
    row => { delete row.maxOutputTokens },
  ]
  assert.ok(find(defaultPolicy(), yaoguang), '目录必须注册精确瑶光02身份')
  for (const change of changes) {
    const policy = defaultPolicy(); change(find(policy, yaoguang))
    invalid(() => validatePolicy(policy))
  }
  for (const runtimeProvider of ['yaoguang-codex', 'YAOGUANG-CODEX', 'ｙａｏｇｕａｎｇ－ｃｏｄｅｘ']) {
    const policy = defaultPolicy(); policy.models[0].runtimeProvider = runtimeProvider
    invalid(() => validatePolicy(policy))
  }
})

test('历史14项快照保持可读且不被填充，不能用瑶光替换历史身份', () => {
  const historical = withRetiredSenseNova(ready())
  historical.models = historical.models.filter(row => row.provider !== yaoguang.provider)
  historical.revision = 17
  const before = structuredClone(historical)
  invalid(() => validatePolicy(historical))
  const snapshot = validateSnapshot(historical, ['parent', 'text'])
  assert.equal(snapshot.models.length, 14)
  assert.equal(snapshot.revision, 17)
  assert.deepEqual(historical, before)
  assert.throws(() => snapshot.models.push({ ...yaoguang }), TypeError)
  for (const required of defaultPolicy().models.filter(row => row.provider !== yaoguang.provider)) {
    const invalidSubset = defaultPolicy()
    invalidSubset.models = invalidSubset.models.filter(row => row.provider !== required.provider || row.model !== required.model)
    invalid(() => validatePolicy(invalidSubset))
  }
})

test('当前服务迁移仅追加瑶光02且幂等，不改历史配置、能力或路由', () => {
  const historical = ready()
  historical.models = historical.models.filter(row => row.provider !== yaoguang.provider)
  historical.search = { enabled: true, provider: 'ddg', maxResults: 6, maxQueries: 3, timeoutMs: 20000 }
  historical.models[0].runtimeProvider = 'sensenova-linux'
  historical.models[0].maxOutputTokens = 4096
  historical.revision = 19
  const before = structuredClone(historical), migrated = migrateServicePolicy(historical)
  assert.ok(migrated, '旧目录必须生成一份待持久化的新配置')
  assert.equal(migrated.models.length, 13)
  assert.deepEqual(migrated.models.slice(0, -1), before.models)
  assert.deepEqual(migrated.routes, before.routes)
  assert.deepEqual(migrated.search, before.search)
  assert.deepEqual(migrated.limits, before.limits)
  assert.deepEqual(historical, before)
  assert.equal(find(migrated, yaoguang).status, 'unverified')
  assert.equal(migrateServicePolicy(migrated), null)
})

test('default routes keep suggested primaries unverified and do not invent fallbacks', () => {
  const first = defaultPolicy(), second = defaultPolicy()
  for (const role of ['parent', 'text', 'web', 'vision', 'imageLlm']) {
    assert.deepEqual(first.routes[role], { primary: sense('sensenova-6.8-flash-lite'), fallbacks: [] })
  }
  assert.deepEqual(first.routes.image, { primary: { provider: 'Comfyui-PIC', model: 'Klein' }, fallbacks: [] })
  assert.deepEqual(first.limits, { globalConcurrency: 2, perUserConcurrency: 1, maxQueuedPerUser: 10, maxDailyJobsPerUser: 20, maxConcurrentProjectsPerUser:2, maxConcurrentSectionAgents:4 })
  assert.ok(first.models.every(item => item.status === 'unverified'))
  first.models[0].capabilities.text = false
  assert.equal(second.models[0].capabilities.text, true)
  assert.equal(MODEL_CATALOG[0].declaredCapabilities.text, true)
})

test('rejects missing, duplicated or foreign model identities and excluded runtime providers', () => {
  const cases = [
    policy => policy.models.shift(),
    policy => { policy.models[1] = structuredClone(policy.models[0]) },
    policy => { policy.models[0].provider = 'OpenAI' },
    policy => { policy.models[0].model = 'gpt-6-astra' },
  ]
  for (const change of cases) { const policy = defaultPolicy(); change(policy); invalid(() => validatePolicy(policy)) }
  for (const provider of ['openai-codex', 'windows-ollama', 'remote-Ollama', 'Antigravity', 'yaoguang02-gpt-6-astra', 'with-chatgpt', '瑶光Codex', 'OPENAI', 'ＯｐｅｎＡＩ']) {
    const policy = defaultPolicy(); policy.models[0].runtimeProvider = provider
    invalid(() => validatePolicy(policy))
  }
  const mapped = defaultPolicy()
  mapped.models[0].runtimeProvider = 'sensenova-linux'
  mapped.models[0].compat = { protocol: 'openai-completions', maxTokensField: 'max_tokens' }
  assert.equal(validatePolicy(mapped).models[0].runtimeProvider, 'sensenova-linux')
})

test('strict schemas reject secret values, extra fields and invalid budgets without mutating input', () => {
  const changes = [
    policy => { policy.reasoningEffort = 'xhigh' },
    policy => { policy.models[0].apiKey = 'not-a-real-secret' },
    policy => { policy.models[0].capabilities.network = true },
    policy => { policy.models[0].compat = { unknown: true } },
    policy => { policy.models[0].credentialRef = 'not-a-credential-reference' },
    policy => { policy.models[0].contextWindow = 0 },
    policy => { policy.models[0].maxOutputTokens = 262145 },
    policy => { find(policy, sense('kimi-k3')).compat.maxTokensField = 'max_tokens' },
    policy => { policy.routes.text.extra = true },
    policy => { policy.routes.reasoning = { primary: null, fallbacks: [] } },
    policy => { policy.limits.maxDailyJobsPerUser = -1 },
    policy => { policy.limits.unlimited = true },
    policy => { policy.revision = 1.5 },
  ]
  for (const change of changes) { const policy = defaultPolicy(); change(policy); invalid(() => validatePolicy(policy)) }
  const policy = defaultPolicy()
  policy.models[0].credentialRef = 'credential:sensenova-linux'
  const before = JSON.stringify(policy), normalized = validatePolicy(policy)
  assert.equal(normalized.models[0].credentialRef, 'credential:sensenova-linux')
  normalized.models[0].maxOutputTokens = 20
  assert.equal(JSON.stringify(policy), before)
})

test('normalization cannot drop handed-over budgets or collapse different sources into one runtime provider', () => {
  const changes = [
    policy => { delete policy.models[0].contextWindow },
    policy => { delete policy.models[0].maxOutputTokens },
    policy => { delete find(policy, official('deepseek-v4-pro')).maxOutputTokens },
    policy => { policy.models[0].runtimeProvider = 'shared-adapter'; find(policy, official('deepseek-flash')).runtimeProvider = 'shared-adapter' },
    policy => { find(policy, official('deepseek-flash')).runtimeProvider = 'sensenova' },
  ]
  for (const change of changes) { const policy = defaultPolicy(); change(policy); invalid(() => validatePolicy(policy)) }
})

test('旧跨项目不限开关迁移为默认两项目，管理员的新配置与历史快照可回读',()=>{
 const old=ready()
 delete old.limits.maxConcurrentProjectsPerUser
 old.limits.unlimitedProjectConcurrency=true
 const before=structuredClone(old),updated=migrateServicePolicy(old)
 assert.equal(updated?.limits.maxConcurrentProjectsPerUser,2)
 assert(!Object.hasOwn(updated.limits,'unlimitedProjectConcurrency'))
 assert.equal(migrateServicePolicy(updated),null)
 assert.equal(validateSnapshot(old,['parent']).limits.unlimitedProjectConcurrency,true)
 assert.deepEqual(old,before)
 assert.equal(validatePolicy(old).limits.maxConcurrentProjectsPerUser,2)
 const adjusted=structuredClone(updated)
 adjusted.limits.maxConcurrentProjectsPerUser=5
 assert.equal(validatePolicy(adjusted).limits.maxConcurrentProjectsPerUser,5)
 assert.equal(migrateServicePolicy(adjusted),null)
 const forbidden=structuredClone(updated)
 forbidden.limits.maxConcurrentProjectsPerUser=0
 invalid(()=>validatePolicy(forbidden))
})

test('routes reject excluded keys, duplicate candidates and incompatible verified models', () => {
  const changes = [
    policy => { policy.routes.parent.primary = { provider: 'OpenAI', model: 'gpt-6-astra' } },
    policy => { policy.routes.imageLlm.primary = { provider: 'Comfyui-PIC', model: 'Klein' } },
    policy => { policy.routes.vision.primary = sense('deepseek-v4-pro') },
    policy => { policy.routes.text.fallbacks = [sense('sensenova-6.8-flash-lite')] },
    policy => { policy.routes.text.fallbacks = [sense('deepseek-v4-pro')] },
    policy => { find(policy, sense('sensenova-6.8-flash-lite')).capabilities.tools = false },
    policy => { const entry = find(policy, official('deepseek-v4-pro')); entry.status = 'verified'; policy.routes.vision.fallbacks = [official('deepseek-v4-pro')] },
  ]
  for (const change of changes) { const policy = ready(); change(policy); invalid(() => validatePolicy(policy)) }
  const policy = ready(), entry = find(policy, official('deepseek-v4-pro'))
  entry.status = 'verified'; entry.capabilities.tools = true
  policy.routes.text.fallbacks = [official('deepseek-v4-pro')]
  assert.deepEqual(validatePolicy(policy).routes.text.fallbacks, [official('deepseek-v4-pro')])
  policy.routes.text.fallbacks.push(official('deepseek-v4-pro'))
  invalid(() => validatePolicy(policy))
})

test('text primary and fallback require tool capability for native structured submissions', () => {
  for (const placement of ['primary', 'fallback']) {
    const policy = ready(), textOnly = find(policy, official('deepseek-v4-pro'))
    textOnly.status = 'verified'
    assert.deepEqual(textOnly.capabilities, { text: true, tools: false, vision: false, image: false })
    if (placement === 'primary') policy.routes.text.primary = official('deepseek-v4-pro')
    else policy.routes.text.fallbacks = [official('deepseek-v4-pro')]
    invalid(() => validatePolicy(policy))
    invalid(() => validateSnapshot(policy, ['text']))
    textOnly.capabilities.tools = true
    assert.doesNotThrow(() => validateSnapshot(policy, ['text']))
  }
})

test('research cannot enqueue or reserve quota with a persisted verified text model lacking tools', async t => {
  const [{ default: pg }, { createApp }, { mkdtemp, rm }, { tmpdir }, { join }, { randomUUID }] = await Promise.all([
    import('pg'), import('../src/server.mjs'), import('node:fs/promises'), import('node:os'), import('node:path'), import('node:crypto'),
  ])
  const connection = { host: '/tmp/pre-design-pg-1000', port: 55439, database: 'pre_design_web', user: 'zetta' }
  const schema = `text_tools_${randomUUID().replaceAll('-', '')}`, pool = new pg.Pool(connection)
  await pool.query(`CREATE SCHEMA ${schema}`)
  const db = new pg.Pool({ ...connection, options: `-c search_path=${schema}` }), root = await mkdtemp(join(tmpdir(), 'pre-text-tools-'))
  let app, runs = 0
  t.after(async () => {
    try { await app?.close() } finally { await db.end(); await pool.query(`DROP SCHEMA ${schema} CASCADE`); await pool.end(); await rm(root, { recursive: true, force: true }) }
  })
  const contexts = new Map(), workers = {
    async call(project, body) {
      if (body.operation === 'create') contexts.set(project.id, { project: { projectId: project.id, currentRevision: 0 }, stateObjects: [], proposals: [], revisions: [] })
      if (body.operation === 'research-plan') return { catalog: { chapters: [], modules: [{ id: '1.01', title: '项目基本情况' }] }, plan: { activeModuleIds: ['1.01'], pendingModuleIds: [], blockedModuleIds: [] } }
      return structuredClone(contexts.get(project.id))
    },
    async runResearch() { runs++; return { status: 'partial', selectedModuleIds: ['1.01'], modules: [], limitations: [] } },
    async closeAll() {},
  }
  const token = randomUUID()
  app = await createApp({ db, workers, projectsRoot: root, users: [{ id: 'operator', token, role: 'admin' }] })
  const request = (url, payload) => app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload })
  const created = await request('/api/projects', { requestId: randomUUID(), name: '工具能力边界测试' })
  assert.equal(created.statusCode, 200, created.body)
  const policy = ready(), textOnly = find(policy, official('deepseek-v4-pro'))
  textOnly.status = 'verified'; policy.routes.text.primary = official('deepseek-v4-pro')
  // Simulates a version saved under the previous text-only capability contract.
  await db.query('UPDATE platform_policy_versions SET policy=$1 WHERE revision=1', [policy])
  await confirmedOutlineFixture(db,created.json().id)
  const response = await request(`/api/projects/${created.json().id}/research`, { requestId: randomUUID(), baseRevision: 0, moduleIds: ['1.01'],
    flags: { industryPlanning: false, existingBuildings: false, externalPartners: false, marketing: false } })
  assert.equal(response.statusCode, 400, response.body)
  assert.equal(response.json().code, 'INVALID_MODEL_POLICY')
  await app.waitForJobs()
  assert.equal((await db.query('SELECT count(*)::int AS count FROM jobs')).rows[0].count, 0)
  assert.equal((await db.query('SELECT count(*)::int AS count FROM job_reservations')).rows[0].count, 0)
  assert.equal(runs, 0)
})

test('execution checks only required roles and returns independent immutable snapshots', () => {
  const draft = defaultPolicy()
  assert.doesNotThrow(() => validatePolicy(draft))
  assert.throws(() => validateSnapshot(draft), error => error.statusCode === 503 && error.code === 'MODEL_POLICY_NOT_READY' && error.notReady[0].role === 'parent')
  const policy = ready(), snapshot = validateSnapshot(policy, ['parent', 'text', 'web', 'vision'])
  policy.limits.globalConcurrency = 10
  assert.equal(snapshot.limits.globalConcurrency, 2)
  assert.throws(() => { snapshot.limits.globalConcurrency = 7 }, TypeError)
  assert.throws(() => { snapshot.routes.parent.primary.model = 'gpt-6-astra' }, TypeError)
  assert.throws(() => validateSnapshot(policy, ['image']), error => error.statusCode === 503 && error.notReady.some(item => item.role === 'image'))
  assert.doesNotThrow(() => validateSnapshot(draft, []))
  invalid(() => validateSnapshot(policy, ['unknown']))
  invalid(() => validateSnapshot(policy, ['parent', 'parent']))
})

test('Klein execution requires a verified companion LLM and preserves workflow references', () => {
  const policy = defaultPolicy(), klein = find(policy, { provider: 'Comfyui-PIC', model: 'Klein' })
  klein.status = 'verified'
  klein.imageConfig.textToImageWorkflow = 'workflows/klein-text.json'
  klein.imageConfig.referenceImageWorkflow = 'workflows/klein-edit.json'
  assert.throws(() => validateSnapshot(policy, ['image']), error => error.statusCode === 503 && error.notReady.some(item => item.role === 'imageLlm'))
  const primary = find(policy, sense('sensenova-6.8-flash-lite'))
  primary.status = 'verified'; primary.capabilities.tools = true
  const snapshot = validateSnapshot(policy, ['image'])
  assert.equal(find(snapshot, { provider: 'Comfyui-PIC', model: 'Klein' }).imageConfig.referenceImageWorkflow, 'workflows/klein-edit.json')
  policy.routes.parent.primary = null
  assert.throws(() => validateSnapshot(policy, ['parent']), error => error.statusCode === 503 && error.notReady[0].reason === 'missing_primary')
})


test('SenseNova 两项 ID 修正只迁移新配置，旧快照保持原模型名和版本',()=>{
 const old=ready();old.revision=16
 for(const row of old.models)if(row.provider==='SenseNova'){if(row.model==='deepseek-flash')row.model='deepseek-v4-flash';if(row.model==='glm-5.3')row.model='glm-5.2'}
 old.routes.text.primary=sense('deepseek-v4-flash')
 const before=structuredClone(old),updated=migrateServicePolicy(old)
 assert(updated);assert(find(updated,sense('deepseek-flash')));assert(find(updated,sense('glm-5.3')))
 assert(!find(updated,sense('deepseek-v4-flash')));assert(!find(updated,sense('glm-5.2')))
 assert.deepEqual(updated.routes.text.primary,sense('deepseek-flash'))
 assert.deepEqual(updated.models.filter(r=>r.provider!=='SenseNova'),old.models.filter(r=>r.provider!=='SenseNova'))
 assert.deepEqual(updated.limits,old.limits);assert.equal(migrateServicePolicy(updated),null)
 assert.deepEqual(old,before);const snapshot=validateSnapshot(old,[])
 assert(find(snapshot,sense('deepseek-v4-flash')));assert(find(snapshot,sense('glm-5.2')));assert.equal(snapshot.revision,16)
 invalid(()=>validatePolicy(old))
})

test('退役两项只影响SenseNova当前目录，历史15项快照可读且不被改写',async()=>{
 const {withRetiredSenseNova}=await import('./fixtures/model-policy-history.mjs'),old=withRetiredSenseNova(ready()),before=structuredClone(old)
 old.revision=20;before.revision=20
 assert.equal(old.models.length,15);assert.equal(validateSnapshot(old,['parent']).models.length,15)
 const current=migrateServicePolicy(old);assert(current)
 assert.equal(current.models.length,13)
 assert(!current.models.some(m=>m.provider==='SenseNova'&&['sensenova-6.7-flash-lite','deepseek-v4-pro'].includes(m.model)))
 assert(current.models.some(m=>m.provider==='deepseek-official'&&m.model==='deepseek-v4-pro'))
 assert.deepEqual(current.routes,old.routes);assert.deepEqual(current.limits,old.limits);assert.deepEqual(old,before)
 assert.equal(defaultPolicy().models.length,13);assert.equal(migrateServicePolicy(current),null)
 invalid(()=>validatePolicy(old))
})

test('移除退役主模型会清空对应路由，备用链中仅移除退役条目',async()=>{
 const {withRetiredSenseNova}=await import('./fixtures/model-policy-history.mjs'),old=withRetiredSenseNova(ready())
 for(const row of old.models.filter(m=>m.provider==='SenseNova')){row.status='verified';row.capabilities.tools=true}
 old.routes.parent={primary:sense('deepseek-v4-pro'),fallbacks:[sense('sensenova-6.8-flash-lite')]}
 old.routes.text.fallbacks=[sense('deepseek-v4-pro'),sense('deepseek-flash')]
 const current=migrateServicePolicy(old)
 assert.deepEqual(current.routes.parent,{primary:null,fallbacks:[]})
 assert.deepEqual(current.routes.text.fallbacks,[sense('deepseek-flash')])
})
