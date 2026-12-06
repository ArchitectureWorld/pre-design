import {createLogicGraphic,logicCanvasFit} from './workflow-visual-vector.mjs'
import {mediaTheme} from './workflow-visual-theme.mjs'

const error=message=>Object.assign(new Error(message),{statusCode:409,code:'WORKFLOW_LOGIC_FIT_UNAVAILABLE'})
function recordedScale(asset,width,height){
 if(asset?.presentation!=='elk-logic-diagram-v1'||asset.engine!=='elkjs'||typeof asset.dataUrl!=='string'
  ||!/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(asset.dataUrl)||asset.dataUrl.length>2_000_000)return 0
 const svg=Buffer.from(asset.dataUrl.split(',')[1],'base64').toString()
 const m=svg.match(/<svg [^>]*?viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/)
 return m&&+m[1]>0&&+m[2]>0?Math.min(width/+m[1],height/+m[2]):0
}

// Existing untampered side-by-side table and logic graphic; no manual template is rewritten.
function inlineTableFigureFit(page){
 const layout=page?.nativeLayout,manual=layout?.manual
 if(!page?.item?.table||layout?.renderer!=='pre-design-native-html-v2.0'||
   layout.layout?.kind!=='composition'||layout.resourceRefs?.length||
   (manual&&Object.keys(manual).some(k=>k!=='theme'||Object.keys(manual.theme??{}).length)))return
 const slots=layout.layout.slots,diagram=slots?.filter(s=>s.role==='diagram'),table=slots?.filter(s=>s.role==='table')
 if(diagram?.length!==1||table?.length!==1)return
 const a=table[0].rect,b=diagram[0].rect,c=layout.canvas
 if(b.x<a.x+a.w-.001||Math.abs(a.y-b.y)>.01||
    ![b.w,b.h,c?.width,c?.height].every(x=>Number.isFinite(x)&&x>0))return
 return {width:c.width*b.w,height:c.height*b.h,allowDirectionChange:true}
}
const svgOf=asset=>Buffer.from(asset.dataUrl.split(',')[1],'base64').toString()
const relationIds=asset=>[...svgOf(asset).matchAll(/data-relation="([^"]+)"/g)].map(m=>m[1]).sort().join('|')
export async function fitExistingLogicPages(source,request,bindingRevision){
 const ids=request.fitLogicPageIds
 if(!Array.isArray(ids)||!ids.length||ids.length>8||new Set(ids).size!==ids.length
  ||request.expectedBindingRevision!==bindingRevision||source.layoutBindingRevision!==bindingRevision)
  throw error('版式配置已经改变，请刷新后重试。')
 const byId=new Map(source.pages.map(page=>[page.id,page]))
 const replacements=new Map()
 for(const id of ids){
  const page=byId.get(id),supplement=inlineTableFigureFit(page),options=supplement??logicCanvasFit(page?.nativeLayout),old=page?.nativeAssets?.generated?.diagram
  if(!page?.item?.diagram||!options||page.diagramApproach==='illustrated')throw error('该页不是可自动优化的关系图。')
  const {width,height}=options,from=recordedScale(old,width,height)
  if(!from)throw error('无法确认已发布的关系图。')
  const next=await createLogicGraphic(page.item.diagram,mediaTheme(page.nativeLayout),undefined,options,supplement?{preserveNumbers:true}:undefined)
  if(supplement&&(relationIds(old)!==relationIds(next)||recordedScale(next,width,height)*24<16))throw error('表图并列修订不得缺少原连线，且须保证可读字号。')
  const to=recordedScale(next,width,height)
  if(to<=from*1.15||next.sha256===old.sha256)throw error('该页没有足够的字号提升，维持已发布版式。')
  replacements.set(id,{...page,...(supplement?{logicInkAlignment:'top'}:{}),nativeAssets:{...page.nativeAssets,generated:{...page.nativeAssets.generated,diagram:next}}})
 }
 return source.pages.map(page=>replacements.get(page.id)??page)
}
