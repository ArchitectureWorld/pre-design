import {renderNativePage,renderNativeDocument,NATIVE_CSS,VISUAL_CONTENT_VERSION} from './layout-library/render.mjs'
import {renderWorkflowItem,conciseChapterHeading} from './workflow-content.mjs'
import {generatedDiagram,pendingWorkflowGraphics} from './layout-library/composition-render.mjs'
import {publicSurfaceText,projectPublicVisualPage} from './workflow-public-copy.mjs'
import {researchScopeNote} from './workflow-research-delivery.mjs'
import {isQualitativePresentationTable} from './layout-library/table-structure.mjs'
import {reportCoverSubtitle} from './workflow-opening-copy.mjs'
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const PUBLIC_COPY_VERSION='report-public-copy-v1'
function usesPublicCopy(version){return version===PUBLIC_COPY_VERSION}
function reportTitle(value,version){return usesPublicCopy(version)?publicSurfaceText(value,{field:'title'}):value}
export const VISUAL_THEME=Object.freeze({id:'pre-design-report-v1',name:'前期策划 · 蓝灰',aspectRatio:'16:9',accent:'#4869b8',ink:'#24364c',background:'#f7f9fc',fontFamily:'system-ui, Microsoft YaHei, sans-serif'})
export const VISUAL_CSS=NATIVE_CSS+`.workflow-visual-page{box-sizing:border-box;position:relative;aspect-ratio:16/9;background:#f7f9fc;color:#24364c;padding:4% 5%;display:flex;flex-direction:column;gap:20px;overflow:auto;font-family:system-ui,"Microsoft YaHei",sans-serif;border-top:6px solid #4869b8}.workflow-visual-page *{box-sizing:border-box}.workflow-visual-header{display:flex;justify-content:space-between;gap:24px;font-size:12px;color:#66768c;border-bottom:1px solid #cdd7e6;padding-bottom:12px}.workflow-visual-content{flex:1;min-height:0;overflow:auto}.workflow-visual-content h3{font-size:clamp(21px,2.2vw,34px);line-height:1.35;margin:8px 0 22px;color:#24364c}.workflow-visual-content p,.workflow-visual-content li{font-size:clamp(12px,1.2vw,18px);line-height:1.7;overflow-wrap:anywhere}.workflow-visual-content ul,.workflow-visual-content ol{padding-left:1.4em}.workflow-visual-page[data-layout=columns] .workflow-visual-content ul{columns:2;column-gap:44px}.workflow-visual-page[data-layout=columns] li{break-inside:avoid}.workflow-visual-page[data-layout=focus] .workflow-visual-content{border-left:5px solid #4869b8;padding-left:24px}.workflow-visual-page[data-layout=focus] h3{color:#4869b8}.workflow-visual-content .ln-generated{height:65%;min-height:80px}@media print{.workflow-visual-page{break-after:page;aspect-ratio:auto;min-height:180mm;overflow:visible}.workflow-visual-content{overflow:visible}}`
export function visualPageMarkup(page,{imageAnnotations=false,publicCopyVersion}={}){
 if(usesPublicCopy(publicCopyVersion))page=projectPublicVisualPage(page)
 if(page.nativeLayout)return renderNativePage({...page,finalVisual:true,imageAnnotations})
 const single=page.itemCount===1,title=page.displayTitle??(single&&!page.item.presentation?page.sectionTitle:page.item.title)
 const graphics=['diagram','timeline'].filter(kind=>page.item[kind]).map(kind=>generatedDiagram({...page,imageAnnotations},kind)).join('')
 return `<article class="workflow-visual-page" data-visual-page="${escape(page.id)}" data-layout="${escape(page.layout)}"><header class="workflow-visual-header"><span>${escape(page.chapterTitle)}${single?'':' / '+escape(page.sectionTitle)}</span><span>PRE—DESIGN</span></header><div class="workflow-visual-content">${renderWorkflowItem({...page.item,title:[page.hierarchyNumber,title].filter(Boolean).join('　')},3,{visualOutput:true})}${graphics}</div></article>`
}
// Only the validated V3 renderer emits this exact decorative image markup.
function hasLegacyBodySvg(html){
 const body=html.replace(/<img class="ln-logic-diagram" alt="[^"<>]*" src="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+">/g,'').replace(/<img class="ln-native-prototype" aria-hidden="true" alt="" src="data:image\/svg\+xml;charset=utf-8,[^"<>]*">/g,'')
 return /<svg\b|<img\b[^>]*\bsrc\s*=\s*["']?data:image\/svg\+xml/i.test(body)
}
export const OPENING_LAYOUT_VERSION='balanced-contents-v1'
function currentQualitativeTableCache(deck){
 const ids=deck.pages.filter(page=>isQualitativePresentationTable(page.item)).map(page=>page.id)
 if(!ids.length)return true
 const html=deck.renderedHtml??'',matches=[...html.matchAll(/\bdata-visual-page="([^"]+)"/g)]
 const fragments=new Map(matches.map((match,index)=>[match[1],html.slice(match.index,matches[index+1]?.index)]))
 return ids.every(id=>/<table\b[^>]*\bdata-qualitative-table-version="1"/.test(fragments.get(id)??''))
}
function contentsBatchSizes(entries,version){
 const compact=version===OPENING_LAYOUT_VERSION&&entries.every(({title})=>/^[\p{Script=Han}A-Za-z0-9 、，·（）—-]{1,13}$/u.test(title))
 const cap=compact?10:8, total=entries.length
 if(!total)return []
 const count=Math.ceil(total/cap)
 if(version!==OPENING_LAYOUT_VERSION||count===1||total%cap!==1)return Array.from({length:count},(_,i)=>Math.min(cap,total-i*cap))
 const base=Math.floor(total/count),extra=total%count
 return Array.from({length:count},(_,i)=>base+(i<extra?1:0))
}
export function reportOpeningPages(deck){
 const editorial=deck.editorial,first=deck.pages[0],scopeNote=researchScopeNote(deck.researchScope)
 if((!editorial&&!scopeNote)||!first?.nativeLayout)return []
 const entries=(editorial?.chapters??[]).flatMap(chapter=>{
  const page=deck.pages.find(page=>(page.chapterId??page.blockId?.split('-')[1])===chapter.id&&page.item.pageRole!=='transition')
  if(!page)return []
  return [{pageId:page.id,...(page.hierarchyChapterNumber?{number:page.hierarchyChapterNumber}:{}),title:reportTitle(conciseChapterHeading(chapter.heading)?chapter.heading:page.chapterTitle||chapter.heading,deck.publicCopyVersion)}]
 })
 const contents=[]
 let i=0
 for(const size of contentsBatchSizes(entries,deck.openingLayoutVersion)){
  const title=i?'目录（续）':'目录'
  contents.push({id:'report-contents-'+(contents.length+1),nativeLayout:first.nativeLayout,opening:{title,entries:entries.slice(i,i+size).map((entry,index)=>({...entry,number:entry.number??String(i+index+1).padStart(2,'0')}))}})
  i+=size
 }
 return [{id:'report-cover',nativeLayout:first.nativeLayout,opening:{title:reportTitle(editorial?.title??deck.projectName,deck.publicCopyVersion),subtitle:reportCoverSubtitle({subtitle:editorial?.subtitle&&reportTitle(editorial.subtitle,deck.publicCopyVersion),scopeNote,version:deck.openingCopyVersion})}},...contents]
}
export function renderVisualDeck(deck){
 const scopeNote=researchScopeNote(deck.researchScope),deliveryLabel=scopeNote?'阶段成果':'汇报成果'
 const unverifiedGraphics=deck.pages.some(pendingWorkflowGraphics)
 if(deck.renderedHtml?.includes('data-visual-presentation="'+VISUAL_CONTENT_VERSION+'"')&&!unverifiedGraphics&&currentQualitativeTableCache(deck)&&!/data-verified-(?:edge|node)=|data-timeline-event=|ln-evidence-backdrop/.test(deck.renderedHtml)&&!hasLegacyBodySvg(deck.renderedHtml))return deck.renderedHtml
 if(deck.pages.every(p=>p.nativeLayout))return renderNativeDocument([...reportOpeningPages(deck),...(usesPublicCopy(deck.publicCopyVersion)?deck.pages.map(projectPublicVisualPage):deck.pages)],{title:reportTitle(deck.editorial?.title??deck.projectName+" · "+deliveryLabel+" V"+deck.version,deck.publicCopyVersion),visualOutput:true})
 const counts=new Map();for(const page of deck.pages)counts.set(page.blockId,(counts.get(page.blockId)??0)+1)
 const pages=deck.pages.map(page=>({...page,itemCount:counts.get(page.blockId)}))
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(reportTitle(deck.projectName,deck.publicCopyVersion))} · ${deliveryLabel} V${deck.version}</title><style>body{margin:0;background:#dfe6ef;padding:24px}.deck{max-width:1440px;margin:auto}.workflow-visual-page{margin:0 0 24px;box-shadow:0 8px 30px #33415517}${VISUAL_CSS}@page{size:A4 landscape;margin:8mm}@media print{body{padding:0;background:white}.workflow-visual-page{margin:0;box-shadow:none}}</style></head><body><main class="deck" data-visual-presentation="${VISUAL_CONTENT_VERSION}">${scopeNote?'<header data-research-completion="partial">'+escape(scopeNote)+'</header>':''}${pages.map(page=>visualPageMarkup(page,{publicCopyVersion:deck.publicCopyVersion})).join('')}</main></body></html>`
}
