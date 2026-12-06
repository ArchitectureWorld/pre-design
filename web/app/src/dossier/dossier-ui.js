/** Real API view. No generated fixtures, offline progress or model credentials. */
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stateNames={queued:'排队中',running:'DSH整理中',cancelling:'正在取消',cancelled:'已取消',completed:'已保存',partial:'已保存，仍有读取限制',failed:'失败，原版本保留',interrupted:'中断，需核查',current:'可复用',stale:'数据改变，待复核',pending_inputs:'新输入待归并',not_read:'尚未读取',read_segments:'已读取部分原文',needs_ocr:'扫描内容待识别',metadata_only:'仅影像元数据',captured_user_text:'用户原话已归档'};
const classes={document_statement:'材料记载',user_statement:'用户陈述',user_requirement:'用户要求',user_preference:'用户偏好',user_decision:'用户明确决定'};
const rid=()=>globalThis.crypto?.randomUUID?.()??'req-'+Date.now()+'-'+Math.random().toString(16).slice(2);
export function mountDossier({request,getProject,notify=()=>{}}){
 const button=document.createElement('button');button.type='button';button.className='pd-dossier-open';button.textContent='项目总档';button.dataset.openDossier='';
 const target=document.querySelector('.top-right');if(!target)return {dispose(){},open(){notify('未找到项目工具栏');}};target.prepend(button);
 let panel,projectId,ticket=0,timer,data,selected=null,tab='records',view=null,busy=false,focus,followLatest=true,peek=null,capabilityChapter='',capabilitySearch='',capabilityData=null;
 const drafts={message:'',intent:'requirement',value:'',reason:'',chapter:''};
 function active(id){return panel?.isConnected&&projectId===id&&getProject()?.id===id;}
 function close(){ticket++;clearTimeout(timer);panel?.close?.();panel?.remove();panel=null;projectId=null;focus?.focus?.();}
 function say(t){if(panel)panel.querySelector('[data-msg]').textContent=t;}
 function remember(){if(!panel)return;for(const key of Object.keys(drafts)){const el=panel.querySelector(`[data-draft="${key}"]`);if(el)drafts[key]=el.value;}}
 function resetDraft(key){drafts[key]='';const el=panel?.querySelector(`[data-draft="${key}"]`);if(el)el.value='';}
 function schedulePoll(id){clearTimeout(timer);if(active(id))timer=setTimeout(()=>{if(!active(id))return;if(tab==='capabilities')return;if(busy||panel.querySelector('textarea:focus,input:focus,select:focus'))schedulePoll(id);else void refresh();},3000);}
 function endpoint(path=''){return `/projects/${projectId}/dossier${path}`;}
 async function refresh({manual=false}={}){
  const id=projectId,n=++ticket;try{
   const next=await request(endpoint());if(!active(id)||n!==ticket)return;
   remember();data=next;if(followLatest||view===null)view=next.snapshot;
   render();if(manual)say('已读取后台最新版本。');
  }catch(e){if(active(id)&&n===ticket)say(e.message);}finally{
   schedulePoll(id);
  }
 }
 async function act(fn){if(busy)return;busy=true;remember();try{await fn();}catch(e){say(e.message);notify(e.message);}finally{busy=false;const sync=panel?.querySelector('[data-sync]');if(sync&&data)sync.disabled=data.jobs.some(j=>['queued','running','cancelling'].includes(j.status))||data.pendingSources.length===0;}}
 async function open({tab:initialTab}={}){const p=getProject();if(!p?.id){notify('请先打开一个项目。');return;}close();focus=document.activeElement;projectId=p.id;view=null;followLatest=true;peek=null;selected=null;data=null;capabilityData=null;capabilitySearch='';capabilityChapter='';tab=initialTab==='capabilities'?'capabilities':'records';for(const k of ['message','value','reason'])drafts[k]='';
  panel=document.createElement('dialog');panel.className='pd-dossier';panel.setAttribute('aria-label','项目资料总档');
  panel.innerHTML=`<header><div><small>${escape(p.name)}</small><h2>项目资料总档</h2></div><button data-close aria-label="关闭">×</button></header><div class="pd-dossier-tools"><button data-refresh>刷新</button><button class="pd-primary" data-sync>整理并更新</button><button data-json>导出JSON</button><button data-md>导出Markdown</button><span data-counts></span></div><div class="pd-dossier-status" data-msg role="status">正在读取实际项目数据…</div><nav><button data-tab="records">总档条目</button><button data-tab="sources">资料覆盖</button><button data-tab="tasks">任务与影响</button><button data-tab="jobs">执行记录</button><button data-tab="capabilities">开发进度 / Skill 矩阵</button><select data-versions aria-label="总档版本"></select></nav><main><section data-list></section><aside data-side></aside></main><footer>原件与用户说法有来源，不等于独立事实核验。资料覆盖按实际读取范围记录。</footer>`;
  document.body.append(panel);panel.showModal();panel.querySelector('[data-close]').onclick=close;panel.addEventListener('cancel',e=>{e.preventDefault();close();});
  panel.querySelector('[data-refresh]').onclick=()=>void refresh({manual:true});panel.querySelector('[data-sync]').onclick=()=>void act(()=>sync());
  for(const format of ['json','md'])panel.querySelector(`[data-${format}]`).onclick=()=>void act(async()=>{
   if(!view)throw new Error('请先整理出总档版本。');const id=projectId,file=await request(endpoint(`/export/${format}?revision=${view.revision}`),{download:true});if(active(id))download(file.blob,file.filename);
  });
  panel.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{remember();tab=b.dataset.tab;peek=null;render();schedulePoll(projectId);});
  panel.querySelector('[data-versions]').onchange=e=>void act(async()=>{const id=projectId;const v=await request(endpoint(`/versions/${e.target.value}`));if(!active(id))return;view=v;followLatest=v.revision===data.revision;peek=null;selected=null;render();});
  await refresh();
 }
 async function sync(sourceIds){
  const p=getProject(),id=projectId;if(!data||p?.id!==id)throw new Error('项目已切换，请重开总档。');
  const job=await request(endpoint('/sync'),{method:'POST',body:{requestId:rid(),baseRevision:p.revision??0,expectedDossierRevision:data.revision,inputHash:data.inputHash,...(sourceIds?{sourceIds}:{})}});
  if(!active(id))return;tab='jobs';view=null;followLatest=true;peek=null;await refresh();say(`已提交任务 ${job.id}。使用已配置的DSH模型与现有额度；状态以后台执行记录为准。`);
 }
 function sourceCard(source, snapshot) {
  const receipt=snapshot?.coverage.find(entry=>entry.sourceId===source.sourceId && entry.sourceHash===source.sha256);
  const issue=source.preparation;
  const label=issue?.label ?? (source.reviewPreviousBatch?'待复核':stateNames[receipt?.state]) ?? '待整理';
  const locator=receipt?.pages?.length ? '实际读取PDF页：'+receipt.pages.join('、') :
   receipt?.lineRanges?.length ? '实际读取行段：'+receipt.lineRanges.map(range=>range.join('—')).join('、') : '没有内容读取范围收执';
  const ref=escape(source.sourceId);
  const action=issue ? '' : `<button data-reprocess="${ref}">复核此来源</button>`;
  return `<article><b>${escape(source.name)}</b><span class="pd-chip${issue?' warn':''}">${escape(label)}</span><p>${source.kind==='material'?'原件ID '+escape(source.materialId):'用户输入，原话保留'}</p><small>${escape(issue?.message ?? locator)}</small><div><button data-source="${ref}">查看来源</button>${action}</div></article>`;
 }
 function render(){
  if(!data||!panel)return;
  panel.classList.toggle('pd-cap-view',tab==='capabilities');panel.classList.toggle('pd-cap-inspection',tab==='capabilities'&&!!peek);
  if(!view)view=data.snapshot;const records=view?.records??[],all=(records.filter(r=>r.status==='active'));
  if(!selected||!records.some(r=>r.recordId===selected))selected=all[0]?.recordId??null;
  panel.querySelector('[data-counts]').textContent=`当前V${data.revision} · ${data.snapshot?.records.filter(r=>r.status==='active').length??0}条有效信息 · ${data.snapshot?.conflicts.length??0}组待核差异`;
  const sel=panel.querySelector('[data-versions]');sel.innerHTML=data.versions.map(v=>`<option value="${v.revision}" ${v.revision===view?.revision?'selected':''}>V${v.revision}${v.revision===data.revision?' · 当前':' · 历史只读'}</option>`).join('')||'<option>尚无版本</option>';
  panel.querySelector('[data-sync]').disabled=busy||data.jobs.some(j=>['queued','running','cancelling'].includes(j.status))||data.pendingSources.length===0;
  panel.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('selected',b.dataset.tab===tab));
  const preparationCount=data.inventory.filter(source=>source.preparation).length;
  const pendingCount=data.pendingSources.length;
  let banner=pendingCount?`有 ${pendingCount} 份来源待整理或复核。`:'可在“资料覆盖”中复核单项来源。';
  if(data.hasUnmergedInputs&&!pendingCount)banner='资料已有变化，请核对当前版本。';
  if(preparationCount)banner+=` ${preparationCount} 份历史原件需补充可读文件，详见“资料覆盖”。`;
  say(view&&view.revision!==data.revision?`正在查看历史V${view.revision}，当前为V${data.revision}；历史记录不可直接更正。`:banner);
  const list=panel.querySelector('[data-list]');
  if(tab==='records')list.innerHTML=`<h3>结构化条目 <small>${all.length}条有效 · ${records.length-all.length}条历史</small></h3>`+(records.length?records.map(r=>`<button class="pd-dossier-record ${r.recordId===selected?'selected':''}" data-record="${escape(r.recordId)}"><span><b>${escape(r.label)}</b><em>${escape(classes[r.informationClass]??r.informationClass)} · ${r.status==='active'?'有效':r.status==='superseded'?'已被更正':escape(r.status)}</em></span><p>${escape(r.valueText)}</p><small>${escape(r.entityLabel)} · ${escape(r.field)} · ${r.chapters.map(c=>c+'章').join('、')||'尚未归章'}</small></button>`).join(''):'<p>还没有结构化总档。上传资料或在右侧补充要求，再点击“整理并更新”。</p>');
  if(tab==='sources')list.innerHTML='<h3>来源与读取覆盖</h3>'+data.inventory.map(source=>sourceCard(source,data.snapshot)).join('');
  if(tab==='tasks')list.innerHTML='<h3>冻结任务包与变化影响</h3><p>资料包固定读取版本；新信息与原本空结果的成员变化都纳入检查。</p><div class="pd-inline"><select data-draft="chapter"><option value="">全部已归档内容</option>'+Array.from({length:11},(_,i)=>String(i+1).padStart(2,'0')).map(c=>`<option value="${c}" ${drafts.chapter===c?'selected':''}>第${c}章</option>`).join('')+'</select><button data-capture>冻结一份任务资料包</button></div>'+data.tasks.map(t=>`<article><b>${escape(t.query.chapters?'第'+t.query.chapters.join('、')+'章':'跨章资料包')}</b><span class="pd-chip ${t.status!=='current'?'warn':''}">${escape(stateNames[t.status])}</span><p>冻结V${t.dossierRevision} · ${escape(t.reason)}</p><button data-task="${escape(t.id)}">查看固定输入</button></article>`).join('');
  if(tab==='jobs')list.innerHTML='<h3>真实执行记录</h3>'+data.jobs.map(j=>`<article><b>${escape(stateNames[j.status]??j.status)}</b><small>${escape(j.id)}</small><p>${escape(j.result?.response??j.error??j.progress?.label??'等待后台执行')}</p>${['queued','running','cancelling'].includes(j.status)?`<button data-cancel-job="${escape(j.id)}" ${j.status==='cancelling'?'disabled':''}>取消此任务</button>`:''}</article>`).join('')+(data.jobs.length?'':'<p>尚未提交总档整理任务。上传和保存原话本身不会调用模型。</p>');
  if(tab==='capabilities'){
   list.innerHTML='<div data-capabilities aria-busy="true">正在读取能力分工和本项目收执…</div>';
   const id=projectId,target=list.querySelector('[data-capabilities]');
   request(endpoint('/capabilities')).then(x=>{
    if(!active(id)||tab!=='capabilities'||!target.isConnected)return;
    capabilityData=x;capabilityMatrix(x,target);
    if(peek?.skillId)paintCapability();
   }).catch(error=>{if(target.isConnected){target.removeAttribute('aria-busy');target.textContent=error.message;say(error.message);}});

  }
  list.querySelectorAll('[data-record]').forEach(b=>b.onclick=()=>{remember();selected=b.dataset.record;peek=null;drafts.value='';drafts.reason='';render();});
  list.querySelectorAll('[data-reprocess]').forEach(b=>b.onclick=()=>void act(()=>sync([b.dataset.reprocess])));
  list.querySelectorAll('[data-source]').forEach(b=>b.onclick=()=>void act(async()=>{const id=projectId,s=await request(endpoint('/sources/'+encodeURIComponent(b.dataset.source)));if(!active(id))return;showObject('原始来源',s);}));
  list.querySelectorAll('[data-task]').forEach(b=>b.onclick=()=>void act(async()=>{const id=projectId,x=await request(endpoint('/tasks/'+b.dataset.task));if(active(id))showObject('固定任务资料包',x);}));
  list.querySelectorAll('[data-cancel-job]').forEach(b=>b.onclick=()=>void act(async()=>{const id=projectId;await request(`/projects/${id}/jobs/${b.dataset.cancelJob}/cancel`,{method:'POST',body:{}});if(active(id))await refresh();}));
  const capture=list.querySelector('[data-capture]');if(capture)capture.onclick=()=>void act(async()=>{remember();const id=projectId;await request(endpoint('/tasks'),{method:'POST',body:{requestId:rid(),expectedDossierRevision:data.revision,query:drafts.chapter?{chapters:[drafts.chapter]}:{all:true}}});if(active(id))await refresh();});
  renderSide();
 }
 function renderSide(){if(peek?.skillId){paintCapability();return;}if(peek){paintObject();return;}const side=panel.querySelector('[data-side]'),r=view?.records.find(r=>r.recordId===selected);const canCorrect=r?.status==='active'&&view.revision===data.revision;
  side.innerHTML=`<h3>补充信息</h3><p>上传、项目对话、章节问答、批注及这里的补充，会在后台成为总档输入。</p><select data-draft="intent"><option value="requirement">任务要求</option><option value="statement">情况陈述</option><option value="preference">偏好</option><option value="decision">明确决定</option></select><textarea data-draft="message" aria-label="补充原话" placeholder="输入新的项目资料或要求…">${escape(drafts.message)}</textarea><button class="pd-primary" data-message>保存原话</button><small>保存不消耗模型额度；整理时再产生带来源的候选条目。</small>`;
  side.querySelector('[data-draft="intent"]').value=drafts.intent;
  side.querySelector('[data-message]').onclick=()=>void act(async()=>{remember();const id=projectId;if(!drafts.message.trim())throw new Error('请填写补充内容。');await request(endpoint('/messages'),{method:'POST',body:{requestId:rid(),text:drafts.message,intent:drafts.intent}});if(active(id)){resetDraft('message');view=null;followLatest=true;await refresh();say('原话已保存。点击“整理并更新”归并到总档。');}});
  if(r){const block=document.createElement('section');block.innerHTML=`<h3>当前条目与证据</h3><b>${escape(r.label)}</b><p>${escape(r.valueText)}</p><div class="pd-quote">${escape(r.evidence.quote)}</div><small>${escape(r.evidence.sourceId)}<br>${r.evidence.pages?'PDF物理页 '+r.evidence.pages.join('、'):'第 '+r.evidence.startLine+'—'+r.evidence.endLine+' 行'}<br>原件哈希：${escape(r.evidence.sourceHash)}</small><button data-peek>查看原始来源</button>${canCorrect?`<details><summary>更正这一条（产生新版本）</summary><textarea data-draft="value" aria-label="更正后的原值" placeholder="更正后的内容">${escape(drafts.value)}</textarea><textarea data-draft="reason" aria-label="更正理由" placeholder="更正理由">${escape(drafts.reason)}</textarea><p>更正记录为用户陈述，原件不会被修改；旧版本仍可回读。</p><button data-correct>提交明确更正</button></details>`:''}`;side.append(block);
   block.querySelector('[data-peek]').onclick=()=>void act(async()=>{const id=projectId,s=await request(endpoint('/sources/'+encodeURIComponent(r.evidence.sourceId)+'?hash='+encodeURIComponent(r.evidence.sourceHash)));if(active(id))showObject('原始来源',s);});
   const correct=block.querySelector('[data-correct]');if(correct)correct.onclick=()=>void act(async()=>{remember();const id=projectId;if(!drafts.value.trim()||!drafts.reason.trim())throw new Error('更正内容和理由都必须填写。');await request(endpoint('/corrections'),{method:'POST',body:{requestId:rid(),expectedDossierRevision:view.revision,recordId:r.recordId,valueText:drafts.value,reason:drafts.reason}});if(active(id)){resetDraft('value');resetDraft('reason');view=null;followLatest=true;await refresh();say('更正已保存为新版本，旧记录和任务影响已保留。');}});
  }
 }
 function showObject(title,obj){remember();peek={title,obj};panel.classList.toggle('pd-cap-inspection',tab==='capabilities');paintObject();}
 function paintObject(){const side=panel.querySelector('[data-side]');side.replaceChildren();const h=document.createElement('h3'),pre=document.createElement('pre'),back=document.createElement('button');h.textContent=peek.title;pre.textContent=JSON.stringify(peek.obj,null,2);back.textContent='返回条目';back.onclick=()=>{peek=null;panel.classList.remove('pd-cap-inspection');renderSide();};side.append(h,back,pre);}
 const connectionNames={defined:'已定义',connected:'已接入',connected_limited:'部分接入'};
 const decisionNames={pass:'通过',revise:'返修',blocked:'暂停',accepted:'可采用',needs_revision:'需改进'};
 const findingNames={supported:'有依据',conditional:'有前提',insufficient:'资料不足'};
 function proofSummary(e){
  const labels=[];
  if(e.declarations.length)labels.push('研究卡声明');
  if(e.modelReviews.length)labels.push('模型已审卡');
  if(e.references?.length)labels.push('有引用来源');
  if(e.executions.length)labels.push('有工具或工程回执');
  if(e.businessReviews.length)labels.push('有用户业务评审');
  return labels.join(' · ')||'待项目验证';
 }
 function capabilityMatrix(x,target){
  const m=x.matrix,byChapter=new Map(m.sections.map(s=>[s.id,s.chapterId])),rolesBySkill=new Map();
  for(const r of m.relations){
   if(!rolesBySkill.has(r.skillId))rolesBySkill.set(r.skillId,new Map());
   const cells=rolesBySkill.get(r.skillId);
   for(const key of [r.sectionId,byChapter.get(r.sectionId)]){
    if(!cells.has(key))cells.set(key,new Set());
    cells.get(key).add(r.role);
   }
  }
  target.removeAttribute('aria-busy');
  target.innerHTML=`<h3>能力分工与本项目验证</h3><p>${m.chapters.length} 章 · ${m.sections.length} 节 · ${x.capabilities.length} 项能力 · ${m.relations.length} 条职责关系</p>
   <div class="pd-dossier-matrix-tools"><label>查找能力 <input type="search" data-matrix-search placeholder="编号、名称或主责" value="${escape(capabilitySearch)}"></label>
   <label>章节 <select data-matrix-chapter><option value="">全章总览</option>${m.chapters.map(c=>`<option value="${escape(c.id)}" ${c.id===capabilityChapter?'selected':''}>${escape(c.id+' '+c.title)}</option>`).join('')}</select></label>
   <span data-matrix-count aria-live="polite"></span></div><div class="pd-dossier-matrix"><table><thead></thead><tbody></tbody></table></div>
   <details class="pd-matrix-legend"><summary>查看章节职责含义</summary><dl>${Object.values(m.roles).map(r=>`<dt>${escape(r.symbol+' · '+r.label)}</dt><dd>${escape(r.meaning)}</dd>`).join('')}</dl></details>`;
  const head=target.querySelector('thead'),body=target.querySelector('tbody'),count=target.querySelector('[data-matrix-count]');
  function draw(){
   const cols=capabilityChapter?m.sections.filter(s=>s.chapterId===capabilityChapter):m.chapters;
   const term=capabilitySearch.trim().toLowerCase(),matches=x.capabilities.filter(s=>[s.id,s.name,s.owner].join(' ').toLowerCase().includes(term));
   count.textContent=`显示 ${matches.length} 项`;
   head.innerHTML='<tr><th scope="col">能力 / 主责</th><th scope="col">接入进度</th><th scope="col">本项目证据</th>'+cols.map(c=>`<th scope="col">${escape(c.id)}<br>${escape(c.title)}</th>`).join('')+'</tr>';
   body.innerHTML=matches.length?matches.map(s=>{
    const cells=rolesBySkill.get(s.id);
    return `<tr data-skill-row="${escape(s.id)}"><th scope="row"><button type="button" data-skill-detail="${escape(s.id)}">${escape(s.id+' '+s.name)}</button><small>${escape(s.owner)}</small></th><td class="${s.state==='defined'?'':'pd-cell-on'}">${escape(connectionNames[s.state])}</td><td class="pd-project-proof">${escape(proofSummary(s.projectEvidence))}</td>${cols.map(col=>{
     const roles=[...(cells?.get(col.id)??[])];
     return `<td title="${escape(roles.map(id=>m.roles[id].label).join('、'))}">${roles.map(id=>escape(m.roles[id].symbol)).join('·')||'—'}</td>`;
    }).join('')}</tr>`;
   }).join(''):`<tr><td colspan="${cols.length+3}">没有匹配的能力。</td></tr>`;
  }
  target.querySelector('[data-matrix-chapter]').onchange=e=>{capabilityChapter=e.target.value;draw();};
  target.querySelector('[data-matrix-search]').oninput=e=>{capabilitySearch=e.target.value;draw();};
  body.onclick=e=>{
   const button=e.target.closest('[data-skill-detail]');if(!button)return;
   peek={skillId:button.dataset.skillDetail};panel.classList.add('pd-cap-inspection');paintCapability();panel.querySelector('[data-back-matrix]')?.focus();
  };
  draw();
 }
 function receiptLabel(r){
  return [r.scope,r.title,r.taskId,r.pageId,r.dossierRevision&&'总档 V'+r.dossierRevision,r.draftVersion&&'稿件 V'+r.draftVersion,
   r.visualVersion&&'图文 V'+r.visualVersion,r.status&&(findingNames[r.status]??r.status),r.decision&&(decisionNames[r.decision]??r.decision)].filter(Boolean).join(' · ');
 }
 function calculationDetails(r){
  if(!Array.isArray(r.steps))return '';
  const names=new Map([...r.inputs,...r.steps].map(x=>[x.id,x.label]));
  const operations={sum:'求和',difference:'相减',product:'相乘',ratio:'相除',min:'取最小值',max:'取最大值',weighted_mean:'加权平均'};
  return '<h4>复算参数</h4>'+r.inputs.map(i=>`<p>${escape(i.label)} · ${escape(i.value)} ${escape(i.unit)}（${i.basis==='scenario'?'情景假设':'来源原值'}）</p><small>${escape(i.sourceId)} · ${escape(i.quote)}</small>`).join('')
   +'<h4>复算步骤</h4>'+r.steps.map(s=>`<p>${escape(s.label)} · ${escape(s.value)} ${escape(s.unit)}</p><small>${escape(operations[s.operation]??s.operation)} · ${escape(s.operands.map(id=>names.get(id)??id).join('、'))}${s.weights?' · 权重 '+escape(s.weights.map(id=>names.get(id)??id).join('、')):''}</small>`).join('');
 }
 function receiptSection(label,records){
  return `<h4>${escape(label)}（${records.length}）</h4>`+(records.length?records.map(r=>{
   const ids=[['作业',r.jobId],['写稿作业',r.draftJobId!==r.jobId?r.draftJobId:null],['来源作业',r.sourceJobId!==r.jobId?r.sourceJobId:null],['尝试',r.attemptId],['来源尝试',r.sourceAttemptId],['来源',r.sourceId],['来源哈希',r.sourceHash],
    ['候选哈希',r.candidateHash],['快照哈希',r.snapshotHash],['稿件',r.draftId],['图文',r.visualId],['HTML 哈希',r.htmlHash],['检查页数',r.pageCount],['图像生成收执',r.promptId],['图像哈希',r.imageHash],['路由模型',r.model],[r.tool==='web_fetch'?'网页读取调用':'计算调用',r.callId],['请求事件',r.requestSeq],['结果事件',r.resultSeq],['计算哈希',r.calculationHash],['记录时间',r.recordedAt]];
   const sourceLink=/^https?:\/\//i.test(r.url??'')?`<a href="${escape(r.url)}" target="_blank" rel="noopener noreferrer">打开公开原文</a>`:'';
   const numbers=calculationDetails(r);
   return `<details><summary>${escape(receiptLabel(r))}</summary>${ids.filter(([,v])=>v).map(([k,v])=>`<small>${escape(k+' '+v)}</small>`).join('')}${sourceLink}${numbers}</details>`;
  }).join(''):'<p class="pd-proof-empty">暂无当前版本记录</p>');
 }
 function paintCapability(){
  if(!capabilityData||!peek?.skillId)return;
  const row=capabilityData.capabilities.find(s=>s.id===peek.skillId);if(!row)return;
  const side=panel.querySelector('[data-side]'),e=row.projectEvidence;
  const items=[['主责',row.owner],['协同',row.collaborators],['触发条件',row.trigger],['输入',row.inputs],['产物',row.outputs],['审核方',row.reviewer],['执行方式',row.executionKind],['实际入口',row.entryPoint],['接入范围',row.boundary]];
  side.innerHTML=`<button type="button" data-back-matrix>返回矩阵</button><h3 class="pd-skill-name">${escape(row.id+' '+row.name)}</h3><p>${escape(connectionNames[row.state])}</p>
   <dl class="pd-skill-fields">${items.map(([k,v])=>`<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>
   <section class="pd-skill-evidence"><h3>本项目证据</h3>
   ${receiptSection('研究卡声明',e.declarations)}${receiptSection('独立模型审核',e.modelReviews)}${row.id==='R02'?receiptSection('引用来源',e.references??[]):''}${receiptSection('工具与工程回执',e.executions)}
   <h4>用户业务评审（${e.businessReviews.length}）</h4>
   ${e.businessReviews.length?e.businessReviews.map(r=>`<article><b>${escape(decisionNames[r.decision])}</b> · 第 ${escape(r.revision)} 次评审<p>${escape(r.comment)}</p><small>${escape(r.reviewedBy+' · '+r.reviewedAt)}</small><small>${escape(receiptLabel(r.basis))}</small></article>`).join(''):'<p class="pd-proof-empty">暂无针对本项当前证据的用户意见</p>'}
   ${row.reviewTargets.length?`<form data-skill-review><label>评审对象<select data-review-basis required><option value="">选择作业或成果版本</option>${row.reviewTargets.map(t=>`<option value="${escape(t.id)}">${escape(receiptLabel(t)+(t.jobId?' · 作业 '+t.jobId.slice(0,8):''))}</option>`).join('')}</select></label>
   <label>业务结论<select data-review-decision required><option value="">请选择</option><option value="accepted">可采用</option><option value="needs_revision">需改进</option></select></label>
   <label>评审意见<textarea data-review-comment required maxlength="2000"></textarea></label><button class="pd-primary" type="submit">保存业务评审</button></form>`:''}</section>`;
  side.querySelector('[data-back-matrix]').onclick=()=>{
   peek=null;panel.classList.remove('pd-cap-inspection');renderSide();
   panel.querySelector(`[data-skill-detail="${row.id}"]`)?.focus();
  };
  const form=side.querySelector('[data-skill-review]');
  if(!form)return;
  let lastSignature,requestId;
  form.onsubmit=event=>{
   event.preventDefault();const target=row.reviewTargets.find(r=>r.id===form.querySelector('[data-review-basis]').value);
   const comment=form.querySelector('[data-review-comment]').value.trim(),decision=form.querySelector('[data-review-decision]').value;
   if(!target||!comment||!decision){say('请选择评审对象和结论，并填写意见。');return;}
   const payload={basisId:target.id,expectedReviewRevision:target.reviewRevision,decision,comment};
   const signature=JSON.stringify(payload);if(lastSignature!==signature){requestId=rid();lastSignature=signature;}
   void act(async()=>{
    const id=projectId;
    await request(endpoint('/capabilities/'+encodeURIComponent(row.id)+'/reviews'),{method:'POST',body:{...payload,requestId}});
    if(!active(id)||tab!=='capabilities')return;
    const x=await request(endpoint('/capabilities'));
    if(!active(id)||tab!=='capabilities')return;
    capabilityData=x;capabilityMatrix(x,panel.querySelector('[data-capabilities]'));if(peek?.skillId)paintCapability();say('业务评审已保存。');
   });
  };
 }
 function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 button.onclick=()=>void open();return {open,close,dispose(){close();button.remove();}};
}
