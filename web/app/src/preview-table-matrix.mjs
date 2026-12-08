import {canFitMeasuredComparisonMatrix} from './layout-library/table-structure.mjs'

const LEGACY='pre-design-native-html-v1.0'
const COMPOSITION='pre-design-native-html-v2.0'
function eligible(page,issue,config,fitted){
 const l=page.nativeLayout,i=page.item,table=l?.layout?.slots?.filter(s=>s.role==='table');
 const native=l?.renderer===COMPOSITION&&l.platformStructuredDefault===true&&l.layout?.kind==='composition'
 const trustedLegacy=l?.renderer===LEGACY&&l.layout?.kind==='table'&&fitted?.has(page.id)
 return (native||trustedLegacy)&&
  table?.length===1&&!table[0].binding&&!table[0].style?.tableColumnWidths&&
  !l.resourceRefs?.length&&!Object.keys(l.manual??{}).some(k=>k!=='theme')&&!Object.keys(l.manual?.theme??{}).length&&
  !config.global&&!Object.keys(config.globalOverrides??{}).length&&!config.local?.[page.id]&&!config.manual?.[page.id]&&
  !config.contentMappings?.[page.id]&&!config.mediaStyle&&!page.protectedLayout&&!page.contentMappingSource&&
  !page.illustrationPlan&&!page.tablePart&&!page.tableContinuation&&!page.visualWeight&&!page.chronologySequenceVersion&&
  !page.qualitativeComparisonVersion&&!page.measuredComparisonMatrixVersion&&!Object.keys(page.nativeAssets??{}).length&&
  !i?.presentation?.qualitativeBasis&&!i?.caseStudy&&!i?.figure&&!i?.figures?.length&&!i?.chart&&!i?.diagram&&
  !i?.timeline&&!i?.illustration&&!i?.illustrations?.length&&canFitMeasuredComparisonMatrix(i?.table)&&
  issue.pageId===page.id&&issue.code==='overflow'&&issue.slot==='table'&&!issue.binding&&
  (!issue.slotId||issue.slotId===table[0].id)&&
  [issue.clientHeight,issue.clientWidth,issue.scrollHeight,issue.scrollWidth].every(Number.isFinite)&&
  issue.clientHeight>0&&issue.clientWidth>0&&issue.scrollHeight>issue.clientHeight+2&&issue.scrollWidth<=issue.clientWidth+2;
}

// The caller invokes this only for a new source-only preview. Preserve the
// existing published layout/lineage; the browser must verify the entire new deck.
export async function fitMeasuredPreviewMatrix(pages,error,config,verify,{fitted,promoteLegacy}={}){
 const issues=error?.pageIssues;
 if(error?.code!=='LAYOUT_PAGE_UNFIT'||!issues?.length||
   issues.some(i=>i.code!=='overflow'||i.slot!=='table'))return null;
 const ids=new Set(issues.map(i=>i.pageId)),byPage=new Map(pages.map(p=>[p.id,p]));
 if(ids.size!==issues.length||byPage.size!==pages.length||
   issues.some(i=>!byPage.has(i.pageId)||!eligible(byPage.get(i.pageId),i,config,fitted)))return null;
 const selected=new Map();
 for(const id of ids){
  const page=byPage.get(id),legacy=page.nativeLayout.renderer===LEGACY;
  const layout=legacy?promoteLegacy?.(page):page.nativeLayout;
  if(!layout||layout.renderer!==COMPOSITION||!layout.platformStructuredDefault)return null;
  selected.set(id,{...page,nativeLayout:layout,measuredComparisonMatrixVersion:1});
 }
 const candidate=pages.map(page=>selected.get(page.id)??page);
 try{return {pages:candidate,qa:await verify(candidate)}}catch(next){
  if(next?.code==='LAYOUT_PAGE_UNFIT')return null;
  throw next;
 }
}
