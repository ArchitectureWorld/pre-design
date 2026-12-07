import {agentJobView} from './outline-agent.js'
import {presentationRequest} from './presentation-request.mjs'
import {workflowResearchScope} from './workflow-research-delivery.mjs'
import {compactWorkflowNotes,renderWorkflowItem,workflowBlockItems,workflowDataGaps,workflowBodyMarkdown,presentationLayouts} from './workflow-content.mjs'

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const active=job=>['queued','running','cancelling'].includes(job.status)
const duration=seconds=>seconds<60?`${seconds} 秒`:`${Math.floor(seconds/60)} 分 ${seconds%60} 秒`
export const workflowIsStale=project=>!!project?.workflow?.current&&(project.workflow.current.stale||project.workflow.current.outlineVersion!==project.outline?.version||project.outline?.status!=='confirmed')

export function currentSectionAgentRun(project){
 const run=project?.workflow?.agentRun,outline=project?.outline
 return outline?.status==='confirmed'&&run?.outlineVersion===outline.version?run:null
}
function sectionRecovery(project,kind){
 const run=currentSectionAgentRun(project),source=project?.workflow?.sectionRecovery
 return run&&['partial','blocked'].includes(run.status)&&source?.kind===kind&&
   source.sourceJobId===run.jobId&&source.outlineVersion===run.outlineVersion?source:null
}
export function sectionResearchRequest(project){
 const source=sectionRecovery(project,'section-research')
 return {outlineVersion:project.outline.version,...(source?{recoverSectionRunJobId:source.sourceJobId}:{})}
}
export function currentLayoutCheckpoint(project){
 const checkpoint=project?.workflow?.layoutCheckpoint
 return checkpoint?.sourceJobId&&project.outline?.status==='confirmed'&&checkpoint.outlineVersion===project.outline.version?checkpoint:null
}

export function workflowBusy(project){
 return !!project?.jobs?.some(active)||currentSectionAgentRun(project)?.status==='running'
}

export const currentWorkflowVisual=project=>{
 const draft=project?.workflow?.current,deck=project?.workflow?.visuals?.current
 return draft&&deck?.draftId===draft.id&&!deck.stale&&!workflowIsStale(project)&&deck.pages?.length?deck:null
}

export function workflowRecord(project,block,item){
 const draft=project.workflow.current,stale=workflowIsStale(project),id=item?.id??block.id
 const finding=draft.research?.findings?.find(f=>f.taskId===(block.sourceTaskId??block.id))
 const deferredResearch=draft.research?.researchContinuationVersion===1?draft.research.deferredTasks?.find(task=>task.taskId===(block.sourceTaskId??block.id)):undefined
 const evidence=[...new Set([...(item?.evidenceIndexes??block.sectionEvidenceIndexes??block.evidenceIndexes??[]),...(finding?.conclusions??[]).flatMap(c=>c.evidenceIndexes)])].flatMap(index=>draft.evidence?.[index]?[{...draft.evidence[index],index}]:[])
 const subdivided=!!item&&workflowBlockItems(block).length>1,title=subdivided||item?.presentation?item.title:block.title
 const approved=draft.approval?.draftId===draft.id||(item?(draft.reviewedItemIds??[]).includes(item.id):(draft.reviewedBlockIds??[]).includes(block.id))
 return {id:draft.outlineVersion===project.outline?.version?id:`workflow-${draft.id}:${id}`,objectId:id,blockId:block.id,itemId:item?.id,item,subdivided,
  outlineTask:true,workflowDraft:true,workflowDraftId:draft.id,workflowVersion:draft.version,outlineVersion:draft.outlineVersion,legacy:draft.formatVersion!==2,
  chapterId:block.chapterId,taskIndex:block.taskIndex,title,sectionBody:!item&&(!!block.sectionText||block.publication==='notes-only'),pageScripts:!item&&block.sectionText?block.items.map(v=>({id:v.id,title:v.title})):[],body:item?workflowBodyMarkdown([item]):block.sectionText??block.body,thesis:title,internalNotes:block.internalNotes??[],
  dataGaps:workflowDataGaps(block,draft.research?.findings),deferredResearch,illustrative:!!block.illustrative,researchFinding:finding,independentlyReviewed:!!finding&&draft.research?.reviewStatus==='approved',researchWritingOnly:!!draft.research?.writingOnlyRevision,workflowEvidence:evidence,limitations:[...new Set([...(draft.limitations??[]),...(block.limitations??[])])],
  approved,textGenerated:true,generated:false,stale,revision:project.revision}
}

export function workflowStatusLabel(record){
 if(record.stale)return '旧版初稿'
 if(record.legacy)return '旧版脚本'
 if(record.deferredResearch)return '本轮暂缓'
 if(record.dataGaps?.length)return '缺数据'
 if(record.illustrative)return '情景假设'
 const label=record.sectionBody?'本节':record.item?.presentation?'页脚本':'条目'
 return label+(record.approved?'已审阅':'待审阅')
}

function editableDraft(project,record,referenceDraftId){
 if(project?.outline?.status!=='confirmed')throw new Error('请先确认本轮章节流程。')
 const draft=project.workflow?.current
 if(!record?.workflowDraft||!draft||record.workflowDraftId!==draft.id||referenceDraftId&&referenceDraftId!==draft.id)throw new Error('引用来自旧版初稿，请重新引用当前内容。')
 if(workflowIsStale(project)||record.stale)throw new Error('这是旧版初稿，请按本轮流程重新生成。')
 if(draft.formatVersion!==2)throw new Error('旧版脚本仅供查看，请先整理条目脚本。')
 const block=draft.blocks.find(block=>block.id===record.blockId)
 if(!block||!(record.sectionBody&&(block.sectionText||block.publication==='notes-only'))&&!workflowBlockItems(block).some(item=>!item.legacy&&item.id===record.itemId))throw new Error('条目不在当前初稿中，请重新打开。')
 return draft
}

export function workflowDraftMutation(project,record,text,referenceDraftId){
 if(project?.outline?.status!=='confirmed')throw new Error('请先确认本轮章节流程。')
 if(!record){
  const source=sectionRecovery(project,'presentation')
  return {...presentationRequest(project.outline),...(source?{recoverSectionRunJobId:source.sourceJobId,...(source.text?{text:source.text}:{})}:{})}
 }
 const draft=editableDraft(project,record,referenceDraftId),feedback=String(text??'').trim()
 if(!feedback)throw new Error('请填写本条修改意见。')
 const allowAssumptions=record.dataGaps?.length&&/^(?:允许瞎编|允许用情景假设继续)[。！!]?$/.test(feedback)
 return {outlineVersion:project.outline.version,baseDraftId:draft.id,blockId:record.blockId,itemId:record.itemId,text:feedback,...(allowAssumptions?{allowAssumptions:true}:{})}
}

export function workflowReviewMutation(project,record){
 const draft=editableDraft(project,record)
 return {draftId:draft.id,blockId:record.blockId,itemId:record.itemId}
}

export function workflowPreviewMarkup(record,section){
 const sources=record.workflowEvidence??[],notes=compactWorkflowNotes(record),readOnly=record.stale||record.legacy
 const sourceLink=source=>['official_policy','official_public'].includes(source.kind)?`<p><a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">官方原文 ↗</a></p><p>${escape(source.status)} · 检索于 ${escape(source.retrievedAt?.slice(0,10))}</p>`:''
 const item=record.item,script=!!item?.presentation,paneName=script?'页脚本':'汇报正文'
 const gaps=record.deferredResearch?.gaps??record.dataGaps
 const alarm=gaps?.length?`<div class="workflow-data-alert" role="status" data-workflow-data-alert><strong>${record.deferredResearch?'本轮暂缓 · 已保留原因':'缺数据 · 暂缓产出'}</strong><ul>${gaps.map(gap=>`<li>${escape(gap)}</li>`).join('')}</ul>${!readOnly&&!record.deferredResearch?'<button type="button" data-workflow-use-assumptions>采用情景假设</button>':''}</div>`:''
 const presentation=script?`<div class="script-aside-card"><span>呈现方式 · ${presentationLayouts[item.presentation.layout]}</span><p>${escape(item.presentation.note)}</p></div>`:''
 const body=item?.pageRole==='transition'?'':script?`<h4>本页结论</h4><p>${escape(item.paragraphs[0])}</p><h4>上屏内容</h4>${renderWorkflowItem({...item,paragraphs:[]},null,{visualOutput:true})}`:
  item?renderWorkflowItem(item,null,{visualOutput:true}):String(record.body??'').split(/\n+/).filter(Boolean).map((paragraph,index)=>`<p class="selectable" data-block="paragraph-${index+1}">${escape(paragraph)}</p>`).join('')
 return `<div class="script-doc-top"><div class="micro">PRE—DESIGN · 阶段初稿</div><div class="script-doc-state">${workflowStatusLabel(record)}</div></div>
 <div class="workflow-pane-tabs" aria-label="预览栏目"><button type="button" data-workflow-tab="body" aria-pressed="true">${paneName}</button><button type="button" data-workflow-tab="notes" aria-pressed="false">内部备注</button></div>
 <div class="script-doc-scroll workflow-panes" data-active-pane="body"><div class="script-doc-main" data-workflow-pane="body" tabindex="0" aria-label="${paneName}"><div class="script-meta">${section.number?escape(section.number)+' · ':''}${script?`页脚本${section.pageNumber?' · 第 '+section.pageNumber+' 页':''}`:record.subdivided?`条 · ${escape(section.sectionName??'')}`:'节'} · 初稿 V${record.workflowVersion} · 章节流程 V${record.outlineVersion}</div><h2>${escape(record.title??section.name)}</h2>
 ${readOnly?`<div class="workflow-stale" role="status">${record.stale?'目录或资料已变化，本稿仅供查看与下载。':'此稿保留原文，可整理为条目脚本。'}<button type="button" data-workflow-generate>${record.stale?'重新生成本轮初稿':'整理条目脚本'}</button></div>`:''}
 ${alarm}
 <div class="script-divider"><span>${paneName}</span></div><div class="script-paragraphs" data-workflow-body>${body}</div>${record.pageScripts?.length?`<nav class="workflow-page-links" aria-label="本节页脚本"><span>页脚本</span>${record.pageScripts.map(v=>`<button type="button" class="link-like" data-open-page-script="${escape(v.id)}">${escape(v.title)} ↗</button>`).join('')}</nav>`:''}</div>
 <aside class="script-doc-aside" data-workflow-pane="notes" tabindex="0" aria-label="内部备注"><div class="script-aside-card workflow-internal-notes" data-workflow-internal-notes data-workflow-notes><span>内部备注</span>${notes.length?notes.map(note=>`<div class="workflow-note"><strong>${escape(note.title)}</strong><p>${escape(note.summary)}</p>${note.details.length?`<details><summary>查看原始说明</summary><ul>${note.details.map(value=>`<li>${escape(value)}</li>`).join('')}</ul></details>`:''}</div>`).join(''):'<p>暂无额外备注。</p>'}</div>
 ${presentation}
 ${record.researchFinding?`<div class="script-aside-card" data-workflow-research><span>研究结论 · ${record.independentlyReviewed?'独立审核通过':'尚未独立业务验收'}</span><p>${record.researchWritingOnly?'本次只修订文字，研究未重跑。':''}</p><p>${escape(({supported:'有依据的阶段判断',conditional:'条件性方案',insufficient:'资料不足'})[record.researchFinding.status])}</p><p>${escape(record.researchFinding.answer)}</p><small>${record.researchFinding.skillIds.map(escape).join(' · ')}</small>${record.researchFinding.conclusions.map(c=>`<p><strong>${escape(({fact:'来源事实',inference:'专业推断',proposal:'拟议建议'})[c.kind])}</strong>：${escape(c.text)} ${c.evidenceIndexes.map(i=>'['+(i+1)+']').join(' ')}</p>${c.assumptions.length?`<p>假设：${c.assumptions.map(escape).join('；')}</p>`:''}`).join('')}${record.researchFinding.gaps.length?`<p>缺口：${record.researchFinding.gaps.map(escape).join('；')}</p>`:''}</div>`:''}
 <div class="script-aside-card"><span>资料依据</span>${sources.length?sources.map(source=>`<details class="workflow-evidence"><summary>[${source.index+1}] ${escape(source.filename||'项目资料')}${source.locator?' · '+escape(source.locator):''}</summary><p>${escape(source.summary)}</p>${source.quote?`<blockquote>${escape(source.quote)}</blockquote>`:''}${sourceLink(source)}</details>`).join(''):'<p>暂无引用。</p>'}</div>
 <div class="script-aside-card"><span>初稿下载</span><button type="button" class="link-like" data-workflow-downloads>HTML / Markdown</button></div></aside></div>`
}

const runLabels={running:'进行中',completed:'已完成',partial:'部分通过',blocked:'待补充',cancelled:'已中止',interrupted:'已中断'}
const sectionLabels={pending:'待研究',researching:'研究中',awaiting_review:'待独立审核',reviewing:'独立审核中',approved:'独立审核通过',blocked:'待处理',cancelled:'已中止',interrupted:'已中断'}
const findingLabels={supported:'有依据的阶段判断',conditional:'条件性方案',insufficient:'资料不足'}
const conclusionLabels={fact:'来源事实',inference:'专业推断',proposal:'拟议建议'}

function calculationFormula(step,labels){
 const operands=step.operands.map(id=>labels.get(id)??id)
 const symbol={sum:' + ',difference:' − ',product:' × ',ratio:' ÷ '}[step.operation]
 if(symbol)return operands.join(symbol)
 if(step.operation==='min'||step.operation==='max')return (step.operation==='min'?'最小值':'最大值')+'（'+operands.join('、')+'）'
 if(step.operation==='weighted_mean'){
  const weights=step.weights.map(id=>labels.get(id)??id)
  return '（'+operands.map((term,i)=>term+' × '+weights[i]).join(' + ')+'）÷（'+weights.join(' + ')+'）'
 }
 return ''
}

function calculationMarkup(calculation){
 const labels=new Map([...calculation.inputs,...calculation.steps].map(v=>[v.id,v.label]))
 const basis=v=>v==='scenario'?'情景取值':'资料取值'
 const inputs=calculation.inputs.map(p=>{
  const numeric=p.value+' '+p.unit,amount=String(p.value)===p.literal?numeric:p.literal+'（计算值 '+numeric+'）'
  return '<li>'+escape(p.label)+'　'+escape(amount)+' · '+basis(p.basis)+'</li>'
 }).join('')
 const steps=calculation.steps.map(step=>'<li><strong>'+escape(step.label)+'</strong><p>'+
  escape(calculationFormula(step,labels)+' = '+step.value+' '+step.unit)+' · '+(step.basis==='scenario'?'情景结果':'复算结果')+'</p></li>').join('')
 return '<details class="workflow-evidence"><summary>复算过程 · '+escape(calculation.title)+'</summary><strong>参数</strong><ul>'+
  inputs+'</ul><strong>计算步骤</strong><ol>'+steps+'</ol></details>'
}

function sectionResultMarkup(section){
 const finding=section.status==='approved'?section.finding:null
 const answer=finding?.answer?`<p><strong>${escape(findingLabels[finding.status]??'研究结论')}</strong> ${escape(finding.answer)}</p>`:''
 const conclusions=(finding?.conclusions??[]).map(entry=>`<li><strong>${escape(conclusionLabels[entry.kind]??'结论')}</strong> ${escape(entry.text)}</li>`).join('')
 const gaps=[...new Set([...(section.issues??[]),...(finding?.gaps??[])])].map(issue=>`<li>${escape(issue)}</li>`).join('')
 const skills=section.skillIds?.length?`<small>本节使用 · ${section.skillIds.map(escape).join('、')}</small>`:''
 const calculations=section.status==='approved'?(section.calculations??[]).map(calculationMarkup).join(''):''
 const modelLabel={pass:'通过',limited_pass:'限定范围通过',blocked:'未通过',revise:'退回修改'}[section.modelDecision]
 const gate=section.platformGate,gateLabel=gate?.reason==='legacy_review_origin_unverified'?'原审核意见待核对':'研究卡标为资料不足，平台暂缓交接'
 const assessment=(modelLabel?'<p><strong>审核意见</strong> '+modelLabel+'</p>':'')+
  (gate?'<p><strong>平台门禁</strong> '+gateLabel+'</p><strong>研究卡原缺口</strong><ul>'+gate.gaps.map(g=>'<li>'+escape(g)+'</li>').join('')+'</ul>':'')
 const issueLabel={execution:'执行记录',dependency:'等待的前置任务',review:'审核事项',platform_gate:'交接状态',unverified_review:'审核记录'}[section.blockKind]??'待补事项'
 const content=assessment+answer+(conclusions?`<ul>${conclusions}</ul>`:'')+(gaps?`<strong>${issueLabel}</strong><ul>${gaps}</ul>`:'')+skills+calculations
 const chapter=section.chapterId?`<small>第${escape(section.chapterId)}章</small> `:''
 const blocked=section.status==='blocked'?{platform_gate:'平台暂缓交接',review:'独立审核未通过',unverified_review:'原审核意见待核对',dependency:'等待上游',execution:'执行校验未通过',professional_defer:'研究员暂缓采用'}[section.blockKind]:null
 const heading=`<span class="workflow-section-heading">${chapter}<span>${escape(section.title)}</span><b>${escape(blocked??sectionLabels[section.status]??'状态待更新')}</b></span>`
 return content?`<details><summary>${heading}</summary><div class="workflow-section-result">${content}</div></details>`:`<div>${heading}</div>`
}

function mountSectionProgress(progress){
 const list=progress.querySelector('ol'),label=progress.querySelector('strong'),counts=progress.querySelector('[role=status]')
 let context='',rows=new Map()
 return (project,run)=>{
  const key=run?JSON.stringify([project.id,run.outlineVersion,run.jobId]):''
  if(key!==context){
   context=key;rows.clear();list.replaceChildren();list.scrollTop=0;progress.open=!!run
  }
  progress.hidden=!run
  if(!run){label.textContent='逐节研究与审核';counts.textContent='';return}
  const {approved,total,active,blocked}=run.counts
  const summary=[`已通过 ${approved}/${total}`,active?`进行中 ${active}`:'',blocked?`暂停 ${blocked}`:''].filter(Boolean).join(' · ')
  label.textContent=`逐节研究与审核 · ${runLabels[run.status]??'状态待更新'}`
  if(counts.textContent!==summary)counts.textContent=summary
  const next=new Map()
  for(const [index,section] of run.sections.entries()){
   const id=section.taskId,previous=rows.get(id),row=previous?.row??document.createElement('li')
   const markup=sectionResultMarkup(section)
   if(previous?.markup!==markup){
    const open=row.querySelector('details')?.open,focused=row.querySelector('summary')===document.activeElement
    row.dataset.sectionTask=id;row.dataset.status=section.status;row.innerHTML=markup
    const detail=row.querySelector('details')
    if(detail&&open)detail.open=true
    if(focused)row.querySelector('summary')?.focus({preventScroll:true})
   }
   if(list.children[index]!==row)list.insertBefore(row,list.children[index]??null)
   next.set(id,{row,markup})
  }
  for(const [id,entry] of rows)if(!next.has(id))entry.row.remove()
  rows=next
 }
}

export function mountWorkflowStatus(before,{onOpen,onGenerate,onGenerateFresh,onSectionResearch,onDownloads,onReport,onCancel,onOpenVisual,onLayout,onNotice=()=>{}}){
 const panel=document.createElement('section');panel.className='workflow-status';panel.dataset.workflowStatus='';panel.setAttribute('aria-label','图文汇报与运行状态')
 panel.innerHTML=`<div class="workflow-status-top"><strong data-workflow-state></strong><span data-workflow-time></span></div>
  <p data-workflow-activity role="status"></p><small data-workflow-summary></small>
  <details class="workflow-section-progress" data-workflow-section-progress hidden>
   <summary><strong>逐节研究与审核</strong><span role="status"></span></summary><ol aria-label="逐节研究与独立审核结果"></ol>
  </details>
  <div class="workflow-actions"><button type="button" data-workflow-open>章节与备注</button><button type="button" data-workflow-section-start hidden>逐节研究</button><button type="button" data-workflow-generate>生成整套图文</button><button type="button" data-workflow-start-over hidden>重新生成整套图文</button><button type="button" data-workflow-downloads>下载成果</button><button type="button" data-workflow-open-visual hidden>预览汇报页</button><button type="button" data-workflow-layout hidden>调整页面版式</button><button type="button" data-workflow-cancel hidden>中止</button></div>`
 const report=document.createElement('button')
 report.type='button';report.dataset.workflowReport='';report.textContent='下载对外汇报 PDF';report.hidden=true
 panel.querySelector('[data-workflow-downloads]').before(report)
 before.before(panel)
 let current={},run=null,cancelling=false,downloading=false
 const find=selector=>panel.querySelector(selector)
 const updateSections=mountSectionProgress(find('[data-workflow-section-progress]')),research=find('[data-workflow-section-start]')
 function jobView(){
  const project=current.project,latestResearchId=project?.workflow?.agentRun?.jobId
  return agentJobView((project?.jobs??[]).filter(job=>job.kind==='workflow'&&(run||job.id!==latestResearchId)))
 }
 function render(){
  const project=current.project,draft=project?.workflow?.current,deck=currentWorkflowVisual(project),view=jobView(),scope=workflowResearchScope(draft?.research),partial=scope?.completion==='partial'
  panel.hidden=!project?.outline?.draft&&!draft&&!view&&!run
  panel.dataset.status=view?.status??'idle'
  const trackingResearch=run?.status==='running'&&(!view||view.id===run.jobId)
  const lastReportState=view&&view.id!==run?.jobId?view.label:'尚未生成'
  const draftState=draft?(workflowIsStale(project)?'旧版待更新':'暂无图文页'):lastReportState
  const reportState=view?.active?view.label:deck?`${partial?'阶段成果 · ':''}V${deck.version}`:draftState
  find('[data-workflow-state]').textContent=trackingResearch?`逐节研究 · ${view?.active?view.label:'运行中'}`:`图文汇报 · ${reportState}`
  find('[data-workflow-time]').textContent=view?.elapsedSeconds!=null?`${view.status==='queued'?'已等待':view.active?'已运行':'用时'} ${duration(view.elapsedSeconds)}`:''
  find('[data-workflow-activity]').textContent=view?.error||(view?.active?view.activity||'任务已提交，等待 Agent 开始。':'')
  find('[data-workflow-activity]').hidden=!find('[data-workflow-activity]').textContent
  const structured=draft?.formatVersion===2,busy=!!current.loading||workflowBusy(project),stale=workflowIsStale(project)
  const reviewSummary=draft?.presentationBlocked?'缺数据':deck?partial?'可审阅阶段成果':'可审阅整套成果':'可生成图文'
  const scopeSummary=partial?`已审 ${scope.approvedTaskCount} 项 · 暂缓 ${scope.deferredTaskCount} 项`:`${draft?.blocks.length} 节`
  const summary=structured?`${scopeSummary} · ${stale?'资料需更新':reviewSummary}${deck?` · ${deck.pageCount??deck.pages.length} 页成果`:''}`:draft?`${draft.blocks.length} 节 · 已审阅 ${draft.reviewedBlockIds?.length??0} 节${stale?' · 旧稿只读':''}`:'按已确认章节生成，缺口随稿保留。'
  find('[data-workflow-summary]').textContent=summary+(draft?.clientReport?.policyResearch?.status==='missing'?' · 政策背景待补充':'')+({polling:' · 连接中断，轮询中',offline:' · 连接中断，重试中'}[current.connection]??'')
  const open=find('[data-workflow-open]');open.hidden=!draft;open.textContent='章节与备注'
  const generate=find('[data-workflow-generate]')
  generate.disabled=busy
  generate.textContent=project?.outline?.status!=='confirmed'?'核对本轮流程':currentLayoutCheckpoint(project)?'继续排版':sectionRecovery(project,'presentation')?'继续生成整套图文':deck?'重新生成整套图文':'生成整套图文'
  const fresh=find('[data-workflow-start-over]');fresh.hidden=!currentLayoutCheckpoint(project)||!!current.viewingPastDraft;fresh.disabled=busy
  research.hidden=!!current.viewingPastDraft||project?.outline?.status!=='confirmed'||run?.status==='completed'||run?.status==='running'
  research.disabled=busy
  research.textContent=run?'继续逐节研究':'逐节研究'
  report.hidden=!draft?.clientReport||stale||!draft.blocks.some(b=>b.publication!=='notes-only');report.disabled=downloading
  find('[data-workflow-open-visual]').hidden=!deck
  const layout=find('[data-workflow-layout]');layout.hidden=!deck;layout.disabled=busy
  find('[data-workflow-downloads]').hidden=!draft
  const cancel=find('[data-workflow-cancel]');cancel.hidden=!view?.active;cancel.disabled=cancelling||!view?.canCancel;cancel.textContent=cancelling||view?.status==='cancelling'?'中止中…':'中止'
 }
 find('[data-workflow-open]').onclick=()=>onOpen()
 find('[data-workflow-generate]').onclick=()=>onGenerate()
 find('[data-workflow-start-over]').onclick=()=>onGenerateFresh?.()
 research.onclick=()=>{if(!research.hidden&&!research.disabled)onSectionResearch?.(current.project.id,current.project.outline.version)}
 find('[data-workflow-downloads]').onclick=()=>onDownloads()
 report.onclick=async()=>{
  if(downloading||!current.project?.workflow?.current?.clientReport)return
  downloading=true;report.disabled=true;report.textContent='正在准备 PDF…'
  try{await onReport(current.project.workflow.current.id)}catch(error){onNotice(error.message)}finally{downloading=false;report.textContent='下载对外汇报 PDF';render()}
 }
 find('[data-workflow-open-visual]').onclick=()=>onOpenVisual?.()
 find('[data-workflow-layout]').onclick=()=>onLayout?.()
 find('[data-workflow-cancel]').onclick=async()=>{
  const view=jobView()
  if(!view?.canCancel||cancelling)return
  const projectId=current.project.id;cancelling=true;render()
  try{await onCancel(view.id,projectId)}catch(error){onNotice(error.message)}finally{cancelling=false;render()}
 }
 const ticker=setInterval(()=>{if(!document.hidden&&panel.offsetParent)render()},1000)
 return {update(value){current=value;run=value.viewingPastDraft?null:currentSectionAgentRun(value.project);updateSections(value.project,run);render()},destroy(){clearInterval(ticker);panel.remove()}}
}

export function isCurrentAnnotation(note,project){
 const ref=note.reference
 if(!ref)return true
 if(ref.outlineVersion&&ref.outlineVersion!==project?.outline?.version)return false
 if(ref.workflowDraftId&&(ref.workflowDraftId!==project?.workflow?.current?.id||project.outline?.status!=='confirmed'))return false
 return !ref.visualId||ref.visualId===project?.workflow?.visuals?.current?.id
}
