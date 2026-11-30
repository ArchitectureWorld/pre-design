import {renderNativePage,renderNativeDocument,NATIVE_CSS,VISUAL_CONTENT_VERSION} from './layout-library/render.mjs'
import {renderWorkflowItem,conciseChapterHeading} from './workflow-content.mjs'
import {generatedDiagram,pendingWorkflowGraphics} from './layout-library/composition-render.mjs'
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const VISUAL_THEME=Object.freeze({id:'pre-design-report-v1',name:'前期策划 · 蓝灰',aspectRatio:'16:9',accent:'#4869b8',ink:'#24364c',background:'#f7f9fc',fontFamily:'system-ui, Microsoft YaHei, sans-serif'})
export const VISUAL_CSS=NATIVE_CSS+`.workflow-visual-page{box-sizing:border-box;position:relative;aspect-ratio:16/9;background:#f7f9fc;color:#24364c;padding:4% 5%;display:flex;flex-direction:column;gap:20px;overflow:auto;font-family:system-ui,"Microsoft YaHei",sans-serif;border-top:6px solid #4869b8}.workflow-visual-page *{box-sizing:border-box}.workflow-visual-header{display:flex;justify-content:space-between;gap:24px;font-size:12px;color:#66768c;border-bottom:1px solid #cdd7e6;padding-bottom:12px}.workflow-visual-content{flex:1;min-height:0;overflow:auto}.workflow-visual-content h3{font-size:clamp(21px,2.2vw,34px);line-height:1.35;margin:8px 0 22px;color:#24364c}.workflow-visual-content p,.workflow-visual-content li{font-size:clamp(12px,1.2vw,18px);line-height:1.7;overflow-wrap:anywhere}.workflow-visual-content ul,.workflow-visual-content ol{padding-left:1.4em}.workflow-visual-page[data-layout=columns] .workflow-visual-content ul{columns:2;column-gap:44px}.workflow-visual-page[data-layout=columns] li{break-inside:avoid}.workflow-visual-page[data-layout=focus] .workflow-visual-content{border-left:5px solid #4869b8;padding-left:24px}.workflow-visual-page[data-layout=focus] h3{color:#4869b8}.workflow-visual-content .ln-generated{height:65%;min-height:80px}@media print{.workflow-visual-page{break-after:page;aspect-ratio:auto;min-height:180mm;overflow:visible}.workflow-visual-content{overflow:visible}}`
export function visualPageMarkup(page,{imageAnnotations=false}={}){
 if(page.nativeLayout)return renderNativePage({...page,finalVisual:true,imageAnnotations})
 const single=page.itemCount===1,title=page.displayTitle??(single&&!page.item.presentation?page.sectionTitle:page.item.title)
 const graphics=['diagram','timeline'].filter(kind=>page.item[kind]).map(kind=>generatedDiagram({...page,imageAnnotations},kind)).join('')
 return `<article class="workflow-visual-page" data-visual-page="${escape(page.id)}" data-layout="${escape(page.layout)}"><header class="workflow-visual-header"><span>${escape(page.chapterTitle)}${single?'':' / '+escape(page.sectionTitle)}</span><span>PRE—DESIGN</span></header><div class="workflow-visual-content">${renderWorkflowItem({...page.item,title},3,{visualOutput:true})}${graphics}</div></article>`
}
// Only the validated V3 renderer emits this exact decorative image markup.
function hasLegacyBodySvg(html){
 const body=html.replace(/<img class="ln-logic-diagram" alt="[^"<>]*" src="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+">/g,'').replace(/<img class="ln-native-prototype" aria-hidden="true" alt="" src="data:image\/svg\+xml;charset=utf-8,[^"<>]*">/g,'')
 return /<svg\b|<img\b[^>]*\bsrc\s*=\s*["']?data:image\/svg\+xml/i.test(body)
}
export function reportOpeningPages(deck){
 const editorial=deck.editorial,first=deck.pages[0]
 if(!editorial||!first?.nativeLayout)return []
 const entries=editorial.chapters.flatMap(chapter=>{
  const page=deck.pages.find(page=>(page.chapterId??page.blockId?.split('-')[1])===chapter.id&&page.item.pageRole!=='transition')
  if(!page)return []
  return [{pageId:page.id,title:conciseChapterHeading(chapter.heading)?chapter.heading:page.chapterTitle||chapter.heading}]
 })
 const contents=[]
 for(let i=0;i<entries.length;i+=8){
  const title=i?'目录（续）':'目录'
  contents.push({id:'report-contents-'+(contents.length+1),nativeLayout:first.nativeLayout,opening:{title,entries:entries.slice(i,i+8).map((entry,index)=>({...entry,number:String(i+index+1).padStart(2,'0')}))}})
 }
 return [{id:'report-cover',nativeLayout:first.nativeLayout,opening:{title:editorial.title,subtitle:editorial.subtitle}},...contents]
}
export function renderVisualDeck(deck){
 const unverifiedGraphics=deck.pages.some(pendingWorkflowGraphics)
 if(deck.renderedHtml?.includes('data-visual-presentation="'+VISUAL_CONTENT_VERSION+'"')&&!unverifiedGraphics&&!/data-verified-(?:edge|node)=|data-timeline-event=|ln-evidence-backdrop/.test(deck.renderedHtml)&&!hasLegacyBodySvg(deck.renderedHtml))return deck.renderedHtml
 if(deck.pages.every(p=>p.nativeLayout))return renderNativeDocument([...reportOpeningPages(deck),...deck.pages],{title:deck.editorial?.title??deck.projectName+" · 汇报成果 V"+deck.version,visualOutput:true})
 const counts=new Map();for(const page of deck.pages)counts.set(page.blockId,(counts.get(page.blockId)??0)+1)
 const pages=deck.pages.map(page=>({...page,itemCount:counts.get(page.blockId)}))
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(deck.projectName)} · 汇报成果 V${deck.version}</title><style>body{margin:0;background:#dfe6ef;padding:24px}.deck{max-width:1440px;margin:auto}.workflow-visual-page{margin:0 0 24px;box-shadow:0 8px 30px #33415517}${VISUAL_CSS}@page{size:A4 landscape;margin:8mm}@media print{body{padding:0;background:white}.workflow-visual-page{margin:0;box-shadow:none}}</style></head><body><main class="deck" data-visual-presentation="${VISUAL_CONTENT_VERSION}">${pages.map(visualPageMarkup).join('')}</main></body></html>`
}
