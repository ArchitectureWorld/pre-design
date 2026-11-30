import {taskProgress} from './task-progress.mjs'
import {configureAgentPortrait} from './agent-portraits.js'

const roles = {
  project: '主项目',
  research: '研究',
  design: '前期设计',
  report: '汇报',
  image: '图像',
  layout: '版式',
  review: '独立审核'
}
const statuses = {
  running: '执行中',
  waiting: '等待中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断'
}
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
})
const time = (value) => (Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '未记录')
const identity = (row) =>
  row.instanceId
    ? `${roles[row.role] ?? '专业'} Agent${row.ordinal ? ` · ${row.ordinal} 号` : ''}`
    : `${roles[row.role] ?? '专业'} · ${row.status === 'waiting' ? '待领取' : '历史记录'}`
const stage = (row) =>
  (typeof row.detail === 'string' && row.detail) ||
  taskProgress(row.stage)?.label ||
  statuses[row.status] ||
  '状态待查询'
function workMotion(row) {
  if (row.status !== 'running') return 'still'
  if (['reviewing_section', 'checking_image', 'checking_presentation', 'finalizing'].includes(row.stage))
    return 'check'
  if (
    ['reading_material', 'reading_context', 'searching_policy', 'reading_policy', 'replaying_section'].includes(
      row.stage
    )
  )
    return 'read'
  if (row.stage === 'generating_visual_media' || row.role === 'image') return 'image'
  if (row.role === 'review') return 'check'
  if (row.role === 'layout') return 'compose'
  return 'write'
}
const title = (row) => row.target?.title || '项目任务'
const sameVersion = (a, b) => a != null && b != null && String(a) === String(b)
const live = (row) => ['running', 'waiting'].includes(row.status)

/** Match only a durable target and its version. Positional graph IDs are never business IDs. */
export function activityNode(target, nodes) {
  if (!target || target.version == null) return null
  if(target.kind==='section'&&target.draftId)return nodes.find(n=>n.dataset.activityBlock===target.id&&sameVersion(n.dataset.workflowDraftId,target.draftId)&&sameVersion(n.dataset.outlineVersion,target.version))??null
  if (target.kind === 'section')
    return (
      nodes.find(
        (node) =>
          node.dataset.activitySection === target.id && sameVersion(target.version, node.dataset.outlineVersion)
      ) ?? null
    )
  if (target.kind === 'point')
    return (
      nodes.find(
        ({dataset: d}) =>
          (d.activityPoint === target.id || d.siteBriefId === target.id) &&
          sameVersion(d.workflowDraftId, target.version)
      ) ?? null
    )
  if (!['page', 'image'].includes(target.kind)) return null
  const page = target.pageId ?? (target.kind === 'page' ? target.id : null)
  if (!page) return null
  return (
    nodes.find(
      ({dataset: d}) =>
        (d.activityPage === page || d.itemId === page) &&
        (sameVersion(d.visualId, target.version) || sameVersion(d.workflowDraftId, target.version))
    ) ?? null
  )
}

// An image element may include large letterbox margins. Place the badge on the pixels
// and respect the report renderer's horizontal alignment and bottom alignment.
export function renderedImageBounds(img) {
  const box = img.getBoundingClientRect(),
    css = img.ownerDocument.defaultView.getComputedStyle(img)
  const {naturalWidth: w, naturalHeight: h} = img
  if (!(w && h && ['contain', 'scale-down', 'none'].includes(css.objectFit))) return box
  const scale =
    css.objectFit === 'none'
      ? 1
      : Math.min(css.objectFit === 'scale-down' ? 1 : Infinity, box.width / w, box.height / h)
  const width = w * scale,
    height = h * scale
  const [x, y = '50%'] = (css.objectPosition || '50% 50%').split(/\s+/)
  function offset(pos, space) {
    if (pos === 'left' || pos === 'top') return 0
    if (pos === 'right' || pos === 'bottom') return space
    if (pos === 'center') return space / 2
    const value = parseFloat(pos)
    return Number.isFinite(value) ? (pos.endsWith('%') ? (value * space) / 100 : value) : space / 2
  }
  const originX = box.left + offset(x, box.width - width),
    originY = box.top + offset(y, box.height - height)
  const left = Math.max(box.left, originX),
    top = Math.max(box.top, originY)
  return {
    left,
    top,
    width: Math.min(box.right, originX + width) - left,
    height: Math.min(box.bottom, originY + height) - top
  }
}

/** One request at a time. A cancelled or late response cannot reintroduce an old project's work. */
export function watchActivity({projectId, request, update, view = window, document = view.document}) {
  let timer,
    timeout,
    inflight,
    closed = false,
    failures = 0,
    snapshot = null,
    connection = 'connecting'
  const publish = (state) => {
    connection = state
    update(snapshot, state)
  }
  function abort() {
    clearTimeout(timer)
    clearTimeout(timeout)
    const previous = inflight
    inflight = null
    previous?.abort()
  }
  async function read() {
    clearTimeout(timer)
    if (closed || document.visibilityState === 'hidden' || inflight) return
    if (view.navigator.onLine === false) {
      publish('offline')
      return
    }
    const controller = new AbortController()
    inflight = controller
    timeout = setTimeout(() => controller.abort(), 15000)
    try {
      const data = await request(projectId, controller.signal)
      if (closed || controller !== inflight) return
      if (
        controller.signal.aborted ||
        data?.projectId !== projectId ||
        !Array.isArray(data.active) ||
        !Array.isArray(data.recent)
      )
        throw Error('invalid snapshot')
      const seen = new Set()
      // Most recent attempt owns the active portrait if a rolling upgrade returns duplicate rows.
      const active = data.active
        .filter((row) => row?.instanceId && live(row))
        .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
        .filter((row) => !seen.has(row.instanceId) && seen.add(row.instanceId))
      snapshot = {
        active,
        waitingTasks: (data.waitingTasks ?? []).filter((row) => row?.status === 'waiting' && !row.instanceId),
        recent: data.recent.filter((row) => row && !live(row))
      }
      failures = 0
      publish('ready')
    } catch (error) {
      if (closed || controller !== inflight) return
      ++failures
      if ([401, 403, 404].includes(error.status)) {
        snapshot = null
        publish('unavailable')
      } else publish('offline')
    } finally {
      if (controller === inflight) {
        clearTimeout(timeout)
        inflight = null
        if (!closed)
          timer = setTimeout(
            read,
            failures
              ? Math.min(30000, 2000 * 2 ** Math.min(failures, 4))
              : snapshot?.active.length
                ? 3000
                : 6500
          )
      }
    }
  }
  function resume() {
    if (document.visibilityState === 'hidden') {
      abort()
      return
    }
    if (connection !== 'ready') publish('connecting')
    void read()
  }
  function offline() {
    abort()
    publish('offline')
  }
  view.addEventListener('offline', offline)
  view.addEventListener('online', resume)
  document.addEventListener('visibilitychange', resume)
  publish('connecting')
  void read()
  return {
    refresh: read,
    destroy() {
      closed = true
      abort()
      view.removeEventListener('offline', offline)
      view.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }
}

export function mountAgentActivity({
  area,
  board,
  nodes,
  projectId,
  request,
  locate,
  preview,
  boundary,
  openJobRecord,
  frameLive,
  getScale = () => 1,
  notify = () => {}
}) {
  const doc = area.ownerDocument,
    view = doc.defaultView
  const el = (tag, cls, content) => {
    const node = doc.createElement(tag)
    if (cls) node.className = cls
    if (content != null) node.textContent = content
    return node
  }
  const button = (cls, label) => {
    const b = el('button', cls, label)
    b.type = 'button'
    return b
  }
  const holder = el('div', 'agent-controls'),
    toggle = button('agent-toggle', 'Agent 动态'),
    count = el('span', 'agent-count')
  toggle.dataset.agentActivityToggle = ''
  toggle.append(count)
  toggle.setAttribute('aria-controls', 'agentActivityPanel')
  toggle.setAttribute('aria-expanded', 'false')
  const panel = el('section', 'agent-panel')
  panel.dataset.agentActivityPanel = ''
  panel.id = 'agentActivityPanel'
  panel.setAttribute('aria-label', 'Agent 动态')
  panel.hidden = true
  const head = el('header', 'agent-panel-head'),
    close = button('agent-close', '×')
  close.setAttribute('aria-label', '关闭 Agent 动态')
  head.append(el('h3', '', 'Agent 动态'), close)
  const notice = el('div', 'agent-connection')
  notice.setAttribute('role', 'status')
  const body = el('div', 'agent-panel-body'),
    team = el('details', 'agent-team')
  team.dataset.agentTeam = ''
  const teamGrid = el('div', 'agent-team-grid')
  team.append(el('summary', '', '项目团队'), teamGrid)
  for (const [role, label] of Object.entries(roles)) {
    const member = el('div', 'agent-team-member'),
      image = el('span', 'agent-portrait')
    configureAgentPortrait(image, role, 1)
    member.append(image, el('span', '', label))
    teamGrid.append(member)
  }
  let teamTouched = false
  team.querySelector('summary').addEventListener('click', () => {
    teamTouched = true
  })
  panel.append(head, notice, body)
  holder.append(toggle, panel)
  area.append(holder)
  const layer = el('div', 'agent-node-layer')
  layer.dataset.graphNoPan = ''
  board?.append(layer)
  const previewLayer = el('div', 'agent-preview-layer')
  previewLayer.dataset.agentActivityPreview = ''
  preview?.append(previewLayer)
  const tip = el('div', 'agent-tip')
  tip.id = 'agentActivityTooltip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  doc.body.append(tip)
  let snapshot = null,
    connection = 'connecting',
    panelSignature = '',
    activeTip = null,
    tipKey = '',
    frame = null,
    frameDoc = null,
    frameResize = null,
    frameInfo = null,
    scheduled = 0,
    dead = false
  const groups = new Map(),
    previewGroups = new Map()
  let nodesById = new Map()
  const graphNodes = () =>
    Array.from(
      nodes?.querySelectorAll('[data-activity-section],[data-activity-page],[data-workflow-draft-id]') ?? []
    )
  function portrait(row) {
    if (!row.instanceId) {
      const mark = el('span', 'agent-history-icon', row.status === 'waiting' ? '◌' : '◷')
      mark.setAttribute('aria-hidden', 'true')
      return mark
    }
    const avatar = el('span', 'agent-portrait')
    configureAgentPortrait(avatar, row.role, row.ordinal, row.instanceId)
    avatar.dataset.motion = workMotion(row)
    avatar.setAttribute('aria-hidden', 'true')
    return avatar
  }
  function reachable(row, available) {
    return !!activityNode(row.target, available)
  }
  function record(row, available) {
    const details = el('details', 'agent-record')
    if (row.attemptId) details.dataset.activityAttempt = row.attemptId
    if (!row.instanceId && row.status === 'waiting') details.dataset.waitingTask = row.taskId
    details.dataset.activityRecordKey = row.attemptId ?? JSON.stringify([row.jobId, row.taskId, row.status])
    const summary = el('summary'),
      text = el('span', 'agent-record-heading')
    text.append(el('strong', '', identity(row)), el('span', '', title(row)))
    summary.append(portrait(row), text, el('small', 'agent-status', statuses[row.status] ?? '待查询'))
    summary.dataset.status = row.status
    details.append(summary)
    const data = el('div', 'agent-record-detail')
    data.append(el('strong', '', stage(row)))
    function fields(entries) {
      const dl = el('dl')
      for (const [label, value] of entries) if (value) dl.append(el('dt', '', label), el('dd', '', value))
      return dl
    }
    data.append(
      fields([
        ['开始', row.startedAt && time(row.startedAt)],
        ['更新', time(row.updatedAt)]
      ])
    )
    if (row.target?.kind !== 'project') {
      if (reachable(row, available)) {
        const go = button(
          'agent-locate',
          row.target.kind === 'image'
            ? '查看配图'
            : row.target.kind === 'page'
              ? '查看页面'
              : row.target.kind === 'point'
                ? '定位到点位'
                : '定位到节'
        )
        go.dataset.agentLocate = ''
        go.onclick = () => {
          const node = activityNode(row.target, graphNodes())
          if (node) {
            setOpen(false, false)
            locate(row.target, node)
          }
        }
        data.append(go)
      } else data.append(el('p', 'agent-unavailable', '当前视图中没有此版本的目标'))
    }
    if (row.jobId && openJobRecord) {
      const jobButton = button('agent-job-link', '作业记录')
      jobButton.dataset.agentJobRecord = ''
      jobButton.onclick = () => {
        setOpen(false, false)
        openJobRecord(row.jobId)
      }
      data.append(jobButton)
    }
    const ids = fields([
      ['实例', row.instanceId],
      ['任务', row.taskId],
      ['尝试', row.attemptId],
      ['作业', row.jobId]
    ])
    if (ids.childElementCount) {
      const numbers = el('details', 'agent-record-numbers')
      numbers.append(el('summary', '', '执行编号'), ids)
      data.append(numbers)
    }
    details.append(data)
    return details
  }
  function renderPanel() {
    if (panel.hidden) return
    const available = graphNodes(),
      rows = [...(snapshot?.active ?? []), ...(snapshot?.waitingTasks ?? []), ...(snapshot?.recent ?? [])]
    const signature = JSON.stringify([snapshot, rows.map((r) => reachable(r, available)), !!snapshot])
    if (panelSignature === signature) return
    panelSignature = signature
    const expanded = new Set(
        Array.from(body.querySelectorAll('.agent-record[open]'), (d) => d.dataset.activityRecordKey)
      ),
      focus = doc.activeElement?.closest('[data-activity-record-key]')?.dataset.activityRecordKey,
      wasLocate = doc.activeElement?.hasAttribute('data-agent-locate'),
      scroll = body.scrollTop
    const expandedNumbers = new Set(
      Array.from(
        body.querySelectorAll('.agent-record-numbers[open]'),
        (d) => d.closest('.agent-record').dataset.activityRecordKey
      )
    )
    body.replaceChildren(team)
    if (!teamTouched) team.open = !!snapshot && !snapshot.active.length
    if (snapshot)
      for (const [label, items, empty] of [
        ['当前执行', snapshot.active, '当前没有执行中的 Agent。'],
        ['等待领取', snapshot.waitingTasks, ''],
        ['最近记录', snapshot.recent, '暂无执行记录。']
      ]) {
        if (!items.length && !empty) continue
        body.append(el('h4', '', `${label} · ${items.length}`))
        if (!items.length) body.append(el('p', 'agent-empty', empty))
        for (const row of items) {
          const detail = record(row, available)
          detail.open = expanded.has(detail.dataset.activityRecordKey)
          const numbers = detail.querySelector('.agent-record-numbers')
          if (numbers) numbers.open = expandedNumbers.has(detail.dataset.activityRecordKey)
          body.append(detail)
          if (focus && detail.dataset.activityRecordKey === focus)
            detail.querySelector(wasLocate ? '[data-agent-locate]' : 'summary')?.focus({preventScroll: true})
        }
      }
    body.scrollTop = scroll
  }
  function hideTip() {
    if (activeTip) activeTip.removeAttribute('aria-describedby')
    activeTip = null
    tip.hidden = true
    tipKey = ''
  }
  function showTip(b) {
    if (!b.isConnected || !b.rows?.length) return
    if (activeTip && activeTip !== b) hideTip()
    activeTip = b
    const key = JSON.stringify([b.rows, connection])
    if (tipKey !== key) {
      tipKey = key
      tip.replaceChildren()
      for (const row of b.rows) {
        const line = el('div', 'agent-tip-record')
        line.append(
          el('strong', '', identity(row)),
          el('span', '', title(row)),
          el('span', '', `${stage(row)} · ${statuses[row.status] ?? '待查询'}`),
          el('small', '', `开始 ${time(row.startedAt)} · 更新 ${time(row.updatedAt)}`)
        )
        tip.append(line)
      }
      if (connection !== 'ready') tip.append(el('small', '', '连接中断 · 显示上次记录'))
    }
    b.setAttribute('aria-describedby', tip.id)
    tip.hidden = false
    const rect = b.getBoundingClientRect()
    tip.style.left = `${Math.max(6, Math.min(view.innerWidth - tip.offsetWidth - 6, rect.left))}px`
    tip.style.top = `${Math.max(6, rect.bottom + tip.offsetHeight + 10 > view.innerHeight ? rect.top - tip.offsetHeight - 5 : rect.bottom + 5)}px`
  }
  function setOpen(open, focus = true) {
    hideTip()
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      renderPanel()
      if (focus) {
        body.scrollTop = 0
        close.focus({preventScroll: true})
      }
    } else if (focus) toggle.focus({preventScroll: true})
  }
  function openGroup(b) {
    setOpen(true, false)
    const attempts = new Set(b.rows.map((r) => r.attemptId))
    const selected = Array.from(body.querySelectorAll('.agent-record')).filter((d) =>
      attempts.has(d.dataset.activityAttempt)
    )
    for (const d of selected) d.open = true
    selected[0]?.querySelector('summary').focus({preventScroll: true})
    selected[0]?.scrollIntoView?.({block: 'nearest'})
  }
  function badge() {
    const b = button('agent-anchor')
    b.dataset.agentActivityAnchor = ''
    b.setAttribute('aria-controls', panel.id)
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') showTip(b)
    })
    b.addEventListener('pointerleave', hideTip)
    b.addEventListener('focus', () => showTip(b))
    b.addEventListener('blur', hideTip)
    b.addEventListener('click', (e) => {
      e.stopPropagation()
      openGroup(b)
    })
    b.addEventListener('dblclick', (e) => e.stopPropagation())
    return b
  }
  function reconcile(cache, host, targets) {
    const previous = new Map(cache),
      used = new Set()
    cache.clear()
    for (const [key, {rows, x, y, hidden}] of targets) {
      let b = previous.get(key)
      if (!b) {
        const ids = new Set(rows.map((r) => r.instanceId))
        b = Array.from(previous.entries()).find(
          ([oldKey, node]) =>
            !targets.has(oldKey) && !used.has(node) && node.rows.some((r) => ids.has(r.instanceId))
        )?.[1]
      }
      if (!b) {
        b = badge()
        host.append(b)
      }
      used.add(b)
      cache.set(key, b)
      b.dataset.anchorKey = key
      b.rows = rows
      b.hidden = !!hidden
      const signature = JSON.stringify(
        rows.map((r) => [r.instanceId, r.role, r.ordinal, r.status, r.stage, title(r)])
      )
      if (signature !== b.signature) {
        b.signature = signature
        b.replaceChildren(...rows.slice(0, 2).map(portrait))
        if (rows.length > 1) b.append(el('span', 'agent-anchor-count', String(rows.length)))
        else if (rows[0].ordinal) b.append(el('span', 'agent-ordinal', String(rows[0].ordinal)))
        b.setAttribute('aria-label', rows.map((r) => `${identity(r)}，${title(r)}，${stage(r)}`).join('；'))
      }
      b.dataset.working = String(connection === 'ready' && rows.some((r) => r.status === 'running'))
      b.style.left = `${x}px`
      b.style.top = `${y}px`
    }
    for (const b of previous.values())
      if (!used.has(b)) {
        if (activeTip === b) hideTip()
        b.remove()
      }
    if (activeTip && cache.has(activeTip.dataset.anchorKey) && activeTip.parentNode === host) {
      if (activeTip.hidden) hideTip()
      else showTip(activeTip)
    }
  }
  function moveBadges() {
    for (const [key, b] of groups) {
      const n = nodesById.get(key)
      if (n) {
        b.style.left = `${parseFloat(n.style.left) + parseFloat(n.style.width) - 7}px`
        b.style.top = n.style.top
      }
    }
    if (activeTip) hideTip()
  }
  function add(map, key, row, position) {
    if (!map.has(key)) map.set(key, {rows: [], ...position})
    map.get(key).rows.push(row)
  }
  let framedRun=null
  function graph() {
    const targets = new Map(),
      available = graphNodes()
    nodesById = new Map(available.map((node) => [node.dataset.nodeId, node]))
    for (const row of snapshot?.active ?? []) {
      const node = activityNode(row.target, available)
      if (node)
        add(targets, node.dataset.nodeId, row, {
          x: parseFloat(node.style.left) + parseFloat(node.style.width) - 7,
          y: parseFloat(node.style.top)
        })
    }
    const run=snapshot?.active.find(r=>r.target?.draftId)?.jobId
    if(frameLive&&connection==='ready'&&run&&run!==framedRun&&targets.size){
      const activities=[...snapshot.active,...snapshot.waitingTasks].filter(r=>r.jobId===run)
      const visible=[...new Set(activities.map(r=>activityNode(r.target,available)).filter(Boolean))]
      if(visible.length&&frameLive(visible,panel.hidden?0:panel.getBoundingClientRect().width))framedRun=run
    }
    reconcile(groups, layer, targets)
    renderPanel()
  }
  function drawPreview() {
    const targets = new Map()
    if (frame?.isConnected && frameDoc && !preview.classList.contains('hidden')) {
      const bounds = frame.getBoundingClientRect(),
        origin = preview.getBoundingClientRect(),
        holder = frame.closest('#previewSheetHolder')?.getBoundingClientRect() ?? bounds
      const clip = {
        left: Math.max(bounds.left, holder.left, origin.left),
        top: Math.max(bounds.top, holder.top, origin.top),
        right: Math.min(bounds.right, holder.right, origin.right),
        bottom: Math.min(bounds.bottom, holder.bottom, origin.bottom)
      }
      const images = new Map(
        Array.from(frameDoc.querySelectorAll('img[data-visual-media]'), (img) => [img.dataset.visualMedia, img])
      )
      for (const row of snapshot?.active ?? []) {
        const t = row.target
        if (
          !['page', 'image'].includes(t?.kind) ||
          ![frameInfo.visualId, frameInfo.draftId].some((v) => sameVersion(v, t.version)) ||
          ![frameInfo.pageId, frameInfo.itemId].includes(t.pageId ?? t.id)
        )
          continue
        const media = t.kind === 'image' ? (t.mediaId ?? t.id) : null,
          img = images.get(media)
        if (media && !img) continue
        const ir = img && renderedImageBounds(img),
          left = ir ? bounds.left + frame.clientLeft + ir.left : clip.left,
          top = ir ? bounds.top + frame.clientTop + ir.top : clip.top,
          right = ir ? left + ir.width : clip.right,
          bottom = ir ? top + ir.height : clip.bottom
        const hidden = right <= clip.left || bottom <= clip.top || left >= clip.right || top >= clip.bottom
        add(targets, media ?? 'page', row, {
          x: Math.min(right, clip.right) - origin.left - 32,
          y: Math.max(top, clip.top) - origin.top + 3,
          hidden
        })
      }
    }
    reconcile(previewGroups, previewLayer, targets)
  }
  function schedule() {
    if (dead || scheduled) return
    scheduled = view.requestAnimationFrame(() => {
      scheduled = 0
      drawPreview()
    })
  }
  function clearFrame() {
    if (frameDoc) {
      frameDoc.removeEventListener('scroll', schedule, true)
      frameDoc.removeEventListener('pointerdown', outside, true)
    }
    frameResize?.disconnect()
    frame = frameDoc = frameResize = frameInfo = null
    drawPreview()
  }
  function bindFrame(next, info, mediaId) {
    clearFrame()
    frame = next
    frameDoc = next.contentDocument
    frameInfo = info
    if (!frameDoc) return
    frameDoc.addEventListener('scroll', schedule, true)
    frameDoc.addEventListener('pointerdown', outside, true)
    if (view.ResizeObserver) {
      frameResize = new view.ResizeObserver(schedule)
      frameResize.observe(next)
      if (frameDoc.documentElement) frameResize.observe(frameDoc.documentElement)
    }
    const img =
      mediaId &&
      Array.from(frameDoc.querySelectorAll('img[data-visual-media]')).find(
        (i) => i.dataset.visualMedia === mediaId
      )
    if (img) img.scrollIntoView?.({block: 'nearest', inline: 'nearest'})
    else if (mediaId) notify('已打开对应页面，此版本尚无这张配图。')
    drawPreview()
  }
  function refresh() {
    graph()
    drawPreview()
  }
  function update(data, state) {
    snapshot = data
    connection = state
    count.textContent = snapshot ? String(snapshot.active.length) : '…'
    toggle.setAttribute(
      'aria-label',
      `Agent 动态${snapshot ? `，${snapshot.active.length} 个当前执行实例` : ''}`
    )
    toggle.dataset.connection = state
    const labels = {
      ready: '',
      connecting: '正在查询 Agent 动态…',
      offline: snapshot ? '连接中断，显示上次获取的记录。' : '连接中断，暂时无法获取记录。',
      unavailable: '当前无法访问项目动态。'
    }
    notice.textContent = labels[state]
    notice.hidden = !labels[state]
    refresh()
  }
  toggle.onclick = () => setOpen(panel.hidden)
  close.onclick = () => setOpen(false)
  function outside(e) {
    if (!panel.hidden && !holder.contains(e.target) && !e.target.closest?.('[data-agent-activity-anchor]'))
      setOpen(false, false)
  }
  function key(e) {
    if (e.key !== 'Escape' || (panel.hidden && tip.hidden)) return
    e.stopImmediatePropagation()
    e.preventDefault()
    if (!panel.hidden) setOpen(false)
    else hideTip()
  }
  doc.addEventListener('pointerdown', outside, true)
  doc.addEventListener('keydown', key, true)
  doc.addEventListener('scroll', schedule, true)
  view.addEventListener('resize', schedule)
  let lastScale
  function updateScale() {
    const scale = Number(getScale()) || 1
    if (lastScale !== scale) {
      lastScale = scale
      layer.style.setProperty('--agent-badge-scale', String(Math.max(1, 1 / Math.max(0.4, scale))))
    }
    if (activeTip?.parentElement === layer) hideTip()
  }
  const resizePanel = () => {
    if (boundary)
      holder.style.setProperty('--agent-panel-max-height', Math.max(0, boundary.clientHeight - 8) + 'px')
  }
  const boundaryResize = boundary && view.ResizeObserver ? new view.ResizeObserver(resizePanel) : null
  boundaryResize?.observe(boundary)
  resizePanel()
  const camera = new view.MutationObserver(updateScale)
  if (board) camera.observe(board, {attributeFilter: ['style']})
  updateScale()
  const visibility = new view.MutationObserver(() => {
    if (preview.classList.contains('hidden') || (frame && !frame.isConnected)) clearFrame()
  })
  if (preview) visibility.observe(preview, {attributeFilter: ['class']})
  board?.addEventListener('workflowgeometrychange', moveBadges)
  const watch = watchActivity({projectId, request, update, view, document: doc})
  return {
    refresh,
    bindFrame,
    clearFrame,
    open: () => setOpen(true),
    destroy() {
      dead = true
      watch.destroy()
      boundaryResize?.disconnect()
      visibility.disconnect()
      camera.disconnect()
      clearFrame()
      board?.removeEventListener('workflowgeometrychange', moveBadges)
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('keydown', key, true)
      doc.removeEventListener('scroll', schedule, true)
      view.removeEventListener('resize', schedule)
      if (scheduled) view.cancelAnimationFrame(scheduled)
      holder.remove()
      tip.remove()
      layer.remove()
      previewLayer.remove()
    }
  }
}
