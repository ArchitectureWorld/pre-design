import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createBaseTables, createTestDb } from './support/dossier-db.mjs'

const pgTest = (name, fn) => test(name, { skip: !process.env.PRE_DOSSIER_TEST_DATABASE }, fn)
const task = (id, dependsOn = []) => ({
  id, chapterId: '01', title: `研究项 ${id}`, depth: 'inventory', skillIds: ['C01.01'], dependsOn,
})
const candidate = {
  finding: { status: 'conditional', answer: '还需核实 /home/private/owner.txt 的条目',
    conclusions: [{ kind: 'inference', text: '初步判断', evidenceIndexes: [0], assumptions: ['内部假设'] }], gaps: ['需补证'] },
  evidence: [{ path: '/tmp/original-file', quote: '私有原文' }], webReads: [{ text: '原始网页正文' }],
}
const receipt = { model: 'private-model', trace: 'private-request' }
const pass = { decision: 'pass', issues: [] }

pgTest('只有真实登记且无专业主责或协同方法的节可用空方法清单入队', async t => {
  const {compileResearchPlan}=await import('../src/research-matrix.mjs')
  const {store,input}=await fixture(t)
  const tasks=['已有资料、已知条件和暂时不清楚的问题','国内外类似项目的成功经验与教训']
  const chapters=tasks.map((title,i)=>({id:i?'03':'01',tasks:[title]}))
  const plan=compileResearchPlan({version:1,flow:['01','03'],draft:{chapters}})
  const run=await input(plan.tasks)
  await store.open(run)
  const claim=await store.claim(run.jobId)
  assert.deepEqual(claim.spec.skillIds,[])
  assert.equal(claim.spec.sectionBinding.sectionId,'S01.05')
  const first=plan.tasks[0]
  for(const changed of [
    {...first,sectionBinding:undefined},
    {...first,chapterId:'02'},
    {...first,title:'另一项自由任务',sectionBinding:{...first.sectionBinding,basis:'adopted_template'}},
    {...first,sectionBinding:{...first.sectionBinding,sectionId:'S01.01'}},
    {...first,sectionBinding:{...first.sectionBinding,roles:{owner:[],support:[]}}},
  ])await assert.rejects(store.open(await input([changed])),{code:'SECTION_PLAN_INVALID'})
})

pgTest('真实的自由节前置成环时保留所涉任务编号，在派单前返回诊断',async t=>{
  const {store,input}=await fixture(t)
  const run=await input([task('required-survey',['future-package']),task('future-package',['required-survey'])])
  await assert.rejects(store.open(run),e=>e.code==='SECTION_PLAN_INVALID'&&/required-survey.*future-package.*required-survey/.test(e.message))
  assert.equal(await store.status(run.projectId,run.jobId),null)
})

pgTest('仅公开已审候选与本次工具收执相符的复算参数和步骤，原文、路径和调用记录留在审计库',async t=>{
 const {calculateWorksheet}=await import('../src/section-calculation.mjs')
 const {store,input}=await fixture(t)
 const run=await input([{...task('calc'),chapterId:'10',skillIds:['C10.02']}])
 await store.open(run)
 const claim=await store.claim(run.jobId)
 const sourceId='private-source-id',quote='PRIVATE_SOURCE 原文约定资料共20份。'
 const calc={...calculateWorksheet({title:'运营情景',inputs:[
  {id:'units',label:'批内数量',literal:'20',unit:'份',basis:'scenario',sourceId,quote}
 ],steps:[{id:'total',label:'合计数量',operation:'sum',operands:['units'],unit:'份'}]},
 [{sourceId,contentHash:'b'.repeat(64),text:quote,locator:'/home/private/quotation'}]),callId:'private-tool-call'}
 const unmatched={...calc,callId:'private-other-call'}
 const invalidHash={...calc,hash:'a'.repeat(64),callId:'private-invalid-hash'}
 await store.saveResearch(run.jobId,claim.attemptId,{...candidate,calculations:[calc,unmatched,invalidHash]},
  {...receipt,calculations:[calc,invalidHash],rawRequest:'/home/private/provider-request'})
 assert.equal((await store.status(run.projectId)).sections[0].calculations,undefined)
 const review=await store.claim(run.jobId)
 await store.saveReview(run.jobId,review.attemptId,pass,receipt)
 const section=(await store.status(run.projectId)).sections[0]
 assert.deepEqual(section.calculations,[{title:'运营情景',
  inputs:[{id:'units',label:'批内数量',literal:'20',value:20,unit:'份',basis:'scenario'}],
  steps:[{id:'total',label:'合计数量',operation:'sum',operands:['units'],value:20,unit:'份',basis:'scenario'}]}])
 assert.doesNotMatch(JSON.stringify(section.calculations),/private|PRIVATE_SOURCE|contentHash|callId|sourceId|quote|locator|rawRequest/u)
})

pgTest('同一项目不同章节共用研究 Agent 名额，前期设计和独立审核分别限流', async t => {
  const { db, input } = await fixture(t)
  const { createSectionAgentStore } = await import('../src/section-agent-store.mjs')
  const config = { maxConcurrentSectionAgents: 1, sectionAgentInstanceLimits: { design: 2, review: 1 } }
  const store = await createSectionAgentStore(db, { getInstanceLimits: async () => config })
  const otherProject = randomUUID()
  await db.query('INSERT INTO projects(id,name) VALUES($1,$2)', [otherProject, '另一项目'])
  const first = await input([task('a'),{...task('b'),chapterId:'09',skillIds:['C09.01']},
    {...task('c'),chapterId:'07',skillIds:['C07.03'],sectionBinding:{roles:{owner:['C07.03']}}},
    ...['d','e'].map(id=>({...task(id),chapterId:'08',skillIds:['C08.01']}))])
  const other = await input([task('other')], { projectId: otherProject })
  await store.open(first)
  await store.open(other)

  const [a, separate] = await Promise.all([store.claim(first.jobId), store.claim(other.jobId)])
  assert.equal(a.taskId,'a')
  assert.equal(separate.taskId,'other')
  const c = await store.claim(first.jobId)
  const d = await store.claim(first.jobId)
  assert.deepEqual([c.taskId,d.taskId],['c','d'])
  assert.deepEqual(await store.claim(first.jobId),{waitingForCapacity:true})
  await store.saveResearch(first.jobId,c.attemptId,candidate,receipt)
  const review = await store.claim(first.jobId)
  assert.equal(review.role,'review')
  assert.equal((await store.claim(first.jobId)).taskId,'e')
  await store.saveResearch(first.jobId,d.attemptId,candidate,receipt)
  assert.deepEqual(await store.claim(first.jobId),{waitingForCapacity:true})
  config.sectionAgentInstanceLimits.research = 2
  assert.equal((await store.claim(first.jobId)).taskId,'b')
  await store.saveReview(first.jobId,review.attemptId,pass,receipt)
  assert.equal((await store.claim(first.jobId)).taskId,'d')
  assert.equal((await store.status(other.projectId,other.jobId)).counts.active,1)
})

async function fixture(t) {
  const env = await createTestDb()
  t.after(env.close)
  assert.equal(env.engine, 'postgresql')
  await createBaseTables(env.db)
  const projectId = randomUUID()
  await env.db.query('INSERT INTO projects(id,name) VALUES($1,$2)', [projectId, '逐节存储测试'])
  const { createSectionAgentStore } = await import('../src/section-agent-store.mjs')
  const store = await createSectionAgentStore(env.db)
  async function input(tasks = [task('a')], overrides = {}) {
    const params = { projectId, jobId: randomUUID(), ownerId: 'tester', inputHash: 'input-A', outlineVersion: 2,
      policyRevision: 4, tasks, ...overrides }
    await env.db.query("INSERT INTO jobs(id,project_id,kind,status) VALUES($1,$2,'section-research','running')",
      [params.jobId, params.projectId])
    return params
  }
  return { store, db: env.db, input, projectId, reopen: () => createSectionAgentStore(env.db) }
}

// A claim reserves a real dispatch even while its worker is outside the transaction.
pgTest('并发领取不重复，候选须经独立审核，只有已通过的上游结果进入下一节', async t => {
  const { store, input, reopen } = await fixture(t)
  const upstream = { ...task('a'), limitations: ['保留冻结限制'] }
  const run = await input([task('b', ['a']), upstream, task('x')])
  await store.open(run)
  const handles = [store, await reopen()]
  const claims = (await Promise.all(Array.from({ length: 8 }, (_, i) => handles[i % 2].claim(run.jobId)))).filter(Boolean)
  assert.deepEqual(claims.map(c => c.taskId).sort(), ['a', 'x'])
  assert.equal(new Set(claims.map(c => c.attemptId)).size, 2)
  const a = claims.find(c => c.taskId === 'a')
  assert.deepEqual(a.spec, upstream)
  assert.equal(a.role, 'research')
  assert.deepEqual(a.dependencies, [])
  assert.deepEqual(a.feedback, [])
  assert.equal(a.candidate, null)
  assert.equal((await store.status(run.projectId)).counts.active, 2)
  await store.saveResearch(run.jobId, a.attemptId, candidate, receipt)
  assert.deepEqual(await store.approved(run.jobId), [])
  const review = await handles[1].claim(run.jobId)
  assert.equal(review.taskId, 'a')
  assert.equal(review.role, 'review')
  assert.notEqual(review.attemptId, a.attemptId)
  assert.deepEqual(review.candidate, candidate)
  assert.equal(await store.claim(run.jobId), null)
  await store.saveReview(run.jobId, review.attemptId, pass, receipt)
  const child = await store.claim(run.jobId)
  assert.equal(child.taskId, 'b')
  assert.deepEqual(child.dependencies, [{ taskId: 'a', candidate }])
  assert.deepEqual(await handles[1].approved(run.jobId), [{ taskId: 'a', candidate, review: pass }])
  const summary = await handles[1].status(run.projectId, run.jobId)
  assert.equal(summary.inputHash, 'input-A')
  assert.deepEqual(summary.counts, { total: 3, approved: 1, blocked: 0, active: 2 })
  assert.deepEqual(summary.sections.find(s => s.taskId === 'a').finding, {
    status: 'conditional', answer: '还需核实 [内部路径] 的条目', conclusions: [{ kind: 'inference', text: '初步判断' }], gaps: ['需补证'],
  })
  assert.doesNotMatch(JSON.stringify(summary), /private-|私有原文|原始网页正文|内部假设|evidenceIndexes|\/home\/|webReads/)
})

pgTest('同一操作幂等，异角色、异内容、异任务及已停止的迟到结果均被拒绝', async t => {
  const { store, input } = await fixture(t)
  const run = await input()
  await Promise.all([store.open(run), store.open(run)])
  await assert.rejects(store.open({ ...run, tasks: [task('renamed')] }), { code: 'SECTION_RUN_CONFLICT' })
  const a = await store.claim(run.jobId)
  await assert.rejects(store.saveReview(run.jobId, a.attemptId, pass, receipt), { code: 'SECTION_ATTEMPT_STALE' })
  await assert.rejects(store.saveResearch(randomUUID(), a.attemptId, candidate, receipt), { code: 'SECTION_ATTEMPT_STALE' })
  await assert.rejects(store.saveResearch(run.jobId, a.attemptId, { finding: { taskId: 'other' } }, receipt),
    { code: 'SECTION_RESULT_INVALID' })
  await Promise.all([store.saveResearch(run.jobId, a.attemptId, candidate, receipt),
    store.saveResearch(run.jobId, a.attemptId, candidate, { trace: 'private-request', model: 'private-model' })])
  await assert.rejects(store.saveResearch(run.jobId, a.attemptId, { changed: true }, receipt), { code: 'SECTION_ATTEMPT_CONFLICT' })
  await assert.rejects(store.saveResearch(run.jobId, a.attemptId, candidate, { trace: 'changed' }), { code: 'SECTION_ATTEMPT_CONFLICT' })
  const review = await store.claim(run.jobId)
  await store.stop(run.jobId, 'cancelled')
  await store.stop(run.jobId, 'interrupted')
  await assert.rejects(store.saveReview(run.jobId, review.attemptId, pass, receipt), { code: 'SECTION_ATTEMPT_STALE' })
  assert.equal(await store.claim(run.jobId), null)
  assert.equal((await store.status(run.projectId, run.jobId)).status, 'cancelled')
  assert.deepEqual(await store.approved(run.jobId), [])
})

pgTest('审核意见同义空白或调序后重复会早停，阻塞沿依赖传播，独立分支仍可通过', async t => {
  const { store, input } = await fixture(t)
  const run = await input([task('a'), task('b', ['a']), task('c', ['b']), task('x')])
  await store.open(run)
  const first = await store.claim(run.jobId)
  await store.saveResearch(run.jobId, first.attemptId, candidate, receipt)
  const review = await store.claim(run.jobId)
  await store.saveReview(run.jobId, review.attemptId, { decision: 'revise', issues: ['补证据', '补规模'] }, receipt)
  const retry = await store.claim(run.jobId)
  assert.equal(retry.taskId, 'a')
  assert.deepEqual(retry.candidate, candidate)
  assert.deepEqual(retry.feedback, ['补证据', '补规模'])
  await store.saveResearch(run.jobId, retry.attemptId, { ...candidate, v: 2 }, receipt)
  const again = await store.claim(run.jobId)
  await store.saveReview(run.jobId, again.attemptId, { decision: 'revise', issues: ['补规模', '  补证据  '] }, receipt)
  const independent = await store.claim(run.jobId)
  assert.equal(independent.taskId, 'x')
  await store.saveResearch(run.jobId, independent.attemptId, candidate, receipt)
  await store.saveReview(run.jobId, (await store.claim(run.jobId)).attemptId, pass, receipt)
  assert.equal(await store.claim(run.jobId), null)
  const summary = await store.status(run.projectId)
  assert.equal(summary.status, 'partial')
  assert.deepEqual(summary.counts, { total: 4, approved: 1, blocked: 3, active: 0 })
  assert.deepEqual(summary.sections.map(s => [s.taskId, s.attempts]), [['a', 4], ['b', 0], ['c', 0], ['x', 2]])
  assert.equal(await store.findApprovedRun(run.projectId, run.inputHash), null)
})

pgTest('恢复保留审核返工预算、候选和历史意见；不能并发分叉重用同一份有限预算', async t => {
  const { store, input } = await fixture(t)
  const run = await input()
  await store.open(run)
  for (const issue of ['补区位', '补市场']) {
    await store.saveResearch(run.jobId, (await store.claim(run.jobId)).attemptId, candidate, receipt)
    await store.saveReview(run.jobId, (await store.claim(run.jobId)).attemptId, { decision: 'revise', issues: [issue] }, receipt)
  }
  await store.stop(run.jobId, 'interrupted')
  const children = await Promise.all([input(run.tasks, { resumeFromJobId: run.jobId }), input(run.tasks, { resumeFromJobId: run.jobId })])
  const opened = await Promise.allSettled(children.map(child => store.open(child)))
  assert.equal(opened.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(opened.find(r => r.status === 'rejected').reason.code, 'SECTION_RESUME_CONFLICT')
  const child = children[opened.findIndex(r => r.status === 'fulfilled')]
  const retry = await store.claim(child.jobId)
  assert.deepEqual(retry.feedback, ['补市场'])
  assert.deepEqual(retry.candidate, candidate)
  await store.saveResearch(child.jobId, retry.attemptId, candidate, receipt)
  const final = await store.claim(child.jobId)
  await store.saveReview(child.jobId, final.attemptId, { decision: 'revise', issues: ['补边界'] }, receipt)
  assert.equal(await store.claim(child.jobId), null)
  const result = await store.status(run.projectId)
  assert.equal(result.jobId, child.jobId)
  assert.equal(result.status, 'blocked')
  assert.equal(result.sections[0].attempts, 6)
  assert.equal(result.sections[0].revision, 2)
})

pgTest('中断后的审核候选可继续，已领取但结果不明的付费尝试不能自动重放', async t => {
  const { store, input, reopen } = await fixture(t)
  const run = await input([task('approved'), task('candidate'), task('uncertain'), task('dependent', ['uncertain']), task('fresh')])
  await store.open(run)
  const a = await store.claim(run.jobId)
  await store.saveResearch(run.jobId, a.attemptId, candidate, receipt)
  await store.saveReview(run.jobId, (await store.claim(run.jobId)).attemptId, pass, receipt)
  const ready = await store.claim(run.jobId), unknown = await store.claim(run.jobId)
  await store.saveResearch(run.jobId, ready.attemptId, candidate, receipt)
  await store.stop(run.jobId, 'interrupted')
  const child = await input(run.tasks, { resumeFromJobId: run.jobId })
  const other = await reopen()
  await other.open(child)
  const reopenedReview = await other.claim(child.jobId)
  assert.equal(reopenedReview.taskId, 'candidate')
  assert.equal(reopenedReview.role, 'review')
  assert.deepEqual(reopenedReview.candidate, candidate)
  await other.saveReview(child.jobId, reopenedReview.attemptId, pass, receipt)
  assert.equal((await other.claim(child.jobId)).taskId, 'fresh')
  assert.equal(await other.claim(child.jobId), null)
  const s = await other.status(run.projectId, child.jobId)
  assert.deepEqual(s.sections.map(v => [v.taskId,v.status,v.attempts]), [
    ['approved','approved',2], ['candidate','approved',2], ['uncertain','blocked',1],
    ['dependent','blocked',0], ['fresh','researching',1],
  ])
  assert.deepEqual((await other.approved(child.jobId)).map(v => v.taskId), ['approved','candidate'])
  await assert.rejects(store.saveResearch(run.jobId, unknown.attemptId, candidate, receipt), { code: 'SECTION_ATTEMPT_STALE' })
})

pgTest('同一输入的新运行重新研究，显式恢复及通过结果查询均校验项目和冻结基线', async t => {
  const { store, db, input } = await fixture(t)
  const run = await input()
  await store.open(run)
  await store.saveResearch(run.jobId, (await store.claim(run.jobId)).attemptId, candidate, receipt)
  await store.saveReview(run.jobId, (await store.claim(run.jobId)).attemptId, pass, receipt)
  assert.equal((await store.status(run.projectId)).status, 'completed')
  assert.equal(await store.findApprovedRun(run.projectId, run.inputHash), run.jobId)
  assert.equal(await store.findApprovedRun(run.projectId, 'input-B'), null)
  assert.equal(await store.findApprovedRun(run.projectId, run.inputHash, { outlineVersion: 3 }), null)
  assert.equal(await store.findApprovedRun(run.projectId, run.inputHash, { policyRevision: 9 }), null)
  assert.equal(await store.findApprovedRun(run.projectId, run.inputHash, { tasks: [task('other')] }), null)
  const otherId = randomUUID()
  await db.query('INSERT INTO projects(id,name) VALUES($1,$2)', [otherId,'另一项目'])
  assert.equal(await store.status(otherId, run.jobId), null)
  assert.equal(await store.findApprovedRun(otherId, run.inputHash), null)
  for (const patch of [{ projectId: otherId }, { ownerId: 'other' }, { inputHash: 'input-B' },
    { outlineVersion: 3 }, { policyRevision: 9 }, { tasks: [task('other')] }]) {
    const bad = await input(run.tasks, { resumeFromJobId: run.jobId, ...patch })
    await assert.rejects(store.open(bad), { code: 'SECTION_RESUME_MISMATCH' })
    assert.equal(await store.status(bad.projectId, bad.jobId), null)
  }
  for (let i = 0; i < 2; i++) {
    const child = await input(run.tasks, { resumeFromJobId: run.jobId })
    await store.open(child)
    assert.equal((await store.status(run.projectId)).jobId, child.jobId)
    assert.equal(await store.claim(child.jobId), null)
    assert.deepEqual(await store.approved(child.jobId), [{ taskId: 'a', candidate, review: pass }])
  }
  const fresh = await input(run.tasks)
  await store.open(fresh)
  assert.equal((await store.claim(fresh.jobId)).role, 'research')
})

pgTest('任务图引用、重名及环在入库前校验，重复打开仍保留在途租约', async t => {
  const { store, input } = await fixture(t)
  for (const tasks of [[], [task('a'), task('a')], [task('a', ['b'])],
    [task('a', ['b']), task('b', ['c']), task('c', ['a'])], [task('a', ['a'])]]) {
    const bad = await input(tasks)
    await assert.rejects(store.open(bad), { code: 'SECTION_PLAN_INVALID' })
    assert.equal(await store.status(bad.projectId, bad.jobId), null)
  }
  const run = await input()
  await store.open(run)
  const held = await store.claim(run.jobId)
  await store.open(run)
  assert.equal(await store.claim(run.jobId), null)
  const child = await input(run.tasks, { resumeFromJobId: run.jobId })
  await assert.rejects(store.open(child), { code: 'SECTION_RESUME_ACTIVE' })
  await store.failAttempt(run.jobId, held.attemptId, { code: 'PROVIDER_TIMEOUT', message: '/tmp/private-diagnostic', uncertain: true })
  await store.open(child)
  assert.equal(await store.claim(child.jobId), null)
  const summary = await store.status(run.projectId)
  assert.equal(summary.status, 'blocked')
  assert.doesNotMatch(JSON.stringify(summary), /private-diagnostic|PROVIDER_TIMEOUT/)
})

pgTest('明确失败只在显式恢复时重试，仍受原角色次数上限约束', async t => {
  const { store, input } = await fixture(t)
  let run = await input([task('a'),task('b',['a'])])
  await store.open(run)
  for (let i = 1; i <= 3; i++) {
    const a = await store.claim(run.jobId)
    assert.equal(a.taskId, 'a')
    const error = { code: 'INVALID_OUTPUT', message: '原始错误 /tmp/execution.txt', uncertain: false }
    await store.failAttempt(run.jobId, a.attemptId, error)
    await store.failAttempt(run.jobId, a.attemptId, error)
    assert.equal(await store.claim(run.jobId), null)
    const summary = await store.status(run.projectId)
    assert.equal(summary.status, 'blocked')
    assert.equal(summary.sections[0].attempts, i)
    assert.equal(summary.sections[1].status, 'blocked')
    assert.doesNotMatch(JSON.stringify(summary), /execution.txt|INVALID_OUTPUT/)
    run = await input(run.tasks, { resumeFromJobId: run.jobId })
    await store.open(run)
  }
  assert.equal(await store.claim(run.jobId), null)
})

pgTest('父任务中止先于存储回调时拒收迟到结果，重启冻结遗留付费调用并保留未领取工作', async t => {
  const { store, db, input, reopen } = await fixture(t)
  const run = await input([task('inflight'), task('fresh')])
  await store.open(run)
  const inFlight = await store.claim(run.jobId)
  await db.query("UPDATE jobs SET status='interrupted' WHERE id=$1",[run.jobId])
  await assert.rejects(store.saveResearch(run.jobId,inFlight.attemptId,candidate,receipt),{code:'SECTION_ATTEMPT_STALE'})
  const restarted = await reopen()
  assert.equal((await restarted.status(run.projectId)).status, 'interrupted')
  assert.equal(await restarted.claim(run.jobId), null)
  const child = await input(run.tasks,{resumeFromJobId:run.jobId})
  await restarted.open(child)
  assert.equal((await restarted.claim(child.jobId)).taskId,'fresh')
  assert.equal(await restarted.claim(child.jobId),null)
})

pgTest('研究候选与独立收执在同一事务中提交，失败回滚后可幂等恢复', async t => {
  const { store, db, input } = await fixture(t)
  const run = await input()
  await store.open(run)
  const a = await store.claim(run.jobId)
  await db.query(`CREATE FUNCTION fail_once_update() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'simulated rollback'; END $$;
    CREATE TRIGGER reject_result BEFORE UPDATE ON pd_section_agent_tasks FOR EACH ROW EXECUTE FUNCTION fail_once_update()`)
  await assert.rejects(store.saveResearch(run.jobId, a.attemptId, candidate, receipt), /simulated rollback/)
  await db.query('DROP TRIGGER reject_result ON pd_section_agent_tasks')
  let audit = (await db.query('SELECT result,receipt FROM pd_section_agent_attempts WHERE id=$1',[a.attemptId])).rows[0]
  assert.deepEqual(audit,{result:null,receipt:null})
  assert.equal((await store.status(run.projectId)).sections[0].status,'researching')
  await store.saveResearch(run.jobId, a.attemptId, candidate, receipt)
  audit = (await db.query('SELECT result,receipt FROM pd_section_agent_attempts WHERE id=$1',[a.attemptId])).rows[0]
  assert.deepEqual(audit,{result:candidate,receipt})
  const review = await store.claim(run.jobId)
  await assert.rejects(store.saveReview(run.jobId, review.attemptId, { decision:'pass',issues:[''] }, receipt), {code:'SECTION_RESULT_INVALID'})
  await store.saveReview(run.jobId, review.attemptId, { decision:'blocked',issues:['缺基础资料'] }, receipt)
  assert.equal((await store.status(run.projectId)).status, 'blocked')
})

pgTest('模型收执与当前尝试、角色和冻结策略绑定，执行错误也保留原始收执', async t => {
  const { store, db, input } = await fixture(t)
  const run = await input()
  await store.open(run)
  const a = await store.claim(run.jobId)
  const actual = { attemptId: a.attemptId, role: 'research', requestedPolicyRevision: 4, outcome: 'completed', trace: 'private-trace' }
  for (const patch of [{ attemptId: randomUUID() }, { role: 'review' }, { requestedPolicyRevision: 9 }, {outcome:'failed'}]) {
    await assert.rejects(store.saveResearch(run.jobId, a.attemptId, candidate, { ...actual, ...patch }), {code:'SECTION_RECEIPT_MISMATCH'})
  }
  actual.outcome = 'failed'
  const failure = { code:'INVALID_OUTPUT', message:'内部诊断', uncertain:false }
  await store.failAttempt(run.jobId, a.attemptId, failure, actual)
  await store.failAttempt(run.jobId, a.attemptId, failure, actual)
  assert.deepEqual((await db.query('SELECT receipt,failure FROM pd_section_agent_attempts WHERE id=$1',[a.attemptId])).rows[0],
    { receipt:actual, failure })
  assert.doesNotMatch(JSON.stringify(await store.status(run.projectId)), /private-trace|内部诊断/)
})

pgTest('有不确定回执的失败在调用方省略标志时也不会在恢复后重复付费', async t => {
  const { store, input } = await fixture(t)
  const run = await input()
  await store.open(run)
  const a = await store.claim(run.jobId)
  await store.failAttempt(run.jobId, a.attemptId, { code:'DISCONNECTED', message:'已失去连接' },
    { attemptId:a.attemptId, role:'research', outcome:'uncertain' })
  const child = await input(run.tasks,{resumeFromJobId:run.jobId})
  await store.open(child)
  assert.equal(await store.claim(child.jobId), null)
  assert.equal((await store.status(run.projectId)).sections[0].attempts, 1)
})

pgTest('重复交接追溯实际审核作业，管理记录只显示真实路由和调用次数',async t=>{
 const {store,input}=await fixture(t),run=await input()
 await store.open(run)
 const research=await store.claim(run.jobId),reviewReceipt={outcome:'completed',actualRoute:{provider:'local',model:'test'},calls:[{provider:'first',model:'a',sensitive:'private-data'},{provider:'local',model:'test'},{provider:'local',model:'test'}]}
 await store.saveResearch(run.jobId,research.attemptId,candidate,reviewReceipt)
 const review=await store.claim(run.jobId)
 await store.saveReview(run.jobId,review.attemptId,pass,reviewReceipt)
 const copy=await input(run.tasks,{resumeFromJobId:run.jobId})
 await store.open(copy)
 assert.equal(await store.findApprovedRun(run.projectId,run.inputHash),run.jobId)
 const audits=await store.audits([run.jobId,copy.jobId])
 assert.deepEqual(audits.get(run.jobId).attempts.map(a=>[a.role,a.status,a.callCount]),[['research','saved',3],['review','saved',3]])
 assert.deepEqual(audits.get(run.jobId).attempts[0].requestRoutes,[{provider:'first',model:'a',count:1},{provider:'local',model:'test',count:2}])
 assert.equal(audits.get(copy.jobId).sourceJobId,run.jobId)
 assert.deepEqual(audits.get(copy.jobId).attempts,[])
 assert.doesNotMatch(JSON.stringify([...audits]),/private-data/)
})

pgTest('逐节详情区分获准技能与研究卡实际选用的技能',async t=>{
 const {store,input}=await fixture(t)
 const run=await input([{...task('a'),skillIds:['C01.01','C01.02']}]);await store.open(run)
 const planned=(await store.status(run.projectId)).sections[0]
 assert.deepEqual(planned.allowedSkillIds,['C01.01','C01.02'])
 assert.deepEqual(planned.skillIds,[])
 const c=await store.claim(run.jobId)
 await store.saveResearch(run.jobId,c.attemptId,{...candidate,finding:{...candidate.finding,skillIds:['C01.02']}},receipt)
 await store.saveReview(run.jobId,(await store.claim(run.jobId)).attemptId,pass,receipt)
 assert.deepEqual((await store.status(run.projectId)).sections[0].skillIds,['C01.02'])
})
