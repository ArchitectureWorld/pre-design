import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {activityNode, mountAgentActivity, renderedImageBounds, watchActivity} from '../src/agent-activity-ui.js'
import {renderWorkflowGraph} from '../src/workflow-graph.js'

const tick = () => new Promise((resolve) => setImmediate(resolve))
const section = (id = 'outline-08-1', version = 4) => ({kind: 'section', id, version, title: '场地关系'})
const targetImage = {
  kind: 'image',
  id: 'visual-page-3#media-figure-0',
  pageId: 'visual-page-3',
  mediaId: 'figure-0',
  version: 'visual-v3',
  title: '码头现状'
}
const row = (overrides = {}) => ({
  instanceId: 'designer-1',
  ordinal: 1,
  role: 'design',
  attemptId: 'attempt-1',
  taskId: 'task-1',
  jobId: 'job-1',
  target: section(),
  stage: 'research_running',
  status: 'running',
  startedAt: '2026-11-25T13:32:00Z',
  updatedAt: '2026-11-25T13:34:00Z',
  ...overrides
})

function workspace() {
  const dom = new JSDOM(
    '<main><div id="board"><div id="nodes"><div data-activity-point="point-4" data-site-brief-id="material-4" data-workflow-draft-id="draft-a" data-activity-section="outline-08-1" data-outline-version="4" data-node-id="section-position-2" style="left:200px;top:10px;width:70px"></div><div data-activity-section="outline-08-2" data-outline-version="4" data-node-id="section-position-1" style="left:200px;top:60px;width:70px"></div><div data-activity-page="visual-page-3" data-item-id="script-3" data-visual-id="visual-v3" data-workflow-draft-id="draft-a" data-node-id="presentation" style="left:400px;top:10px;width:70px"></div></div></div><aside id="preview"></aside></main>',
    {pretendToBeVisual: true}
  )
  const view = dom.window,
    doc = view.document,
    area = doc.querySelector('main'),
    board = doc.querySelector('#board'),
    nodes = doc.querySelector('#nodes'),
    preview = doc.querySelector('#preview')
  return {dom, view, doc, area, board, nodes, preview}
}
function mount(t, data) {
  const w = workspace(),
    calls = [],
    jobs = [],
    located = []
  let next = data
  const ui = mountAgentActivity({
    ...w,
    projectId: 'one',
    request: async (projectId, signal) => {
      calls.push({projectId, signal})
      return {projectId, ...next}
    },
    openJobRecord: (id) => jobs.push(id),
    locate: (target, node) => located.push([target, node.dataset.nodeId])
  })
  t.after(() => {
    ui.destroy()
    w.dom.window.close()
  })
  return {
    ...w,
    ui,
    located,
    calls,
    jobs,
    async emit(newData) {
      next = newData
      w.view.dispatchEvent(new w.view.Event('online'))
      await tick()
    }
  }
}

test('节点锚使用任务和版本，页与图片使用稿件或汇报版本，重新排序不改变目标', () => {
  const w = workspace(),
    nodes = Array.from(w.nodes.children)
  assert.equal(activityNode(section(), nodes).dataset.nodeId, 'section-position-2')
  assert.equal(activityNode(section('outline-08-1', 3), nodes), null)
  for (const version of ['draft-a', 'visual-v3'])
    assert.equal(activityNode({...targetImage, version}, nodes).dataset.nodeId, 'presentation')
  assert.equal(activityNode({...targetImage, version: 'visual-v1'}, nodes), null)
  assert.equal(activityNode({...targetImage, pageId: 'elsewhere'}, nodes), null)
  for (const id of ['point-4', 'material-4'])
    assert.equal(activityNode({kind: 'point', id, version: 'draft-a'}, nodes), nodes[0])
  assert.equal(activityNode({kind: 'point', id: 'point-4', version: 'draft-old'}, nodes), null)
  assert.equal(activityNode({kind: 'project', id: 'one'}, nodes), null)
  w.dom.window.close()
})

test('两个实例同节聚合、悬浮和键盘详情、历史旧版本定位及无身份记录', async (t) => {
  const a = row(),
    b = row({
      instanceId: 'reviewer-1',
      ordinal: 1,
      role: 'review',
      attemptId: 'attempt-2',
      status: 'waiting',
      stage: 'waiting_for_image',
      detail: '正在等待图像服务返回'
    })
  const old = row({
      attemptId: 'attempt-old',
      instanceId: null,
      status: 'completed',
      target: section('outline-08-1', 2)
    }),
    w = mount(t, {active: [a, b], recent: [old]})
  await tick()
  const group = w.board.querySelector('[data-agent-activity-anchor]')
  assert.equal(w.board.querySelectorAll('[data-agent-activity-anchor]').length, 1)
  assert.equal(group.querySelector('.agent-anchor-count').textContent, '2')
  assert.equal(group.querySelectorAll('[data-instance-id]').length, 2)
  assert.deepEqual(
    Array.from(group.querySelectorAll('[data-motion]'), (e) => e.dataset.motion),
    ['write', 'still']
  )
  group.dispatchEvent(new w.view.Event('pointerenter'))
  assert.equal(w.doc.querySelector('.agent-tip').hidden, false)
  assert.match(w.doc.querySelector('.agent-tip').textContent, /正在等待图像服务返回/)
  group.focus()
  assert.equal(group.getAttribute('aria-describedby'), 'agentActivityTooltip')
  group.click()
  assert.equal(w.doc.querySelectorAll('.agent-record[open]').length, 2)
  assert.equal(w.doc.querySelectorAll('[data-agent-locate]').length, 2)
  w.doc.querySelector('[data-activity-attempt="attempt-1"] [data-agent-locate]').click()
  assert.deepEqual(w.located, [[a.target, 'section-position-2']])
  assert.equal(w.doc.querySelector('[data-agent-activity-panel]').hidden, true)
  w.doc.querySelector('[data-agent-activity-toggle]').click()
  const oldRecord = w.doc.querySelector('[data-activity-attempt="attempt-old"]')
  assert.equal(oldRecord.querySelector('.agent-portrait'), null)
  assert.match(oldRecord.textContent, /历史记录/)
  assert.match(oldRecord.textContent, /没有此版本/)
  w.doc.dispatchEvent(new w.view.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
  assert.equal(w.doc.activeElement, w.doc.querySelector('[data-agent-activity-toggle]'))
})

test('重试切换目标保留现有实例按钮；断线停动，重连清理终态，空闲显示七种角色', async (t) => {
  const a = row(),
    w = mount(t, {active: [a], recent: []})
  await tick()
  const original = w.board.querySelector('button')
  await w.emit({
    active: [row({attemptId: 'new', target: section('outline-08-2')})],
    recent: [{...a, status: 'completed'}]
  })
  assert.equal(w.board.querySelector('button'), original)
  assert.equal(original.dataset.anchorKey, 'section-position-1')
  assert.equal(original.querySelector('[data-instance-id]').dataset.instanceId, a.instanceId)
  w.view.dispatchEvent(new w.view.Event('offline'))
  assert.equal(original.dataset.working, 'false')
  w.doc.querySelector('[data-agent-activity-toggle]').click()
  assert.match(w.doc.querySelector('[role=status]').textContent, /连接中断/)
  await w.emit({active: [], recent: [{...a, status: 'completed'}]})
  assert.equal(w.board.querySelector('button'), null)
  assert.equal(w.doc.querySelector('.agent-team').open, true)
  assert.equal(w.doc.querySelectorAll('.agent-team .agent-portrait').length, 7)
  assert.equal(w.doc.querySelectorAll('.agent-team [data-instance-id]').length, 0)
  assert.match(w.doc.querySelector('.agent-panel').textContent, /当前没有执行中的/)
  assert.equal(w.doc.querySelectorAll('[data-activity-attempt]').length, 1)
})

test('尚未分派的等待任务按任务单列，保留等待原因、定位和展开状态，无实例编号', async (t) => {
  const waiting = {
    role: 'research',
    status: 'waiting',
    jobId: 'j',
    taskId: 's',
    target: section(),
    updatedAt: new Date().toISOString(),
    detail: '等待依赖任务完成'
  }
  const w = mount(t, {active: [], waitingTasks: [waiting], recent: []})
  await tick()
  const toggle = w.doc.querySelector('[data-agent-activity-toggle]')
  toggle.click()
  assert.equal(toggle.querySelector('.agent-count').textContent, '0')
  const waitingRow = w.doc.querySelector('[data-waiting-task]')
  assert.equal(waitingRow.querySelector('.agent-portrait'), null)
  assert.match(waitingRow.textContent, /等待依赖任务完成/)
  assert.equal(waitingRow.hasAttribute('data-activity-attempt'), false)
  waitingRow.open = true
  await w.emit({active: [], waitingTasks: [{...waiting, detail: '等待专业 Agent 实例'}], recent: []})
  assert.equal(w.doc.querySelector('[data-waiting-task]').open, true)
  assert.equal(w.board.querySelector('button'), null)
})

test('图片预览只在同版本、同页与已渲染媒体上出现；覆盖层留在父文档', async (t) => {
  const w = mount(t, {active: [row({target: targetImage})], recent: []})
  await tick()
  const frame = w.doc.createElement('iframe')
  w.preview.append(frame)
  frame.contentDocument.body.innerHTML = '<figure><img data-visual-media="figure-0"></figure>'
  const bounds = {left: 10, top: 10, right: 400, bottom: 200, width: 390, height: 190}
  w.preview.getBoundingClientRect = frame.getBoundingClientRect = () => bounds
  const img = frame.contentDocument.querySelector('img')
  img.getBoundingClientRect = () => ({left: 20, top: 20, right: 140, bottom: 90, width: 120, height: 70})
  let scrolled = false
  img.scrollIntoView = () => {
    scrolled = true
  }
  w.ui.bindFrame(frame, {pageId: targetImage.pageId, visualId: 'visual-v2', draftId: 'draft-a'})
  assert.equal(w.preview.querySelector('button'), null)
  w.ui.bindFrame(frame, {pageId: targetImage.pageId, visualId: 'visual-v3', draftId: 'draft-a'}, 'figure-0')
  assert.equal(scrolled, true)
  assert.equal(w.preview.querySelector('button').hidden, false)
  assert.equal(frame.contentDocument.querySelector('.agent-portrait'), null)
  frame.contentDocument.querySelector('img').remove()
  w.ui.refresh()
  assert.equal(w.preview.querySelector('button'), null)
})

test('切换项目后丢弃迟到快照，权限丢失时清除原有动态', async (t) => {
  const w = workspace()
  t.after(() => w.dom.window.close())
  let finish
  const states = []
  const watch = watchActivity({
    projectId: 'old',
    view: w.view,
    request: () =>
      new Promise((r) => {
        finish = r
      }),
    update: (data, c) => states.push([data, c])
  })
  watch.destroy()
  finish({projectId: 'old', active: [row()], recent: []})
  await tick()
  assert.deepEqual(states, [[null, 'connecting']])
  let reject = false
  const second = watchActivity({
    projectId: 'two',
    view: w.view,
    request: async () => {
      if (reject) throw Object.assign(Error(), {status: 403})
      return {projectId: 'two', active: [row()], recent: []}
    },
    update: (data, c) => states.push([data, c])
  })
  t.after(() => second.destroy())
  await tick()
  assert.equal(states.at(-1)[1], 'ready')
  reject = true
  await second.refresh()
  assert.deepEqual(states.at(-1), [null, 'unavailable'])
})

test('真实关系图将业务目标注册在章节及成果节点', () => {
  const w = workspace(),
    edgeLayer = w.doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
  w.board.append(edgeLayer)
  const record = {id: 'item', itemId: 'item', workflowDraft: true, workflowDraftId: 'draft', body: '正文'},
    visual = {id: 'visual-page-item', itemId: 'item', visualId: 'v', draftId: 'draft', item: {title: '页面'}}
  renderWorkflowGraph({
    board: w.board,
    nodeLayer: w.nodes,
    edgeLayer,
    mergePresentation: true,
    chapters: [
      {
        id: 'c',
        name: '章',
        sections: [
          {
            id: 's',
            name: '节',
            number: '1',
            activityTaskId: 'outline-08-3',
            outlineVersion: 12,
            script: {id: 'outline-08-3'},
            scripts: [{id: 'item', name: '页', script: {id: 'item'}, record, visual}]
          }
        ]
      }
    ],
    records: {item: record}
  })
  assert.equal(w.nodes.querySelector('[data-node-id="s"]').dataset.activitySection, 'outline-08-3')
  assert.equal(w.nodes.querySelector('[data-node-id="s"]').dataset.outlineVersion, '12')
  assert.equal(w.nodes.querySelector('[data-node-id="visual-page-item"]').dataset.visualId, 'v')
  w.dom.window.close()
})

test('图片采用 contain 并底部对齐时，头像定位到可见像素边缘', () => {
  const w = workspace(),
    img = w.doc.createElement('img')
  w.doc.body.append(img)
  img.style.objectFit = 'contain'
  img.style.objectPosition = '50% 100%'
  Object.defineProperties(img, {naturalWidth: {value: 400}, naturalHeight: {value: 200}})
  img.getBoundingClientRect = () => ({left: 10, top: 20, right: 410, bottom: 520, width: 400, height: 500})
  assert.deepEqual(renderedImageBounds(img), {left: 10, top: 320, width: 400, height: 200})
  w.dom.window.close()
})

test('作业入口限定于有作业编号的执行；同步执行可单独展开编号', async (t) => {
  const w = mount(t, {active: [row()], recent: [row({attemptId: 'sync', jobId: null, status: 'completed'})]})
  await tick()
  w.ui.open()
  assert.equal(w.doc.querySelectorAll('[data-agent-job-record]').length, 1)
  assert.ok(w.doc.querySelector('[data-activity-attempt="sync"] .agent-record-numbers'))
  w.doc.querySelector('[data-agent-job-record]').click()
  assert.deepEqual(w.jobs, ['job-1'])
})
