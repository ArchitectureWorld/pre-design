import {mountContentMapping} from './content-mapping-ui.js'
import {mountNativePreview} from './preview-ui.js'
import {renderNativeDocument} from './render.mjs'
import {mediaStyleLabels} from './media-style.mjs'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const uid=()=>crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
const mime='application/x-pre-design-layout'

export function mountCanvasLayouts({nodeLayer,viewport,getProject,request,notify,mutate,refresh,openLibrary}){
 let config=null,projectKey='',generation=0,loadNumber=0,panel=null,target=null,previewHandle=null,mappingHandle=null,resources=[],mediaStyles=[],identity,chain=Promise.resolve(),saving=false
 const current=()=>{const p=getProject(),d=p?.workflow?.current;return d?.formatVersion===2&&!d.stale?{p,d}:null}
 const pages=()=>current()?.d.blocks.flatMap(block=>(block.items??[]).map(item=>({id:'visual-page-'+item.id,item,block})))??[]
 const effective=()=>config&&!config.stale?config:{revision:config?.revision??0,global:null,globalOverrides:{},local:{},manual:{}}
 const manualFor=pageId=>{
  const ctx=current(),deck=ctx?.p.workflow.visuals?.current
  const protectedLayout=deck&&!deck.stale&&deck.draftId===ctx.d.id?deck.pages.find(page=>page.id===pageId)?.protectedLayout:null
  const patch=effective().manual?.[pageId]
  return {...protectedLayout,...patch,theme:{...protectedLayout?.theme,...patch?.theme}}
 }
 function close(){mappingHandle?.dispose();mappingHandle=null;previewHandle?.dispose();previewHandle=null;panel?.remove();panel=null;target=null}
 function reset(){generation++;loadNumber++;config=null;projectKey='';close()}
 function status(){const c=current();if(!c||!config?.revision)return '待配置';const deck=c.p.workflow.visuals?.current;return deck&&!deck.stale&&deck.layoutBindingRevision===config.revision?'已应用':deck?'已保存 · 待重排':'已保存 · 待生成'}
 function label(pageId){
  const c=effective(),local=pageId?c.local?.[pageId]:null
  if(pageId&&c.reviewPageIds?.includes(pageId))return '待复核'
  if(local?.resource)return local.resource.package.name
  if(local?.overrides?.layoutId)return '本页版式'
  if(pageId&&c.global)return '全局 · '+c.global.package.name
  return c.global?.package.name??'默认'
 }
 function paint(){
  const ctx=current(),available=new Set(pages().map(p=>p.id))
  for(const node of nodeLayer.querySelectorAll('[data-node-kind]')){
   const kind=node.dataset.nodeKind,pageId=node.dataset.itemId?'visual-page-'+node.dataset.itemId:null
   if(!ctx||kind!=='root'&&(!['script','artifact'].includes(kind)||!available.has(pageId))){node.querySelector('[data-canvas-layout]')?.remove();continue}
   let button=node.querySelector('[data-canvas-layout]')
   if(!button){
    button=document.createElement('button');button.type='button';button.className='canvas-layout-chip';button.dataset.canvasLayout=''
    const footer=node.querySelector(kind==='root'?'.root-meta':'.script-bottom')??node
    footer.classList.add('canvas-layout-footer')
    for(const arrow of footer.querySelectorAll(':scope > span'))if(arrow.textContent.trim()==='↗')arrow.remove()
    footer.append(button)
    button.addEventListener('click',event=>{event.stopPropagation();void open(kind==='root'?null:pageId,button).catch(e=>notify(e.message))})
    for(const type of ['pointerdown','dblclick','keydown'])button.addEventListener(type,event=>event.stopPropagation())
   }
   button.dataset.layoutPage=kind==='root'?'global':pageId
   button.textContent=(kind==='root'?'全局版式 · ':'版式 · ')+label(kind==='root'?null:pageId)
   const manual=pageId?manualFor(pageId):null
   button.title=button.textContent+' · '+status()+(manual&&(manual.layoutId||Object.keys(manual.theme).length)?' · 含手动覆盖':'')
   button.setAttribute('aria-label',kind==='root'?'配置全局版式':'配置本页版式 '+(pages().find(p=>p.id===pageId)?.item.title??''))
   button.dataset.state=status()==='已应用'?'applied':config?.revision?'saved':'empty'
   button.disabled=saving
  }
  if(panel)position()
 }
 async function load(){
  const ctx=current();if(!ctx)return
  const token=generation,number=++loadNumber
  const value=await request('/projects/'+ctx.p.id+'/layout-bindings')
  if(token!==generation||number!==loadNumber)return
  config=value;paint()
 }
 function update(){
  const ctx=current(),key=ctx?ctx.p.id+':'+ctx.d.id:''
  if(key!==projectKey){reset();projectKey=key}
  paint();if(ctx)void load().catch(error=>notify(error.message))
 }
 function anchor(){return target?nodeLayer.querySelector('[data-layout-page="'+(target.pageId??'global')+'"]'):null}
 function position(){
  const node=anchor();if(!panel||!node){if(panel)close();return}
  const r=node.getBoundingClientRect(),v=viewport.getBoundingClientRect(),width=Math.min(460,v.width-20)
  panel.style.width=width+'px';panel.style.maxHeight=Math.max(240,v.height-20)+'px'
  const x=r.right+12+width<v.right?r.right+12:Math.max(v.left+10,r.left-width-12)
  panel.style.left=Math.min(x,v.right-width-10)+'px';panel.style.top=Math.max(v.top+10,Math.min(r.top,v.bottom-panel.offsetHeight-10))+'px'
 }
 async function open(pageId,button,{isCurrent=()=>true}={}){
  if(!isCurrent())return false
  const ctx=current();if(!ctx)return
  close();target={pageId,projectId:ctx.p.id,draftId:ctx.d.id}
  panel=document.createElement('section');panel.className='canvas-layout-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-label',pageId?'本页版式':'全局版式');panel.dataset.canvasLayoutPanel=''
  document.body.append(panel)
  const token=generation,openedPanel=panel
  const valid=()=>{if(panel!==openedPanel||token!==generation)return false;if(!isCurrent()){close();return false}return true}
  panel.innerHTML='<div class="canvas-layout-loading">正在读取版式…</div>';position()
  const [library,user,styles]=await Promise.all([request('/layout-library'),request('/me'),pageId?[]:request('/layout-library/media-styles').catch(()=>[])])
  if(!valid())return false
  const visible=library.resources.filter(r=>!r.retired&&(r.ownerId===user.id||r.publishedVersion))
  const loadedResources=await Promise.all(visible.map(r=>r.ownerId!==user.id&&r.version!==r.publishedVersion?request('/layout-library/'+r.id+'/'+r.publishedVersion):r))
  if(!valid())return false
  resources=loadedResources;mediaStyles=styles;identity=user
  await load();if(!valid())return false;renderPanel();button?.setAttribute('aria-expanded','true');return true
 }
 function selectedPages(){return target?.pageId?[...panel.querySelectorAll('[data-bind-page]:checked')].map(n=>n.value):pages().map(p=>p.id)}
 function scope(){return target?.pageId?panel.querySelector('[data-layout-layer]').value:'global'}
 function overrides(){
  const c=effective(),pageId=target.pageId
  const selected=scope()==='manual'?manualFor(pageId):pageId?c.local?.[pageId]?.overrides:c.globalOverrides
  const layoutId=selected?.layoutId,accent=panel.querySelector('[data-canvas-accent]').value.trim()
  return {...(layoutId?{layoutId}:{}),...(accent?{theme:{accent}}:{})}
 }
 function renderPanel(){
  if(!panel||!target)return
  const page=pages().find(p=>p.id===target.pageId),c=effective(),local=page?c.local?.[page.id]:null,patch=page?local?.overrides??{}:c.globalOverrides??{}
  const resource=page?local?.resource:c.global,ctx=current(),deck=ctx?.p.workflow.visuals?.current
  const usableDeck=deck&&!deck.stale&&deck.draftId===ctx.d.id?deck:null
  const visualPage=page&&usableDeck?.pages.find(visual=>visual.id===page.id)
  const figures=visualPage?.item.figures??(visualPage?.item.figure?[visualPage.item.figure]:[])
  const chosenTones=new Set(visualPage?.figureTonePlan??[])
  const currentStyle=c.mediaStyle
  const styleOptions=mediaStyles.some(style=>style.jobId===currentStyle?.jobId)||!currentStyle?mediaStyles:[currentStyle,...mediaStyles]
  const styleSummary=preset=>mediaStyleLabels(preset?.style).map(([,value])=>value).join(' · ')

  panel.innerHTML=`<header><strong>${page?'本页版式':'全局版式'}</strong><button data-layout-close aria-label="关闭版式设置">×</button></header>${page?`<small>${esc(page.item.title)}</small><select data-layout-layer aria-label="设置层级"><option value="local">本页版式</option><option value="manual">手动覆盖</option></select>`:''}
   <div class="canvas-layout-options" data-layout-options><button data-pick-style="" draggable="true" class="${!resource?'selected':''}">默认版式</button>${resources.map(r=>`<button data-pick-style="${r.id}" data-version="${r.publishedVersion&&r.ownerId!==identity.id?r.publishedVersion:r.version}" draggable="true" class="${resource?.resourceId===r.id?'selected':''}"><i style="background:${r.package.theme.background};border-color:${r.package.theme.accent}"></i><span>${esc(r.package.name)}</span></button>`).join('')}</div>
   ${page?'':`<div class="canvas-layout-fields"><label>素材风格<select data-media-style><option value="">跟随版式</option>${styleOptions.map(style=>`<option value="${esc(style.jobId)}" ${style.jobId===currentStyle?.jobId?'selected':''}>${esc(style.name)}</option>`).join('')}</select></label><button type="button" data-use-media-style>保存素材风格</button></div><small data-media-style-summary>${esc(styleSummary(currentStyle))}</small>`}
   <div class="canvas-layout-fields"><label>标题颜色<input data-canvas-accent maxlength="7" placeholder="继承" value="${esc(patch.theme?.accent??'')}"></label></div>
   ${page?`<details class="canvas-layout-pages"><summary>同时配置其他页</summary>${pages().map(p=>`<label><input data-bind-page type="checkbox" value="${p.id}" ${p.id===page.id?'checked disabled':''}>${esc(p.item.title)}</label>`).join('')}</details>`:''}
   ${figures.length?`<details class="canvas-layout-pages"><summary>图片调色</summary>${figures.map((figure,index)=>`<label><input type="checkbox" data-tone-figure value="${esc(figure.materialId)}" ${chosenTones.has(figure.materialId)?'checked':''}>${esc(figure.caption||'图片 '+(index+1))}</label>`).join('')}<button type="button" data-apply-figure-tone>按版式风格调色</button></details>`:''}
   <div class="canvas-layout-preview" data-page-layout-preview></div><div class="canvas-layout-status" data-layout-status role="status">${page&&c.reviewPageIds?.includes(page.id)?'页脚本已重组，请重新选择本页版式。':status()}</div>
   <footer><button data-save-page-layout class="primary">保存设置</button><button data-reset-page-layout>${page?(c.contentMappings?.[page.id]?'恢复继承并还原原文':'恢复继承'):'恢复默认'}</button><button data-open-layout-library>版式库…</button>${ctx?.d.approval||usableDeck&&ctx.d.generationMode==='one-pass'?`<button data-apply-layout>${usableDeck?'更新成果':'生成整套成果'}</button>`:''}${usableDeck&&page?'<button data-save-layout-variant>存入版式库</button>':''}</footer>${page&&ctx?.d.approval?'<details><summary>尝试其他参考风格</summary><button data-whole-page-design>整页生图与分层</button></details>':''}<div data-layout-variant-form></div><div data-content-mapping-host></div>`
  panel.querySelector('[data-layout-close]').onclick=close
  const styleSelect=panel.querySelector('[data-media-style]')
  if(styleSelect){
   styleSelect.onchange=()=>{panel.querySelector('[data-media-style-summary]').textContent=styleSummary(styleOptions.find(style=>style.jobId===styleSelect.value))}
   panel.querySelector('[data-use-media-style]').onclick=()=>{
    const snapshot={...target},mediaStyleJobId=styleSelect.value||null
    void save(snapshot,{scope:'media',mediaStyleJobId}).catch(()=>{})
   }
  }

  for(const type of ['pointerdown','dblclick','keydown'])panel.addEventListener(type,event=>{if(event.key==='Escape'){event.preventDefault();close()}event.stopPropagation()})
  panel.querySelector('[data-layout-layer]')?.addEventListener('change',()=>{
   const manual=scope()==='manual',selected=manual?manualFor(target.pageId):effective().local?.[target.pageId]?.overrides??{}
   panel.querySelector('[data-layout-options]').hidden=manual;panel.querySelector('[data-canvas-accent]').value=selected.theme?.accent??''
  })
  panel.querySelectorAll('[data-pick-style]').forEach(b=>{
   const ref=b.dataset.pickStyle?{resourceId:b.dataset.pickStyle,version:Number(b.dataset.version)}:null
   b.onclick=()=>{const ids=selectedPages();void chooseBinding(target,{scope:scope(),pageIds:ids,resource:ref,overrides:overrides()}).catch(e=>notify(e.message))}
   b.ondragstart=event=>{event.dataTransfer.setData(mime,JSON.stringify(ref));event.dataTransfer.effectAllowed='copy';viewport.classList.add('is-layout-dragging')}
   b.ondragend=clearDrag
  })
  panel.querySelector('[data-save-page-layout]').onclick=()=>{
   const selected=target.pageId?effective().local?.[target.pageId]?.resource:effective().global
   void save(target,{scope:scope(),pageIds:selectedPages(),resource:selected?{resourceId:selected.resourceId,version:selected.version}:null,overrides:overrides()}).catch(()=>{})
  }
  panel.querySelector('[data-reset-page-layout]').onclick=()=>void save(target,{scope:scope()==='local'&&effective().contentMappings?.[target.pageId]?'content':scope(),pageIds:selectedPages(),remove:true,resource:null,overrides:{}}).catch(()=>{})
  panel.querySelector('[data-open-layout-library]').onclick=()=>{const snapshot={...target},ids=selectedPages(),previousLayer=scope(),layer=previousLayer==='manual'?'local':previousLayer;if(previousLayer==='manual')notify('从版式库选用将设置本页版式，已有手动覆盖仍保留并影响最终效果。');close();void openLibrary({...(snapshot.pageId&&ids.length===1?{previewContext:{projectId:snapshot.projectId,draftId:snapshot.draftId,pageId:snapshot.pageId},isPreviewCurrent:()=>{const c=current();return !!c&&c.p.id===snapshot.projectId&&c.d.id===snapshot.draftId},onMap:(choice,lifecycle={})=>chooseBinding(snapshot,{scope:'local',pageIds:ids,resource:{resourceId:choice.resourceId,version:choice.version},overrides:{layoutId:choice.layoutId}},{mappingOnly:true,signal:lifecycle.signal,isCurrent:lifecycle.isCurrent})}:{}),onPick:choice=>chooseBinding(snapshot,{scope:layer,pageIds:ids,resource:{resourceId:choice.resourceId,version:choice.version},overrides:choice.layoutId?{layoutId:choice.layoutId}:{}})})}
  panel.querySelector('[data-apply-layout]')?.addEventListener('click',()=>void apply())
  panel.querySelector('[data-apply-figure-tone]')?.addEventListener('click',event=>{
   const button=event.currentTarget,snapshot={...target},panelNow=panel
   const ids=[...new Set([...panel.querySelectorAll('[data-tone-figure]:checked')].map(input=>input.value))]
   button.disabled=true
   setStatus('正在处理所选图片…')
   void (async()=>{
    try{
     assertTarget(snapshot)
     await mutate('workflow/visuals',{draftId:snapshot.draftId,baseVisualId:usableDeck.id,applyLibrary:true,
      expectedBindingRevision:c.revision,figureTonePlans:{[snapshot.pageId]:ids}})
     await refresh()
     if(panel===panelNow){setStatus(ids.length?'调色已应用 · 原件已保留':'已恢复原图');await preview()}
     notify(ids.length?'已更新汇报页图片风格。':'已恢复汇报页原图。')
    }catch(error){if(panel===panelNow)setStatus(error.message);notify(error.message)}
    finally{button.disabled=false}
   })()
  })
  panel.querySelector('[data-whole-page-design]')?.addEventListener('click',()=>{
   const snapshot={...target},baseRevision=ctx.p.revision
   close();void openImageDesign(snapshot,baseRevision)
  })
  panel.querySelector('[data-save-layout-variant]')?.addEventListener('click',()=>{
   panel.querySelector('[data-layout-variant-form]').innerHTML='<input data-variant-name placeholder="版式名称" maxlength="100"><button data-variant-save>保存</button>'
   panel.querySelector('[data-variant-save]').onclick=()=>void saveVariant()
  })
  void preview().catch(error=>setStatus(error.message));position()
 }
 async function openImageDesign(snapshot,baseRevision){
  const dialog=document.createElement('dialog')
  dialog.className='ll-large-preview'
  dialog.setAttribute('aria-label','整页生图与分层')
  dialog.innerHTML='<header class="ll-head"><h2>整页生图与分层</h2><button type="button" data-close-design>关闭</button></header><form><label>参考风格 <select name="reference" required></select></label> <label><input name="scene" type="checkbox" checked>生成概念背景图</label> <button>生成本页</button></form><p role="status">正在读取任务…</p><div data-page-design-files></div>'
  const form=dialog.querySelector('form'),button=form.querySelector('button'),select=form.elements.reference
  const status=dialog.querySelector('[role=status]'),files=dialog.querySelector('[data-page-design-files]')
  const base='/projects/'+snapshot.projectId+'/page-image-design'
  const query=new URLSearchParams({draftId:snapshot.draftId,pageId:snapshot.pageId})
  let timer,closed=false,lastJob=null
  const urls=[]
  function dispose(){closed=true;clearTimeout(timer);urls.forEach(url=>URL.revokeObjectURL(url));dialog.remove()}
  dialog.addEventListener('close',dispose,{once:true});dialog.querySelector('[data-close-design]').onclick=()=>dialog.close()
  document.body.append(dialog);dialog.showModal()
  function download(label,name,value,type){
   const a=document.createElement('a');a.textContent=label;a.download=name
   a.href=URL.createObjectURL(new Blob([value],{type}));urls.push(a.href);files.append(a,'　')
  }
  async function poll(job){
   if(closed)return
   try{
    if(job){
     lastJob=job
     if(['queued','running','cancelling'].includes(job.status)){
      button.disabled=true;status.textContent=job.progress?.label??'正在生成…'
      timer=setTimeout(async()=>{try{await poll(await request(base+'/'+job.id))}catch(error){if(!closed){status.textContent=error.message;button.disabled=false}}},1600)
      return
     }
     status.textContent=job.error??(job.status==='completed'?'已完成内容校核 · 待审阅':'任务'+job.status)
     if(job.result?.imageHash){
      const value=await request(base+'/'+job.id+'/files')
      if(closed)return
      const photo=document.createElement('img');photo.src=value.image;photo.alt='模型生成的整页构图';photo.style.cssText='width:100%;margin-top:10px'
      files.replaceChildren()
      if(value.html){
       download('下载可编辑 HTML','页面成果.html',value.html,'text/html;charset=utf-8')
       download('下载图层坐标','图层坐标.json',JSON.stringify(value.layers,null,2),'application/json')
       const frame=document.createElement('iframe');frame.setAttribute('sandbox','');frame.title='回填后的原生页面';frame.srcdoc=value.html
       frame.style.cssText='width:100%;aspect-ratio:16/10;display:block;border:0;margin-top:10px';files.append(frame)
      }
      if(!value.html&&['failed','cancelled','interrupted'].includes(job.status)){
       const retry=document.createElement('button');retry.type='button';retry.textContent='沿用原图重新分层'
       retry.onclick=()=>{if(lastJob.id===job.id)void submit(job.id)};files.append(retry)
      }
      const original=document.createElement('details');const label=document.createElement('summary');label.textContent='整页生图原稿';original.append(label,photo);files.append(original)
     }
    }else status.textContent='选择参考风格后生成'
   }finally{if(!closed&&(!job||!['queued','running','cancelling'].includes(job.status)))button.disabled=!select.value}
  }
  button.disabled=true
  async function submit(resumeFrom){
   button.disabled=true;status.textContent='正在提交…'
   try{assertTarget(snapshot);await poll(await request(base,{method:'POST',body:{requestId:uid(),baseRevision,draftId:snapshot.draftId,pageId:snapshot.pageId,referenceJobId:select.value,includeScene:form.elements.scene.checked,...(resumeFrom?{resumeFrom}:{})}}))}
   catch(error){if(!closed){status.textContent=error.message;button.disabled=false}}
  }
  form.onsubmit=event=>{event.preventDefault();void submit()}
  try{
   const [references,job]=await Promise.all([request('/page-image-design/references'),request(base+'?'+query)])
   if(closed)return
   for(const r of references){const option=document.createElement('option');option.value=r.id;option.textContent=r.name;select.append(option)}
   if(job?.result?.referenceJobId)select.value=job.result.referenceJobId
   if(!select.value&&select.options.length)select.selectedIndex=0
   await poll(job)
   if(!references.length&&!job)status.textContent='请先在版式库分析参考文件'
  }catch(error){if(!closed)status.textContent=error.message}
 }

 function setStatus(text){if(panel)panel.querySelector('[data-layout-status]').textContent=text}
 function assertTarget(snapshot){const ctx=current();if(!ctx||ctx.p.id!==snapshot.projectId||ctx.d.id!==snapshot.draftId)throw Error('项目或页脚本已更新，请重新选择。');return ctx}
 async function offerRestore(snapshot,body){
  if(body.pageIds.length!==1)throw Error('请逐页还原原文并更换版式。')
  if(!panel||target?.pageId!==snapshot.pageId)await open(snapshot.pageId)
  assertTarget(snapshot);if(!panel)return
  mappingHandle?.dispose();mappingHandle=null
  const host=panel.querySelector('[data-content-mapping-host]')
  host.innerHTML='<p>这页已有文字映射。更换此版式会移除映射并恢复完整原稿，不会删除内容。</p><button data-restore-mapping>还原原文并使用此版式</button><button data-cancel-restore>取消</button>'
  host.querySelector('[data-cancel-restore]').onclick=()=>host.replaceChildren()
  host.querySelector('[data-restore-mapping]').onclick=()=>void save(snapshot,{...body,scope:'content',remove:true}).then(()=>host.replaceChildren()).catch(()=>{})
 }
 async function chooseBinding(snapshot,body,{mappingOnly=false,signal,isCurrent=()=>true}={}){
  const valid=()=>!signal?.aborted&&isCurrent()===true
  if(!valid())return
  if(mappingOnly&&(!body.resource||body.scope==='manual'))throw Error('请选择需要映射的本页版式。')
  if(body.scope==='manual')return save(snapshot,body)
  if(!body.resource){if(effective().contentMappings?.[snapshot.pageId])return offerRestore(snapshot,body);return save(snapshot,body)}
  const record=resources.find(r=>r.id===body.resource.resourceId&&r.version===body.resource.version)??await request('/layout-library/'+body.resource.resourceId+'/'+body.resource.version)
  if(!valid())return
  assertTarget(snapshot)
  const layouts=record.package.layouts.filter(l=>(!body.overrides?.layoutId||l.id===body.overrides.layoutId)&&l.slots?.some(s=>s.role==='text'))
  if(!layouts.length){if(mappingOnly)throw Error('此版式没有需要配置的独立文字位置。');if(effective().contentMappings?.[snapshot.pageId])return offerRestore(snapshot,body);return save(snapshot,body)}
  if(!snapshot.pageId||body.pageIds.length!==1){notify('包含独立文字组件的版式请逐页映射原文，不能批量猜测。');return}
  const item=pages().find(p=>p.id===snapshot.pageId)?.item
  const mappedKeys=new Set((effective().contentMappings?.[snapshot.pageId]?.entries??[]).map(e=>e.targetKey))
  const required=mappingOnly?layouts:layouts.map(l=>({...l,slots:l.slots.filter(s=>s.role!=='text'||mappedKeys.has(s.binding)||!item?.textBlocks?.some(b=>b.key===s.binding))})).filter(l=>l.slots.some(s=>s.role==='text'))
  if(!required.length)return save(snapshot,body)
  if(!panel||target?.pageId!==snapshot.pageId){if(!await open(snapshot.pageId,undefined,{isCurrent:valid}))return}
  if(!valid())return
  assertTarget(snapshot)
  const mappingPanel=panel
  const latest=await request('/projects/'+snapshot.projectId+'/layout-bindings')
  if(!valid())return
  assertTarget(snapshot);if(!panel||panel!==mappingPanel||target?.pageId!==snapshot.pageId)return
  const source=latest.contentSources?.[snapshot.pageId]
  if(!source)throw Error('当前原文映射信息不可用，请刷新。')
  mappingHandle?.dispose()
  mappingHandle=mountContentMapping(panel.querySelector('[data-content-mapping-host]'),{layouts:required,source,features:record.package.fidelityFeatures??[],initialMapping:latest.contentMappings?.[snapshot.pageId],onSave:({layoutId,contentMapping})=>save(snapshot,{...body,scope:'content',overrides:{...body.overrides,layoutId},contentMapping})})
  setStatus('请选择每个独立文字组件的原文来源。');position()
 }
 function save(snapshot,body){
  if(!snapshot)return Promise.resolve()
  const operation={...snapshot},data=structuredClone(body)
  chain=chain.catch(()=>{}).then(async()=>{
   const ctx=assertTarget(operation)
   if(!['global','media'].includes(data.scope)&&!data.pageIds.length)throw Error('请至少选择一页。')
   saving=true;paint();setStatus(data.scope==='content'&&!data.remove?'正在按原文真实试排，通过后保存…':'正在保存…')
   const latest=await request('/projects/'+ctx.p.id+'/layout-bindings')
   const result=await request('/projects/'+ctx.p.id+'/layout-bindings',{method:'POST',body:{requestId:uid(),baseRevision:ctx.p.revision,draftId:ctx.d.id,expectedRevision:latest.revision,scope:data.scope,
    ...(data.scope==='media'?{mediaStyleJobId:data.mediaStyleJobId}:{...(data.scope!=='global'?{pageIds:data.pageIds,remove:!!data.remove}:{}),
     resource:data.resource,overrides:data.overrides,...(data.contentMapping?{contentMapping:data.contentMapping}:{})})}})
   assertTarget(operation);config=await request('/projects/'+ctx.p.id+'/layout-bindings');loadNumber++;paint();setStatus(status())
   for(const node of nodeLayer.querySelectorAll('[data-canvas-layout]'))if(['global','media'].includes(data.scope)||data.pageIds.includes(node.dataset.layoutPage)){node.classList.add('just-saved');setTimeout(()=>node.classList.remove('just-saved'),800)}
   if(panel){
    const reset=panel.querySelector('[data-reset-page-layout]');if(reset)reset.textContent=target.pageId?(effective().contentMappings?.[target.pageId]?'恢复继承并还原原文':'恢复继承'):'恢复默认'
    const ref=target.pageId?effective().local?.[target.pageId]?.resource:effective().global
    panel.querySelectorAll('[data-pick-style]').forEach(b=>b.classList.toggle('selected',b.dataset.pickStyle===(ref?.resourceId??'')))
    await preview()
   }
   return result
  }).catch(error=>{setStatus(error.message);notify(error.message);throw error}).finally(()=>{saving=false;paint()})
  return chain
 }
 async function preview(){
  if(!panel||!target)return
  const ctx=assertTarget(target),pageId=target.pageId??pages()[0]?.id;if(!pageId)return
  const token=generation,box=panel.querySelector('[data-page-layout-preview]')
  const deck=ctx.p.workflow.visuals?.current,resultPage=deck?.pages.find(page=>page.id===pageId)
  const applied=deck&&!deck.stale&&deck.draftId===ctx.d.id&&!deck.layoutPending
  const result=applied&&resultPage?.nativeLayout&&resultPage.figureTonePlan
   ?{html:renderNativeDocument([resultPage],{visualOutput:true})}
   :await request('/projects/'+ctx.p.id+'/layout-preview',{method:'POST',body:{draftId:ctx.d.id,pageId}})
  if(token!==generation||!box.isConnected)return
  previewHandle?.dispose();previewHandle=mountNativePreview(box,result.html)
 }
 async function apply(){
  try{const ctx=assertTarget(target),latest=ctx.p.workflow.visuals?.current,deck=latest&&!latest.stale&&latest.draftId===ctx.d.id?latest:null;await mutate('workflow/visuals',{draftId:ctx.d.id,...(deck?{baseVisualId:deck.id}:{}),applyLibrary:true,expectedBindingRevision:config.revision});await refresh();await load();setStatus(status())}catch(error){setStatus(error.message);notify(error.message)}
 }
 async function saveVariant(){
  try{
   const ctx=assertTarget(target),deck=ctx.p.workflow.visuals?.current,name=panel.querySelector('[data-variant-name]').value.trim()
   if(!name)throw Error('请填写版式名称。')
   const pageId=target.pageId??pages()[0].id
   const saved=await request('/projects/'+ctx.p.id+'/layout-save-page',{method:'POST',body:{requestId:uid(),visualId:deck.id,pageId,name}})
   notify('已保存到版式库');close();await openLibrary({resourceId:saved.id,version:saved.version})
  }catch(error){setStatus(error.message);notify(error.message)}
 }
 function clearDrag(){viewport.classList.remove('is-layout-dragging');nodeLayer.querySelectorAll('.is-layout-drop-target').forEach(n=>n.classList.remove('is-layout-drop-target'))}
 const dragover=event=>{
  if(!event.dataTransfer?.types.includes(mime))return
  const node=event.target.closest('[data-node-kind]'),button=node?.querySelector('[data-canvas-layout]');if(!button)return
  event.preventDefault();event.dataTransfer.dropEffect='copy';clearDrag();viewport.classList.add('is-layout-dragging');node.classList.add('is-layout-drop-target')
 }
 const drop=event=>{
  if(!event.dataTransfer?.types.includes(mime))return
  const node=event.target.closest('[data-node-kind]'),button=node?.querySelector('[data-canvas-layout]');if(!button)return
  event.preventDefault();event.stopPropagation();clearDrag()
  try{const resource=JSON.parse(event.dataTransfer.getData(mime)),ctx=current();if(!ctx)return;const pageId=button.dataset.layoutPage==='global'?null:button.dataset.layoutPage;void chooseBinding({projectId:ctx.p.id,draftId:ctx.d.id,pageId},{scope:pageId?'local':'global',pageIds:pageId?[pageId]:[],resource,overrides:{}}).catch(e=>notify(e.message))}catch(error){notify(error.message)}
 }
 const outside=event=>{if(panel&&!panel.contains(event.target)&&!event.target.closest('[data-canvas-layout]'))close()}
 const resize=()=>position()
 nodeLayer.addEventListener('dragover',dragover);nodeLayer.addEventListener('drop',drop);document.addEventListener('dragend',clearDrag);document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',resize)
 return {update,reset,dispose(){reset();nodeLayer.removeEventListener('dragover',dragover);nodeLayer.removeEventListener('drop',drop);document.removeEventListener('dragend',clearDrag);document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',resize)}}
}
