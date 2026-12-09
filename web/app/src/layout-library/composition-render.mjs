import {FORMAL_DECISION_PAIR,renderFormalDecisionParagraph} from './formal-decision-pair.mjs'
import {validateTextBlocks,renderTextBlock} from './text-blocks.mjs'
import {decisionRoadmapMarkup,decisionRoadmapCss} from './decision-roadmap.mjs'
import {renderStructuredTable,renderPresentationTable,renderReadingGroups,isQualitativePresentationTable} from './table-structure.mjs'
import {figureAssetKey,acceptEmbeddedFigure} from './figure-source.mjs'
// Browser-safe rendering of declarative V2 content. No resource text becomes markup or CSS.
export const RENDERER_V2='pre-design-native-html-v2.0'
export const FULL_GRAPHIC_PRESENTATION='model-full-graphic-v1'
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
// Explicit platform-derived presentation, never inferred source semantics.
function editorialBody(value){
 const text=String(value??''),at=text.indexOf('：'),label=at>0?text.slice(0,at):''
 const clear=at>0&&Array.from(label).length<=16&&label.trim()===label&&!/[\s。！？；：:<>]/u.test(label)
 return `<p data-presentation-origin="derived-editorial">${clear?`<strong>${esc(text.slice(0,at+1))}</strong>${esc(text.slice(at+1))}`:esc(text)}</p>`
}
const color=value=>/^#[0-9a-f]{6}$/i.test(value)?value:'#24364c'
const number=(value,min,max,fallback=min)=>Number.isFinite(Number(value))?Math.min(max,Math.max(min,Number(value))):fallback
const invalid=message=>Object.assign(new Error(message),{statusCode:409,code:'LAYOUT_INVALID'})
export function nativeFigures(item){
 if(item.figure!==undefined&&item.figures!==undefined)throw invalid('图片仅能使用 figure 或 figures，不能同时声明。')
 const source=item.figures??(item.figure?[item.figure]:[])
 if(item.illustration&&item.illustrations)throw invalid('插图仅能使用 illustration 或 illustrations。')
 const images=workflowIllustrations(item)
 return [...source,...images.map(image=>({
  materialId:'generated-'+illustrationKey(image),caption:image.caption,generated:true,
  generatedKey:illustrationKey(image),textAnchor:image.textAnchor,nodeId:image.nodeId,
 }))]
}
export function workflowIllustrations(item){
 return item.illustrations??(item.illustration?[item.illustration]:[])
}
export function illustrationKey(image){
 return image.id?'illustration-'+image.id:'illustration'
}
export function effectiveDiagramApproach(page){
 return page.item.illustrations?.length&&page.item.diagram?'logic':page.diagramApproach??page.item.diagram?.visualApproach
}
export function visibleCaption(figure,finalVisual){
 const caption=figure?.caption?.trim()
 if(!caption)return ''
 if(!finalVisual)return caption
 // Historical captions could contain source bookkeeping or bare page numbers.
 return [...caption].length<=64&&!/^[\d\s./–—-]+$|^(?:第\s*\d+\s*页|p(?:age)?[.\s]*\d+)(?:$|\s)|(?:资料来源|见原件|出处|证据索引|内部备注)/iu.test(caption)?caption:''
}
export function figureCaption(figure,item,finalVisual){
 const caption=visibleCaption(figure,finalVisual)
 if(!caption)return ''
 const label=item.diagram?.nodes.find(node=>node.id===figure.nodeId)?.label
 const tag=label&&!caption.includes(label)?`<strong class="ln-scene-node">${esc(label)}</strong>`:''
 return `<figcaption${label?` data-scene-node="${esc(figure.nodeId)}"`:''}>${tag}${finalVisual&&figure.textAnchor?alignedCopy(caption,item):esc(caption)}</figcaption>`
}
export function alignedCopy(value,item,{includeReference=false}={}){
 const anchors=[...new Set(nativeFigures(item).map(figure=>figure.textAnchor).filter(Boolean))].sort((a,b)=>b.length-a.length)
 if(!anchors.some(anchor=>value.includes(anchor)))return esc(value)
 const pattern=new RegExp(anchors.map(anchor=>anchor.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gu')
 let html='',last=0,linked=false
 for(const match of value.matchAll(pattern)){
  html+=esc(value.slice(last,match.index))+`<strong class="ln-copy-anchor"${[...match[0]].length<=8?' data-short-phrase':''}>${esc(match[0])}</strong>`
  if(includeReference&&!linked&&item.presentation?.figureReference==='见图'&&nativeFigures(item).length===1&&
    nativeFigures(item)[0].source==='project') {
   html+='<span data-photo-reference="1">（见图）</span>'
   linked=true
  }
  last=match.index+match[0].length
 }
 return html+esc(value.slice(last))
}
const roleNames={title:'标题',claim:'段落',body:'正文',image:'图片',table:'表格',chart:'图表',timeline:'时间轴',diagram:'关系图',source:'来源'}
// Shared by selection and rendering: a stale layout cannot silently lose later edits.
export function assertCompositionCoverage(layout,item){
 const figures=nativeFigures(item),blocks=validateTextBlocks(item.textBlocks??[]),textSlots=layout.slots.filter(s=>s.role==='text')
 if(blocks.some(b=>textSlots.filter(s=>s.binding===b.key).length!==1)||textSlots.some(s=>!blocks.some(b=>b.key===s.binding)))throw invalid('局部文字必须完整且不重复地绑定到对应组件。')
 if(layout.kind!=='composition'&&figures.length>1)throw invalid('当前版式不能覆盖多张图片，请选择 V2 组合版式。')
 const counts={title:item.title?.length?1:0,claim:item.paragraphs.length,body:item.points.length,image:figures.length,table:item.table?1:0,chart:item.chart?1:0,timeline:item.timeline?1:0,diagram:item.diagram?1:0,source:item.evidenceIndexes?.length?1:0}
 for(const [role,count]of Object.entries(counts)){
  const slots=layout.slots.filter(s=>s.role===role),seen=Array(count).fill(0)
  for(const slot of slots){
   if(!count&&slot.index===undefined&&!slot.range&&['claim','body','source'].includes(role))continue
   if(!count)throw invalid(`组合版式的${roleNames[role]}槽位没有对应内容。`)
   const start=slot.index??slot.range?.start??0,end=slot.index!==undefined?slot.index+1:slot.range?.end??count
   if(start>=count||end>count)throw invalid(`组合版式的${roleNames[role]}选择越界。`)
   for(let i=start;i<end;i++){
    if(role==='image'&&!figures[i].caption?.trim()&&!(slot.style?.presentationVersion===1&&slot.style.captionPolicy==='when-present'&&figures[i].caption===''&&figures[i].captionStatus==='absent'&&typeof figures[i].description==='string'&&figures[i].description.trim()))throw invalid('无图注图片须显式声明、保留描述并使用新版图注策略。')
    seen[i]++
   }
  }
  if(seen.some(n=>n===0))throw invalid(`组合版式未完整覆盖${roleNames[role]}，不能遗漏页面内容。`)
  if(seen.some(n=>n>1))throw invalid(`组合版式重复覆盖${roleNames[role]}，请明确分配各槽位。`)
 }
 return layout
}
const select=(values,slot)=>values.slice(slot.index??slot.range?.start??0,slot.index!==undefined?slot.index+1:slot.range?.end??values.length)
const dataImage=value=>/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value??'')
export const imageMediaAttribute=(page,key)=>page.imageAnnotations?` data-visual-media="${key}"`:''
export function resolvePageFigureAsset(page,figure,index){
 if(!figure)return undefined
 if(figure.generated){
  const slot=figure.generatedKey??'illustration',asset=page.nativeAssets?.generated?.[slot]
  const proof=page.nativeAssets?.evidenceGraphics?.[slot]
  if(page.finalVisual&&proof?.kind==='evidence-graphic-v1'&&['levels','clearance'].includes(proof.presentation)
   &&proof.replacesSha256===asset?.sha256&&/^[a-f0-9]{64}$/.test(asset?.sha256??'')&&/^[a-f0-9]{64}$/.test(proof.sha256??'')
   &&Number.isInteger(proof.width)&&proof.width===880&&Number.isInteger(proof.height)&&proof.height>=404&&proof.height<=532
   &&Array.isArray(proof.sourceRefs)&&proof.sourceRefs.length>=2&&proof.sourceRefs.length<=8
   &&typeof proof.dataUrl==='string'&&proof.dataUrl.length<88000&&/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(proof.dataUrl))return proof
  return asset?.promptId&&asset?.provider&&asset?.model&&dataImage(asset.dataUrl)?asset:undefined
 }
 const key=figureAssetKey(figure),legacy=page.nativeAssets?.image
 const result=page.nativeAssets?.images?.find(asset=>asset.materialId===key)??(index===0&&(!legacy?.materialId||legacy.materialId===key)?legacy:undefined)
 return acceptEmbeddedFigure(result)?result:undefined
}
export function hasVisualMedia(page,key){
 if(['diagram','timeline'].includes(key)){
  return !!page.item[key]&&(!page.nativeLayout||page.nativeLayout.layout.slots.some(slot=>slot.role===key))
   &&(hasFullGraphic(page,key)||key==='diagram'&&hasLogicGraphic(page))
 }
 const index=/^figure-(0|[1-9]\d*)$/u.exec(key)?.[1]
 return index!==undefined&&!!page.nativeLayout?.layout.slots.some(slot=>slot.role==='image')
  &&!!resolvePageFigureAsset(page,nativeFigures(page.item)[Number(index)],Number(index))
}

const iconPaths=Object.freeze({
 site:'M10 16S4 12 4 7a6 6 0 1112 0c0 5-6 9-6 9z M10 5a2 2 0 100 4 2 2 0 000-4z',
 people:'M4 15v-1a3 3 0 013-3h4a3 3 0 013 3v1 M11 5a2 2 0 11-4 0 2 2 0 014 0z M15 7a2 2 0 013 2l-1 1 M17 12a2 2 0 012 2v1',
 activity:'M2 10h4l2-5 4 10 2-5h4',
 route:'M4 14h5a3 3 0 003-3V8a2 2 0 012-2h3 M14 3l3 3-3 3 M4 12a2 2 0 100 4 2 2 0 000-4z',
 chart:'M3 3v14h14 M7 14v-3 M11 14V8 M15 14V5',
 calendar:'M4 5h12a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1z M6 3v4 M14 3v4 M3 9h14',
 check:'M4 10l4 4 8-8 M10 2a8 8 0 100 16 8 8 0 000-16z',
})
export function presentationTitle(item,hierarchyNumber){
 const icon=Object.hasOwn(iconPaths,item.presentation?.icon)?`<svg class="ln-presentation-icon" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="${iconPaths[item.presentation.icon]}"/></svg>`:''
 const number=/^\d+(?:\.\d+)*$/u.test(hierarchyNumber??'')?`<span class="ln-hierarchy-number" style="display:inline-block;font-variant-numeric:tabular-nums;font-size:.78em;font-weight:650;margin-inline-end:.14em">${esc(hierarchyNumber)}</span> `:''
 return `<h2>${icon}${number}${esc(item.title)}</h2>`
}
export const COMPOSITION_CSS=`
.ln-presentation-icon{display:inline-block;width:.87em;height:.87em;margin-right:.3em;vertical-align:-.035em}
.ln-reading-groups{display:grid;grid-template-columns:repeat(var(--reading-columns),minmax(0,1fr));gap:.45em 1.25em;line-height:1.28}
.ln-reading-group{min-width:0;padding:.4em .6em .35em .78em;border-left:.14em solid var(--ln-accent);background:color-mix(in srgb,var(--ln-accent) 5%,transparent)}
.ln-reading-group>strong{display:block;color:var(--ln-accent);font-size:1.05em;overflow-wrap:anywhere}
.ln-reading-group dl{margin:.2em 0 0;font-size:.88em}
.ln-reading-group dl>div{margin:.16em 0}
.ln-reading-group dt{display:inline;color:var(--ln-muted);font-size:.83em}
.ln-reading-group dd{display:inline;margin:0 0 0 .42em;overflow-wrap:anywhere}
.ln-reading-groups[data-density=compact]{gap:.22em .7em;font-size:.88em}
.ln-reading-groups[data-density=compact] .ln-reading-group{padding:.26em .42em}
.ln-table:has(.ln-reading-groups[data-density="open"]) .ln-reading-groups[data-continuation-cards]{--reading-columns:2!important;gap:1em 1.3em;font-size:1.14em}
[data-report-layout=data] .ln-reading-groups[data-continuation-cards] .ln-reading-group{min-height:5.3em;padding:.7em 1em;border:0;border-left:.16em solid var(--ln-accent);background:color-mix(in srgb,var(--ln-accent) 6%,var(--ln-bg));display:flex;flex-direction:column;justify-content:center}
.ln-reading-groups[data-continuation-cards] .ln-reading-group dl{margin-top:.35em}
.ln-reading-groups[data-numeric=true] dd{font-size:1.2em;font-weight:700;color:var(--ln-ink)}
.ln-chart-readings{margin:0;line-height:1.3}
.ln-chart-readings figcaption{display:flex;flex-wrap:wrap;align-items:baseline;gap:.16em .8em;margin:0 0 .55em}
.ln-chart-readings h3{margin:0;font-size:1.05em}
.ln-chart-readings figcaption>span{color:var(--ln-muted)}
.ln-chart-readings dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,6em),1fr));gap:.55em .85em;margin:0}
.ln-chart-readings dl>div{min-width:0;border-top:2px solid var(--ln-accent);padding-top:.22em}
.ln-chart-readings dd{margin:0;font-size:1.2em;font-weight:700;font-variant-numeric:tabular-nums}
.ln-table table.ln-table-compact{line-height:1.1}.ln-table table.ln-table-compact th,.ln-table table.ln-table-compact td{padding:.12em .15em}.ln-table table.ln-table-grid th,.ln-table table.ln-table-grid td{border:1px solid var(--ln-ink)}
.ln-table table.ln-choice-matrix{line-height:1.22;border-collapse:collapse;table-layout:fixed}
.ln-table table.ln-choice-matrix th,.ln-table table.ln-choice-matrix td{padding:.36em .62em;border:0;vertical-align:middle;overflow-wrap:anywhere}
.ln-table table.ln-choice-matrix th{color:white;background:var(--ln-accent);border-right:1px solid #ffffff4d;font-weight:650}
.ln-table table.ln-choice-matrix td{border-bottom:1px solid color-mix(in srgb,var(--ln-accent) 20%,transparent)}
.ln-table table.ln-choice-matrix tr:nth-child(even) td{background:color-mix(in srgb,var(--ln-accent) 6%,transparent)}
.ln-table table.ln-choice-matrix td:first-child{font-weight:650;color:var(--ln-accent)}


.ln-composition .ln-text-list{list-style:disc inside;margin:0;padding:0}.ln-composition .ln-text-list li{white-space:pre-wrap}
.ln-composition .ln-body p[data-presentation-origin="derived-editorial"]+p{margin-top:.45em}
.ln-composition .ln-text p{white-space:pre-wrap}.ln-composition .ln-slot{display:flex;flex-direction:column}.ln-composition .ln-slot-content{flex:0 0 auto;min-width:0}.ln-composition .ln-title h2{color:inherit;line-height:inherit}.ln-composition .ln-claim p+p{margin-top:.35em}.ln-composition .ln-body li:last-child{padding-bottom:0}.ln-composition .ln-source .ln-slot-content{display:flex;justify-content:space-between;gap:1em}.ln-composition .ln-source{border:0;padding-top:0}.ln-composition .ln-image .ln-slot-content{height:100%}.ln-image>.ln-figure-grid{flex:1 1 auto}
.ln-figure-grid{--ln-image-align:left;display:grid;grid-auto-rows:minmax(0,1fr) auto;column-gap:.9em;row-gap:.32em;height:100%;min-height:0}
.ln-figure-grid[data-image-align=center]{--ln-image-align:center}
.ln-figure-grid[data-image-align=right]{--ln-image-align:right}
.ln-figure-grid figure{display:grid;grid-row:span 2;grid-template-rows:subgrid;margin:0;min-width:0;min-height:0}
.ln-figure-grid img{display:block;min-height:0;height:100%;width:100%;object-fit:contain;object-position:var(--ln-image-align) bottom}
.ln-figure-grid [data-image-placeholder]{display:block;width:100%;height:100%;min-height:0}
.ln-figure-grid figcaption{text-align:var(--ln-image-align);font-size:.82em;line-height:1.32;color:var(--ln-muted);overflow-wrap:anywhere}
.ln-figure-grid[data-caption-placement=overlay]{grid-auto-rows:minmax(0,1fr)}
.ln-figure-grid[data-caption-placement=overlay] figure{display:block;grid-row:auto;position:relative;container-type:size}
.ln-figure-grid[data-caption-placement=overlay] figure>figcaption{position:absolute;z-index:1;isolation:isolate;bottom:0;left:0;
 width:min(100cqw,var(--ln-picture-width,100cqw));padding-inline:.65em;color:white;background:transparent;pointer-events:none;print-color-adjust:exact}
.ln-figure-grid[data-caption-placement=overlay][data-image-align=right] figcaption{left:auto;right:0}
.ln-figure-grid[data-caption-placement=overlay][data-image-align=center] figcaption{left:50%;transform:translateX(-50%)}
.ln-figure-grid[data-caption-placement=overlay] figcaption::before{content:'';position:absolute;z-index:-1;inset:-.7em 0 0;background:linear-gradient(transparent,rgba(12,23,35,.88))}
.ln-figure-grid[data-caption-placement=overlay] figcaption strong{color:inherit}
.ln-scene-node{color:var(--ln-accent);margin-inline-end:.55em;font-weight:600}.ln-copy-anchor{color:var(--ln-accent);font-weight:600}.ln-copy-anchor[data-short-phrase]{white-space:nowrap}
.ln-chart-content h3,.ln-timeline-content h3,.ln-diagram-content h3{font-size:1em;margin:0 0 .4em}.ln-chart-content{font-size:1em}.ln-chart-unit{font-size:.85em;color:var(--ln-muted)}.ln-chart-data{border-collapse:collapse;width:100%;table-layout:fixed;font-size:.85em}.ln-chart-data th,.ln-chart-data td{text-align:left;vertical-align:top;overflow-wrap:anywhere;padding:.25em .35em;border-bottom:1px solid var(--ln-muted)}.ln-chart-data th{font-weight:600}.ln-chart-track{position:relative;height:.65em;background:color-mix(in srgb,var(--ln-muted) 12%,transparent);margin:.25em 0}.ln-chart-zero{position:absolute;top:-.1em;bottom:-.1em;border-left:1px solid var(--ln-ink)}.ln-chart-bar{position:absolute;top:0;height:100%;background:var(--ln-accent)}.ln-chart-line{display:block;width:100%;height:7em;overflow:visible}.ln-chart-line path,.ln-chart-line circle{stroke:var(--ln-accent)}.ln-chart-line circle{fill:var(--ln-bg)}
.ln-timeline-content{font-size:.85em}.ln-timeline-content ol{list-style:none;margin:0;padding:0 0 0 .8em}.ln-timeline-content li{position:relative;padding:0 0 .65em .8em;border-left:2px solid var(--ln-accent)}.ln-timeline-content li:before{content:'';position:absolute;left:-.24em;top:.35em;width:.4em;height:.4em;border-radius:50%;background:var(--ln-accent)}.ln-timeline-content li:last-child{padding-bottom:0}.ln-timeline-content p{margin-top:.15em;font-size:.9em}
.ln-composition .ln-diagram .ln-slot-content{height:100%}.ln-diagram-content{height:100%;display:flex;flex-direction:column;font-size:1em}.ln-diagram-canvas{position:relative;flex:1;min-height:4em}.ln-diagram-canvas svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;color:var(--ln-accent)}.ln-diagram-node{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center;border:2px solid var(--ln-accent);background:var(--ln-bg);padding:.3em;overflow-wrap:anywhere;font-weight:500}.ln-slot .ln-diagram-legend{list-style:none;padding:.4em 0 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13em),1fr));gap:.35em .8em;font-size:.84em}.ln-diagram-legend li{min-width:0;border-top:1px solid var(--ln-muted);padding-top:.22em}.ln-diagram-legend strong,.ln-diagram-legend span{display:block;overflow-wrap:anywhere}
.ln-chart-css-line{position:relative;width:min(100%,35em);aspect-ratio:5/2;margin:.25em auto .5em;background:color-mix(in srgb,var(--ln-muted) 8%,transparent)}.ln-chart-segment,.ln-chart-dot,.ln-chart-axis{position:absolute;display:block}.ln-chart-segment{height:2px;transform-origin:0 50%;background:var(--series-color,var(--ln-accent))}.ln-chart-dot{width:.38em;height:.38em;border-radius:50%;background:var(--series-color,var(--ln-accent));transform:translate(-50%,-50%)}.ln-chart-axis{left:0;right:0;border-top:1px solid var(--ln-muted)}
.ln-generated{height:100%;min-height:0;display:flex;flex-direction:column;gap:.28em;margin:0}.ln-generated img{flex:1 1 0;min-height:0;max-width:100%;width:100%;object-fit:contain}.ln-generated figcaption,.ln-generated details{font-size:.72em;color:var(--ln-muted)}.ln-generated details[open]{overflow:auto;max-height:45%}.ln-generated .ln-missing{font-size:.82em;padding:.6em}
.ln-composition .ln-timeline .ln-slot-content{height:100%}
/* Platform-authored reports. Reference designs continue to use their own tokens. */
[data-report-layout]::before{content:'';position:absolute;left:5.25%;top:4.05%;width:3.35%;height:.24cqw;background:var(--ln-accent)}
[data-report-layout] .ln-title h2{text-wrap:balance;text-align:left}
[data-report-layout] .ln-presentation-icon{color:var(--ln-accent);width:.72em;height:.72em;margin-right:.34em;vertical-align:0}
[data-report-layout] :is(.ln-claim,.ln-body){text-wrap:pretty}
[data-report-layout] .ln-body ul{padding-left:0}
[data-report-layout] .ln-body li{list-style:none;position:relative;padding:0 0 .42em 1em;break-inside:avoid}
[data-report-layout] .ln-body li::before{content:'';position:absolute;left:0;top:.67em;width:.42em;height:.08em;background:var(--ln-accent)}
[data-report-layout] .ln-source{border-top:1px solid color-mix(in srgb,var(--ln-muted) 29%,transparent);padding-top:.46em;letter-spacing:.035em}

[data-report-layout=scene-half]::before,[data-report-layout=scene-column]::before,[data-report-layout=scene-strip]::before,[data-report-layout=scene-row]::before{display:none}
[data-report-layout^=scene-route] .ln-diagram{border-top:1px solid color-mix(in srgb,var(--ln-muted) 25%,transparent);padding-top:.35em}
[data-report-layout=scene-route] .ln-diagram img{object-position:50% 70%}
[data-report-layout] .ln-reading-group{border:0;border-top:2px solid var(--ln-accent);background:transparent;padding:.55em .15em .3em}
[data-report-layout] .ln-reading-group>strong{color:var(--ln-ink)}
[data-report-layout] .ln-table table{font-variant-numeric:tabular-nums}
[data-report-layout] .ln-table th{border-top:2px solid var(--ln-accent);background:color-mix(in srgb,var(--ln-accent) 7%,var(--ln-bg));text-align:left}
[data-report-layout] .ln-table td,[data-report-layout] .ln-table th{border-bottom:1px solid color-mix(in srgb,var(--ln-muted) 22%,transparent)}
[data-report-layout] .ln-table tbody td:first-child{font-weight:500}
[data-report-layout=data] .ln-table td,[data-report-layout=data] .ln-table th{padding:.49em .5em}
[data-report-layout] .ln-table tbody tr:last-child td{border-bottom-color:color-mix(in srgb,var(--ln-accent) 50%,transparent)}


`

function fullBleedAxes(slot,reportLayout){
 const {x,y,w,h}=slot.rect
 const tolerance=.001
 return {
  vertical:['scene-half','scene-column'].includes(reportLayout)||y<=tolerance&&y+h>=1-tolerance,
  horizontal:['scene-strip','scene-row'].includes(reportLayout)||x<=tolerance&&x+w>=1-tolerance,
 }
}
export function usesOverlayCaption(slot,reportLayout){
 const {vertical,horizontal}=fullBleedAxes(slot,reportLayout)
 return vertical||horizontal
}

export function previewFigureColor(page,index){
 const color=page.previewFigureColors?.[index]
 return !page.finalVisual&&/^#[0-9a-f]{6}$/i.test(color??'')?color:undefined
}

export function renderFigureContent(page,slot,spec){
 const all=nativeFigures(page.item)
 const chosen=select(all,slot).map(figure=>{
  const index=all.indexOf(figure),asset=resolvePageFigureAsset(page,figure,index)
  return {figure,index,asset,ratio:asset?.width/asset?.height}
 })
 const columns=number(slot.style?.columns,1,3,chosen.length===1?1:Math.min(chosen.length,2))
 const midpoint=slot.rect.x+slot.rect.w/2
 const alignment=['left','center','right'].includes(slot.style?.align)?slot.style.align:Math.abs(midpoint-.5)<.01?'center':midpoint<.5?'left':'right'
 const evidenceOnly=chosen.some(({asset})=>asset?.kind==='evidence-graphic-v1')
 const fit=slot.style?.fit==='cover'&&!evidenceOnly?'cover':'contain'
 const {vertical,horizontal}=fullBleedAxes(slot,spec.platformReportLayout)
 const rows=Math.max(1,Math.ceil(chosen.length/columns))
 const {rect,style={}}=slot,{width,height}=spec.canvas
 const fs=style.fontSize??spec.theme.bodySize
 const inset=2*((style.padding??0)+(style.borderWidth??0))
 const frameWidth=(width*rect.w-inset-(columns-1)*fs*.9)/columns
 const frameHeight=(height*rect.h-inset-(rows-1)*fs*.32)/rows
 const frameRatio=frameWidth/frameHeight
 // A preserved original can be letterboxed even in a layout authored for full bleed.
 // Follow the painted image if that original no longer spans the full edge.
 const overlay=(vertical||horizontal)&&chosen.every(({ratio})=>fit==='cover'||!Number.isFinite(ratio)
  ||vertical&&ratio<=frameRatio*1.02||horizontal&&ratio>=frameRatio*.98)
 return '<div class="ln-figure-grid" data-image-align="'+alignment+'" data-caption-placement="'+(overlay?'overlay':'below')+'" style="grid-template-columns:repeat('+columns+',minmax(0,1fr))">'+chosen.map(({figure,index,asset,ratio})=>{
  const media=imageMediaAttribute(page,'figure-'+index)
  const photoBox=overlay&&fit==='contain'&&Number.isFinite(ratio)&&ratio>0?' style="--ln-picture-width:calc(100cqh * '+ratio+')"':''
  const placeholder=previewFigureColor(page,index)
  const proof=asset?.kind==='evidence-graphic-v1'
  const alt=proof?(asset.presentation==='levels'?'主要高程对照':'高程差示意'):figure.description??visibleCaption(figure,page.finalVisual)
  const image=asset
   ?'<img src="'+asset.dataUrl+'" alt="'+esc(alt)+'" style="object-fit:'+fit+(proof&&page.visualWeight==='composition-weight-v1'?';object-position:center center':'')+'"'+media+'>'
   :placeholder?'<span data-image-placeholder aria-hidden="true" style="background-color:'+placeholder+'"></span>'
    :page.finalVisual?'<i class="ln-missing" hidden></i>':'<div class="ln-missing">'+(figure.generated?'此图待生图':'缺少已核对的项目图片')+'</div>'
  return '<figure data-figure-index="'+index+'"'+photoBox+'>'+image+(proof?'':asset||placeholder?figureCaption(figure,page.item,page.finalVisual):'')+'</figure>'
 }).join('')+'</div>'
}
// Range semantics are accepted only from two explicitly named, corresponding source series.
export function rangeChartGeometry(page,spec=page?.nativeLayout){
 const c=page?.item?.chart, item=page?.item, slots=spec?.layout?.slots?.filter(x=>x.role==='chart')??[]
 const manual=spec?.manual,slot=slots[0], cats=c?.categories, [low,high]=c?.series??[]
 if(!page?.finalVisual||page.protectedLayout||page.contentMappingSource||!spec?.platformStructuredDefault
  ||spec.platformReportLayout!=='data'||spec.resourceRefs?.length||manual?.layoutId||Object.keys(manual?.theme??{}).length
  ||item.table||item.figure||item.figures?.length||item.illustration||item.illustrations?.length||item.diagram||item.timeline
  ||slots.length!==1||slot.style?.padding||c?.type!=='bar'||c.series?.length!==2||!Array.isArray(cats)||cats.length<2||cats.length>4
  ||typeof low?.name!=='string'||!low.name.endsWith('下限')||typeof high?.name!=='string'||high.name!==low.name.slice(0,-2)+'上限'
  ||typeof c.title!=='string'||!c.title.trim()||[...c.title].length>44||/[\r\n]/u.test(c.title)
  ||typeof c.unit!=='string'||!c.unit.trim()||[...c.unit].length>8||/[\r\n]/u.test(c.unit)
  ||new Set(cats).size!==cats.length||cats.some(label=>typeof label!=='string'||!label.trim()||[...label].length>8||/[\r\n]/u.test(label))
  ||!Array.isArray(low.values)||!Array.isArray(high.values)||low.values.length!==cats.length||high.values.length!==cats.length
  ||!Array.isArray(item.evidenceIndexes)||new Set(item.evidenceIndexes.filter(x=>Number.isInteger(x)&&x>=0)).size<2)return null
 const rows=cats.map((label,i)=>({label,low:low.values[i],high:high.values[i]}))
 if(rows.some(r=>!Number.isFinite(r.low)||!Number.isFinite(r.high)||r.low<0||r.low>=r.high||String(r.low).length>10||String(r.high).length>10))return null
 const W=Math.floor(slot.rect.w*spec.canvas.width),H=Math.floor(slot.rect.h*spec.canvas.height)
 if(!Number.isFinite(W)||!Number.isFinite(H)||W<940||W>2300||H<290+Math.max(0,cats.length-2)*40||H>800)return null
 const start=Math.min(...rows.map(r=>r.low)),end=Math.max(...rows.map(r=>r.high))
 const scale=(end-start)/4,mag=10**Math.floor(Math.log10(scale)),steps=([1,2,2.5,5,10].find(v=>v>=scale/mag)??10)*mag
 const from=Math.max(0,(Math.floor(start/steps)-1)*steps),to=(Math.ceil(end/steps)+1)*steps
 const close=(n)=>Number(n.toPrecision(12))
 const domain=[Math.min(close(from),start),Math.max(close(to),end)]
 if(!domain.every(Number.isFinite)||domain[0]>=domain[1])return null
 const overlapLow=Math.max(...rows.map(r=>r.low)),overlapHigh=Math.min(...rows.map(r=>r.high))
 const count=Math.round((to-from)/steps)
 if(!Number.isSafeInteger(count)||count<2||count>9)return null
 const ticks=Array.from({length:count+1},(_,i)=>close(from+i*steps))
 return {W,H,rows,domain,ticks,overlap:overlapHigh>overlapLow?[overlapLow,overlapHigh]:null,title:c.title,unit:c.unit}
}
export const CHART_RANGE='range-chart-v1'
export function renderRangeChart(page,spec=page?.nativeLayout){
 const g=rangeChartGeometry(page,spec);if(!g)return null
 const {W,H,rows,domain,ticks,overlap,title,unit}=g, dark=color(spec.theme?.ink),accent=color(spec.theme?.accent),muted=color(spec.theme?.muted)
 const widthOf=s=>[...s].reduce((n,c)=>n+(/[\u0020-\u007e]/u.test(c)?0.56:1),0)
 const titleLines=[];let line='';for(const ch of title){if(widthOf(line+ch)*26>W-38&&line){titleLines.push(line);line=''}line+=ch}if(line)titleLines.push(line)
 const longestValue=Math.max(...rows.map(r=>widthOf(r.low+'–'+r.high)));const left=Math.max(135,Math.ceil(Math.max(...rows.map(r=>widthOf(r.label)))*22+20)),right=W-Math.max(160,Math.ceil(longestValue*23+28));
 const top=35+titleLines.length*32,bottom=H-66,px=n=>Number(n.toFixed(2)),x=value=>px(left+(value-domain[0])/(domain[1]-domain[0])*(right-left))
 const text=(x,y,content,font=22,options='')=>'<text x="'+x+'" y="'+y+'" font-size="'+font+'" '+options+'>'+esc(content)+'</text>'
 const unitAssumed=page.chartRangeUnitAssumed===true, unitLabel=unitAssumed?'暂按'+unit+'，原表单位待核':'单位：'+unit
 const overlapLabel=overlap?'共同区间：'+overlap.join('–')+(unitAssumed?'（单位待核）':' '+unit):'没有共同区间（端点接触不计）'
 const bands=overlap?'<rect data-range-overlap="true" x="'+x(overlap[0])+'" y="'+top+'" width="'+px(x(overlap[1])-x(overlap[0]))+'" height="'+(bottom-top)+'" fill="'+accent+'" opacity=".13"/>':''
 const spacing=Math.max(48,Math.ceil(Math.max(...ticks.map(v=>widthOf(String(v))))*19+12));let last=-1e6;
 const axis=ticks.map((n,i)=>{const at=x(n),show=i===0||i===ticks.length-1||(at-last>=spacing&&right-at>=spacing);if(show)last=at;return '<line x1="'+at+'" x2="'+at+'" y1="'+top+'" y2="'+bottom+'" stroke="'+muted+'" stroke-opacity=".22"/>'+(show?text(at,bottom+24,n,19,'fill="'+muted+'" text-anchor="middle"'):'')}).join('');
 const rowMarkup=rows.map((r,i)=>{const y=px(top+(bottom-top)*(i+.5)/rows.length);return '<g data-range-row="'+i+'">'+text(0,y+8,r.label,22,'font-weight="600"')+'<line x1="'+x(r.low)+'" x2="'+x(r.high)+'" y1="'+y+'" y2="'+y+'" stroke="'+accent+'" stroke-width="8" stroke-linecap="round"/><circle cx="'+x(r.low)+'" cy="'+y+'" r="6" fill="'+accent+'"/><circle cx="'+x(r.high)+'" cy="'+y+'" r="6" fill="'+accent+'"/>'+text(right+16,y+8,r.low+'–'+r.high,23,'font-weight="650"')+'</g>'}).join('');
 const aria=title+'；'+unitLabel+'；'+rows.map(r=>r.label+' '+r.low+'–'+r.high).join('，')+'；'+overlapLabel;
 return '<div class="ln-chart-content" data-chart-type="range" data-chart-presentation="'+CHART_RANGE+'"><svg viewBox="0 0 '+W+' '+H+'" width="100%" height="100%" style="display:block;font-family:var(--ln-font);font-variant-numeric:tabular-nums" role="img" aria-label="'+esc(aria)+'" fill="'+dark+'">'+titleLines.map((s,i)=>text(0,36+i*32,s,26,'font-weight="650"')).join('')+bands+axis+'<line x1="'+left+'" x2="'+right+'" y1="'+bottom+'" y2="'+bottom+'" stroke="'+muted+'" stroke-width="1.5"/>'+rowMarkup+text(0,H-10,overlapLabel,21,'fill="'+dark+'" font-weight="650"')+text(W-5,H-10,unitLabel,20,'fill="'+muted+'" text-anchor="end"')+'</svg></div>'
}
export const CHART_COMPARISON='chart-comparison-v1'
export function comparisonChartGeometry(page,spec=page?.nativeLayout){
 const item=page?.item,c=item?.chart,slots=spec?.layout?.slots?.filter(x=>x.role==='chart')??[]
 const manual=spec?.manual,slot=slots[0],n=c?.categories?.length,[series]=c?.series??[]
 const intent=item?.pageIntent
 // Allow short comparisons only when this page is explicitly explaining a comparison.
 const shortComparison=n>=3&&n<=4&&intent?.relationship==='comparison'&&['data','balanced'].includes(intent.visualPriority)
 if(!page?.finalVisual||page.protectedLayout||page.contentMappingSource||!spec?.platformStructuredDefault||
  spec.platformReportLayout!=='data'||spec.resourceRefs?.length||manual?.layoutId||Object.keys(manual?.theme??{}).length||
  item.table||item.figure||item.figures?.length||item.illustration||item.illustrations?.length||item.diagram||item.timeline||
  slots.length!==1||slot.style?.padding||c?.type!=='bar'||c.series.length!==1||!n||n>12||n<5&&!shortComparison||
  typeof c.unit!=='string'||!c.unit.trim()||[...c.unit].length>10||series.values?.length!==n||
  c.categories.some(x=>typeof x!=='string'||![...x.trim()].length||[...x].length>6||/[\r\n]/u.test(x))||
  series.values.some(x=>!Number.isFinite(x)||x<0||String(x).length>8)||Math.max(...series.values)<.01)return null
 const caption=c.title??series.name
 if(typeof caption!=='string'||![...caption.trim()].length||[...caption].length>36||/[\r\n]/u.test(caption))return null
 const box=slot.rect,W=Math.floor(box.w*spec.canvas.width),H=Math.floor(box.h*spec.canvas.height)
 if(!Number.isFinite(W)||!Number.isFinite(H)||W>2300||H>800||H<300||W<940||(W-110)/n<110)return null
 return {W,H,c,caption,series}
}
export function projectComparisonPresentation(page,display){
 if(display==='range')return rangeChartGeometry(page)?CHART_RANGE:null
 if(display===undefined)return comparisonChartGeometry(page)?CHART_COMPARISON:null
 return null
}
function printableComparisonChart(page,spec){
 const g=comparisonChartGeometry(page,spec);if(!g)return null
 const {W,H,c,caption,series}=g,left=80,right=W-30,top=66,bottom=H-36,height=bottom-top,step=(right-left)/c.categories.length
 const raw=Math.max(...series.values)/4,magnitude=10**Math.floor(Math.log10(raw)),nice=([1,2,2.5,5,10].find(x=>x>=raw/magnitude)??10)*magnitude
 const steps=Math.ceil(Math.max(...series.values)/nice),upper=steps*nice
 const px=n=>String(Number(n.toFixed(3)))
 const fmt=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4,useGrouping:false})
 const dark=color(spec.theme.ink),accent=color(spec.theme.accent),muted=color(spec.theme.muted)
 const grid=Array.from({length:steps+1},(_,i)=>{
  const y=bottom-height*i/steps
  return `<line x1="${left}" x2="${right}" y1="${px(y)}" y2="${px(y)}" stroke="${muted}" stroke-opacity="${i?'.18':'.64'}" stroke-width="${i?1:2}"/><text x="${left-13}" y="${px(y+6)}" fill="${muted}" text-anchor="end" font-size="19">${fmt.format(i*nice)}</text>`
 }).join('')
 const values=series.values.map((value,i)=>{
  const x=left+(i+.5)*step,h=height*value/upper,y=bottom-h,bw=Math.min(56,step*.48)
  return `<rect data-comparison-bar="${i}" x="${px(x-bw/2)}" y="${px(y)}" width="${px(bw)}" height="${px(h)}" rx="${px(Math.min(3,h/2))}" fill="${accent}"/><text data-comparison-value="${i}" x="${px(x)}" y="${px(y-8)}" text-anchor="middle" fill="${dark}" font-size="23" font-weight="600">${esc(value)}</text><text data-comparison-category="${i}" x="${px(x)}" y="${bottom+31}" text-anchor="middle" fill="${dark}" font-size="22">${esc(c.categories[i])}</text>`
 }).join('')
 return `<div class="ln-chart-content" data-chart-type="bar" data-chart-presentation="${CHART_COMPARISON}"><svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;font-family:var(--ln-font);font-variant-numeric:tabular-nums" role="img" aria-label="${esc(caption+'，单位'+c.unit+'；'+c.categories.map((s,i)=>s+' '+series.values[i]).join('，'))}"><text x="0" y="25" fill="${dark}" font-size="25" font-weight="600">${esc(caption)}</text><text x="${right}" y="25" fill="${muted}" font-size="21" text-anchor="end">单位：${esc(c.unit)}</text>${grid}${values}</svg></div>`
}
function chartContent(chart,finalVisual,platformStructuredDefault){
 if(finalVisual&&(chart.categories.length<4||chart.series.length<=3)){
  if(platformStructuredDefault&&chart.series.length===1){
   const [series]=chart.series
   const label=esc(series.name)+(chart.unit?'（'+esc(chart.unit)+'）':'')
   const caption=chart.title&&chart.title!==series.name?`<h3>${esc(chart.title)}</h3><span>${label}</span>`:`<h3>${label}</h3>`
   const pairs=chart.categories.map((category,i)=>`<div><dt>${esc(category)}</dt><dd><span>${esc(series.values[i])}</span></dd></div>`).join('')
   return `<figure class="ln-chart-readings" data-content-presentation="reading-groups"><figcaption>${caption}</figcaption><dl>${pairs}</dl></figure>`
  }
  const groups=chart.categories.map((label,index)=>[label,...chart.series.map(s=>s.values[index])])
  const columns=['',...chart.series.map(s=>chart.unit?`${s.name}（${chart.unit}）`:s.name)]
  return `${chart.title?`<h3>${esc(chart.title)}</h3>`:''}${renderReadingGroups(groups,columns,{numeric:true})}`
 }
 const values=chart.series.flatMap(s=>s.values),low=Math.min(0,...values),high=Math.max(0,...values),span=high-low||1,zero=(0-low)/span*100
 const percent=value=>(value-low)/span*100
 const title=chart.title?`<h3>${esc(chart.title)}</h3>`:''
 const line=chart.type==='line'?`<div class="ln-chart-css-line" aria-hidden="true"><i class="ln-chart-axis" style="top:${94-zero*.88}%"></i>${chart.series.map((series,index)=>{
  const seriesColor=['var(--ln-accent)','#317b6a','#9a5a3a','#6c478c'][index]
  const xy=series.values.map((value,i)=>[3+i/Math.max(1,chart.categories.length-1)*94,94-percent(value)*.88])
  return xy.map(([x,y],i)=>{
   const dot=`<i class="ln-chart-dot" style="left:${x}%;top:${y}%;--series-color:${seriesColor}"></i>`
   if(!i)return dot
   const [a,b]=xy[i-1],dx=x-a,dy=(y-b)*.4
   return `<i class="ln-chart-segment" style="left:${a}%;top:${b}%;width:${Math.hypot(dx,dy)}%;transform:rotate(${Math.atan2(dy,dx)}rad);--series-color:${seriesColor}"></i>`+dot
  }).join('')
 }).join('')}</div>`:''
 return `<div class="ln-chart-content" data-chart-type="${chart.type==='line'?'line':'bar'}">${title}${chart.unit?`<p class="ln-chart-unit">单位：${esc(chart.unit)}</p>`:''}${line}<table class="ln-chart-data"><thead><tr><th scope="col">分类</th>${chart.series.map(s=>`<th scope="col">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${chart.categories.map((category,i)=>`<tr><th scope="row">${esc(category)}</th>${chart.series.map((series,j)=>{
  const value=series.values[i],position=percent(value)
  return `<td data-chart-series="${j}"><span>${esc(value)}</span>${chart.type==='bar'?`<div class="ln-chart-track" aria-hidden="true"><span class="ln-chart-zero" style="left:${zero}%"></span><span class="ln-chart-bar" style="left:${Math.min(zero,position)}%;width:${Math.abs(position-zero)}%"></span></div>`:''}</td>`
 }).join('')}</tr>`).join('')}</tbody></table></div>`
}
export function structuredTimelineMarkup(timeline){
 const events=timeline?.events
 const valid=(value,max)=>typeof value==='string'&&!!value.trim()&&[...value].length<=max
 if(!Array.isArray(events)||events.length<3||events.length>6||!events.every(e=>valid(e?.label,34)&&(!e.description||valid(e.description,90))))return null
 const cols=events.length>=5?3:events.length===3?3:2
 return '<ol data-structured-timeline style="display:grid;list-style:none;grid-template-columns:repeat('+cols+',minmax(0,1fr));grid-auto-rows:1fr;gap:.42em;margin:0;padding:0;height:100%;color:var(--ln-ink)">'+events.map((event,i)=>
  '<li data-timeline-event="'+i+'" style="box-sizing:border-box;min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center;padding:.48em .68em;border-left:.16em solid var(--ln-accent);background:color-mix(in srgb,var(--ln-accent) 8%,var(--ln-bg));overflow-wrap:anywhere">'+
  '<strong style="color:var(--ln-accent);font-size:1.1em">'+esc(event.label)+'</strong>'+
  (event.description?'<p style="margin:.27em 0 0;font-size:.78em;line-height:1.22">'+esc(event.description)+'</p>':'')+'</li>').join('')+'</ol>'
}
function timelineContent(timeline){return `<section class="ln-timeline-content">${timeline.title?`<h3>${esc(timeline.title)}</h3>`:''}<ol>${timeline.events.map((event,i)=>`<li data-timeline-event="${i}"><strong>${esc(event.label)}</strong>${event.description?`<p>${esc(event.description)}</p>`:''}</li>`).join('')}</ol></section>`}
function flowColumns(diagram){
 const columns=[]
 const remaining=new Set(diagram.nodes.map(node=>node.id))
 while(remaining.size&&columns.length<5){
  const group=[...remaining].filter(id=>!diagram.edges.some(edge=>edge.to===id&&remaining.has(edge.from)))
  if(!group.length)return null
  columns.push(group)
  for(const id of group)remaining.delete(id)
 }
 return remaining.size||columns.length<2?null:columns
}
// Route in normalized coordinates; all candidate corridors run between node boxes.
export function layoutDiagram(diagram,{clearance=1,maxNodeHeight=32,ranked=false}={}){
 const vertical=diagram.direction==='vertical',n=diagram.nodes.length
 const columns=ranked&&!vertical?flowColumns(diagram):null
 const cols=columns?.length??(vertical?Math.ceil(n/4):Math.min(4,n))
 const rows=columns?Math.max(...columns.map(group=>group.length)):Math.ceil(n/cols)
 const w=Math.min(ranked?29:26,76/cols),h=Math.min(maxNodeHeight,70/rows),margin=clearance
 const positions=columns?new Map(columns.flatMap((group,col)=>group.map((id,row)=>[id,[(col+.5)/cols*100,(row+.5)/group.length*100]]))):null
 const nodes=diagram.nodes.map((node,i)=>{
  const [x,y]=positions?.get(node.id)??[(i%cols+.5)/cols*100,(Math.floor(i/cols)+.5)/rows*100]
  return {...node,x,y,w,h}
 })
 const byId=new Map(nodes.map(node=>[node.id,node]))
 const xs=[margin,...Array.from({length:cols-1},(_,i)=>(i+1)*100/cols),100-margin]
 const ys=[margin,...Array.from({length:rows-1},(_,i)=>(i+1)*100/rows),100-margin]
 const point=(x,y)=>({x,y}),same=(a,b)=>a.x===b.x&&a.y===b.y
 const ports=node=>[[point(node.x-w/2,node.y),point(node.x-w/2-margin,node.y)],
  [point(node.x+w/2,node.y),point(node.x+w/2+margin,node.y)],
  [point(node.x,node.y-h/2),point(node.x,node.y-h/2-margin)],
  [point(node.x,node.y+h/2),point(node.x,node.y+h/2+margin)]]
 const clear=(a,b)=>nodes.every(node=>Math.max(a.x,b.x)<=node.x-w/2||Math.min(a.x,b.x)>=node.x+w/2||
  Math.max(a.y,b.y)<=node.y-h/2||Math.min(a.y,b.y)>=node.y+h/2)
 const edges=[],used=new Set()
 const complex=ranked&&diagram.edges.length>=5
 const segments=path=>path.slice(1).map((end,index)=>({start:path[index],end}))
 function interactionCost(a,b){
  const x1=Math.min(a.start.x,a.end.x),x2=Math.max(a.start.x,a.end.x)
  const y1=Math.min(a.start.y,a.end.y),y2=Math.max(a.start.y,a.end.y)
  const u1=Math.min(b.start.x,b.end.x),u2=Math.max(b.start.x,b.end.x)
  const v1=Math.min(b.start.y,b.end.y),v2=Math.max(b.start.y,b.end.y)
  if(x1===x2&&u1===u2)return Math.abs(x1-u1)<1.1&&Math.min(y2,v2)>Math.max(y1,v1)?180:0
  if(y1===y2&&v1===v2)return Math.abs(y1-v1)<1.1&&Math.min(x2,u2)>Math.max(x1,u1)?180:0
  return x1===x2?Number(u1<x1&&x1<u2&&y1<v1&&v1<y2)*12:Number(x1<u1&&u1<x2&&v1<y1&&y1<v2)*12
 }
 const key=path=>[JSON.stringify(path),JSON.stringify(path.slice().reverse())].sort()[0]
 const compact=points=>{
  const path=[]
  for(const p of points){
   const a=path.at(-2),b=path.at(-1)
   if(b&&same(b,p))continue
   if(a&&((a.x===b.x&&b.x===p.x)||(a.y===b.y&&b.y===p.y))){
    // Reject U-turns; do not treat the same lane with extra points as a new route.
    if((b.x-a.x)*(p.x-b.x)+(b.y-a.y)*(p.y-b.y)<0)return null
    path.pop()
   }
   path.push(p)
  }
  return path
 }
 for(const edge of diagram.edges){
  const a=byId.get(edge.from),b=byId.get(edge.to)
  if(!a||!b)continue
  let best,bestScore=Infinity
  const otherSegments=complex?edges.filter(route=>route.from!==edge.from).flatMap(route=>segments(route.path)):[]
  for(const [start,outerStart] of ports(a))for(const [end,outerEnd] of ports(b)){
   const candidates=[]
   if(outerStart.x===outerEnd.x||outerStart.y===outerEnd.y)candidates.push([])
   const offsets=complex?[-1.8,0,1.8]:[0]
   const lanes=values=>values.flatMap(value=>offsets.map(delta=>value+delta).filter(v=>v>=margin&&v<=100-margin))
   const xChoices=lanes([...xs,outerStart.x,outerEnd.x]),yChoices=lanes([...ys,outerStart.y,outerEnd.y])
   for(const x of xChoices)candidates.push([point(x,outerStart.y),point(x,outerEnd.y)])
   for(const y of yChoices)candidates.push([point(outerStart.x,y),point(outerEnd.x,y)])
   for(const x of xs)for(const y of ys){
    candidates.push([point(x,outerStart.y),point(x,y),point(outerEnd.x,y)])
    candidates.push([point(outerStart.x,y),point(x,y),point(x,outerEnd.y)])
   }
   for(const lane of candidates){
    const path=compact([start,outerStart,...lane,outerEnd,end])
    if(!path||!path.slice(1).every((p,i)=>clear(path[i],p)))continue
    const signature=key(path)
    const length=path.slice(1).reduce((sum,p,i)=>sum+Math.abs(p.x-path[i].x)+Math.abs(p.y-path[i].y),0)
    const interactions=otherSegments.length?segments(path).reduce((sum,segment)=>sum+otherSegments.reduce((cost,other)=>cost+interactionCost(segment,other),0),0):0
    const score=length+path.length*.5+(used.has(signature)?400:0)+interactions
    if(score<bestScore){best=path;bestScore=score}
   }
  }
  // All grid cells have external lanes. A missing route is a fit error, not lost data.
  if(!best)throw invalid('关系图需要可避开节点的连线，请调整图的方向或拆分页。')
  used.add(key(best))
  edges.push({...edge,path:best,source:a,target:b})
 }
 return {nodes,edges}
}
function diagramContent(diagram){
 const {nodes,edges}=layoutDiagram(diagram)
 const connections=edges.map(edge=>{
  const {path}=edge,end=path.at(-1),before=path.at(-2),angle=Math.atan2(end.y-before.y,end.x-before.x),arrow=1.8
  const left={x:end.x-arrow*Math.cos(angle-.5),y:end.y-arrow*Math.sin(angle-.5)},right={x:end.x-arrow*Math.cos(angle+.5),y:end.y-arrow*Math.sin(angle+.5)}
  const key=esc(edge.from+':'+edge.to),title=esc(edge.source.label+' → '+edge.target.label+(edge.label?'：'+edge.label:''))
  return `<g data-diagram-edge="${key}"><title>${title}</title><path d="M${path.map(p=>p.x+','+p.y).join(' L')} M${left.x},${left.y} L${end.x},${end.y} L${right.x},${right.y}" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/></g>`
 }).join('')
 const labels=edges.filter(edge=>edge.label)
 const legend=labels.length?`<ul class="ln-diagram-legend" data-diagram-legend aria-label="连线说明">${labels.map(edge=>`<li data-diagram-relation="${esc(edge.from+':'+edge.to)}"><strong>${esc(edge.source.label)} → ${esc(edge.target.label)}</strong><span>${esc(edge.label)}</span></li>`).join('')}</ul>`:''
 return `<section class="ln-diagram-content">${diagram.title?`<h3>${esc(diagram.title)}</h3>`:''}<div class="ln-diagram-canvas"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${esc(diagram.title??'关系图')}">${connections}</svg>${nodes.map(node=>`<div class="ln-diagram-node" data-diagram-node="${esc(node.id)}" style="left:${node.x-node.w/2}%;top:${node.y-node.h/2}%;width:${node.w}%;height:${node.h}%">${esc(node.label)}</div>`).join('')}</div>${legend}</section>`
}
function generatedImageMarkup(asset,title,finalVisual,media){
 return asset?.promptId&&asset?.provider&&asset?.model&&dataImage(asset.dataUrl)
  ?`<img src="${asset.dataUrl}" alt="${esc(title)}"${media}>${finalVisual?'':`<figcaption>${esc(title)} · 生图示意</figcaption>`}`
  :finalVisual?'<i class="ln-missing" hidden></i>':'<div class="ln-missing">此图待生图</div>'
}
export function hasLogicGraphic(page){
 const asset=page.nativeAssets?.generated?.diagram
 return asset?.presentation==='elk-logic-diagram-v1'&&['elkjs','wrapped-chain'].includes(asset.engine)
  &&/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(asset.dataUrl??'')
}
export function hasFullGraphic(page,kind){
 const asset=page.nativeAssets?.generated?.[kind]
 return !!(asset?.presentation===FULL_GRAPHIC_PRESENTATION&&asset.promptId&&asset.provider&&asset.model&&dataImage(asset.dataUrl))
}
export function pendingWorkflowGraphics(page){
 return ['diagram','timeline'].some(kind=>page.item[kind]&&!hasFullGraphic(page,kind)&&!(kind==='diagram'&&hasLogicGraphic(page)))
}
export function generatedDiagram(page,kind){
 const title=page.item[kind]?.title||(kind==='timeline'?'时间轴':'流程图'),media=imageMediaAttribute(page,kind)
 if(kind==='diagram'&&hasLogicGraphic(page))return `<figure class="ln-generated"><img class="ln-logic-diagram"${page.logicInkAlignment==='top'?' style="object-position:center top"':''} alt="${esc(title)}" src="${page.nativeAssets.generated.diagram.dataUrl}"${media}></figure>`
 const asset=hasFullGraphic(page,kind)?page.nativeAssets.generated[kind]:undefined
 return `<figure class="ln-generated" data-model-graphic="${kind}">${generatedImageMarkup(asset,title,true,media)}</figure>`
}
export function renderCompositionPage(page,spec){
 if(spec?.renderer!==RENDERER_V2||spec.layout?.kind!=='composition')throw new Error('LAYOUT_RENDERER_INCOMPATIBLE')
 assertCompositionCoverage(spec.layout,page.item)
 const {theme:t,layout}=spec,item=page.item,W=number(spec.canvas.width,240,7680,1600),H=number(spec.canvas.height,240,7680,900)
 const vars=`--ln-bg:${color(t.background)};--ln-ink:${color(t.ink)};--ln-accent:${color(t.accent)};--ln-muted:${color(t.muted)};--ln-font:${t.fontFamily==='serif'?'"Noto Serif CJK SC",SimSun,serif':'"Noto Sans CJK SC","Microsoft YaHei",sans-serif'};aspect-ratio:${W}/${H}`
 const slots=layout.slots.filter(slot=>!page.finalVisual||slot.role!=='source').map(slot=>{
  const r=slot.rect,s=slot.style??{},defaultSize=slot.role==='title'?t.titleSize:slot.role==='source'?t.captionSize:t.bodySize,fs=number(s.fontSize??defaultSize,16,320)
  const foreground=s.color??(slot.role==='title'?t.accent:slot.role==='source'?t.muted:t.ink)
  const pos=`left:${number(r.x,0,1)*100}%;top:${number(r.y,0,1)*100}%;width:${number(r.w,0,1)*100}%;height:${number(r.h,0,1)*100}%;font-size:${fs/W*100}cqw;line-height:${number(s.lineHeight??(slot.role==='title'?1.2:t.lineHeight),1,2)}${s.letterSpacing!==undefined?`;letter-spacing:${number(s.letterSpacing,-4,48)/W*100}cqw`:''}${s.fontFamily?`;font-family:${s.fontFamily==='calligraphic-fallback'?`'AR PL UKai CN','KaiTi',serif`:s.fontFamily==='serif'?`'Noto Serif CJK SC',serif`:`'Noto Sans CJK SC',sans-serif`}`:''};z-index:${number(slot.layer,0,20)};color:${color(foreground)};text-align:${['left','center','right'].includes(s.align)?s.align:'left'};justify-content:${s.verticalAlign==='middle'?'center':s.verticalAlign==='bottom'?'flex-end':'flex-start'}${s.fontWeight?`;font-weight:${number(s.fontWeight,400,700)}`:''}${s.background?`;background:${color(s.background)}`:''}${s.borderWidth?`;border:${number(s.borderWidth,0,6)/W*100}cqw solid ${color(s.borderColor??t.muted)}`:''}${s.padding?`;padding:${number(s.padding,0,40)/W*100}cqw`:''}`
  let content=''
  if(slot.role==='title')content=presentationTitle(item,page.hierarchyNumber)
  if(slot.role==='text'){const b=item.textBlocks.find(b=>b.key===slot.binding);const value=renderTextBlock(b,s.emphasisColor??foreground);content=s.presentationVersion===1&&s.textMarker==='disc'?`<ul class="ln-text-list" data-presentation-origin="derived-style"><li data-text-block="${esc(b.key)}">${value}</li></ul>`:`<p data-text-block="${esc(b.key)}">${value}</p>`}
  if(slot.role==='claim')content=select(item.paragraphs,slot).map(text=>`<p>${spec.platformReportLayout===FORMAL_DECISION_PAIR&&!nativeFigures(item).length?renderFormalDecisionParagraph(text,esc):page.finalVisual?alignedCopy(text,item,{includeReference:true}):esc(text)}</p>`).join('')
  if(slot.role==='body')content=s.bodyPresentationVersion===1&&s.bodyPresentation==='labeled-paragraph'?select(item.points,slot).map(editorialBody).join(''):`<ul${s.columns?` style="columns:${number(s.columns,1,3)};column-gap:1.2em"`:''}>${select(item.points,slot).map(text=>`<li>${page.finalVisual?alignedCopy(text,item):esc(text)}</li>`).join('')}</ul>`
  if(slot.role==='image')content=renderFigureContent(page,slot,spec)
  if(slot.role==='table'&&page.finalVisual&&page.chronologySequenceVersion===2&&decisionRoadmapMarkup(item.table))content='<style>'+decisionRoadmapCss+'</style>'+decisionRoadmapMarkup(item.table)
  else if(slot.role==='table')content=item.table?(page.finalVisual?renderPresentationTable:renderStructuredTable)(item.table,{className:[page.qualitativeComparisonVersion===1?'ln-choice-matrix':'',s.tableDensity==='compact'?'ln-table-compact':'',s.tableGrid?'ln-table-grid':''].filter(Boolean).join(' '),columnWidths:s.tableColumnWidths,continuationCards:page.visualWeight==='composition-continuation-cards-v1',chronologySequence:page.chronologySequenceVersion===1,measuredComparisonMatrix:page.measuredComparisonMatrixVersion===1,preserveStructure:isQualitativePresentationTable(item)||page.qualitativeComparisonVersion===1}):'<div class="ln-missing">缺少表格内容</div>'
  if(slot.role==='chart')content=item.chart?(page.chartPresentation===CHART_COMPARISON?printableComparisonChart(page,spec):page.chartPresentation===CHART_RANGE?renderRangeChart(page,spec):null)??chartContent(item.chart,page.finalVisual,spec.platformStructuredDefault):'<div class="ln-missing">缺少图表内容</div>'
  if(slot.role==='timeline')content=item.timeline?(page.finalVisual?(page.visualWeight==='composition-weight-v1'?structuredTimelineMarkup(item.timeline):null)??generatedDiagram(page,'timeline'):timelineContent(item.timeline)):'<div class="ln-missing">缺少时间轴内容</div>'
  if(slot.role==='diagram')content=item.diagram?(page.finalVisual?generatedDiagram(page,'diagram'):diagramContent(item.diagram)):'<div class="ln-missing">缺少关系图内容</div>'
  if(slot.role==='source')content=`<span>${esc(page.chapterTitle)}${!page.finalVisual&&item.evidenceIndexes?.length?' · 资料 '+esc(item.evidenceIndexes.map(i=>`[${i+1}]`).join(' ')):''}</span>`
  return `<div class="ln-slot ln-${esc(slot.role)}" data-layout-slot="${esc(slot.role)}" data-layout-slot-id="${esc(slot.id)}" data-kind="composition" style="${pos}"><div class="ln-slot-content">${content}</div></div>`
 }).join('')
 return `<article class="layout-native-page ln-composition workflow-visual-page" id="${esc(page.id)}" data-native-page="${esc(page.id)}" data-visual-page="${esc(page.id)}" data-layout="${esc(layout.id)}"${spec.platformReportLayout?' data-report-layout="'+esc(spec.platformReportLayout)+'"':''} data-renderer="${RENDERER_V2}" data-canvas-width="${W}" data-canvas-height="${H}" style="${esc(vars)}">${slots}</article>`
}
