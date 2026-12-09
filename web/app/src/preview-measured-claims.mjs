import {fitNativeTableClaimCapacity} from './preview-claim-capacity.mjs'
import {fitMeasuredSplitLeadGap} from './preview-table-pagination.mjs'
import {fitMeasuredPreviewMatrix} from './preview-table-matrix.mjs'
import {resolvePage} from './layout-library/contract.mjs'
const LEGACY='pre-design-native-html-v1.0';
const EPS=1e-5;
const isRect=r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k]))&&r.w>0&&r.h>0&&r.x>=0&&r.y>=0&&r.x+r.w<=1+EPS&&r.y+r.h<=1+EPS;
const clear=c=>c&&typeof c==='object'&&Object.keys(c).length===0;
export function measuredPreviewClaimFit(page, issue, config) {
 const {nativeLayout:l,item}=page;
 if(l?.renderer!==LEGACY||l.layout?.kind!=='table'||!Array.isArray(item?.table?.rows)||item.table.rows.length<2||
    item.table.merges?.length||item.table.headerMerges?.length||item.caseStudy||item.figure||item.figures?.length||item.illustration||item.illustrations?.length||item.timeline||item.diagram||item.chart||
    l.resourceRefs?.length||!clear(l.manual??{})&&!(Object.keys(l.manual??{}).length===1&&clear(l.manual.theme))||
    config.global||!clear(config.globalOverrides??{})||config.local?.[page.id]||config.manual?.[page.id]||config.contentMappings?.[page.id]||
    page.protectedLayout||page.contentMappingSource||page.illustrationPlan||Object.keys(page.nativeAssets??{}).length||
    issue.pageId!==page.id||issue.code!=='overflow'||issue.slot!=='claim'||issue.slotId||issue.binding||
    ![issue.clientHeight,issue.scrollHeight,issue.clientWidth,issue.scrollWidth].every(Number.isFinite)||
    issue.clientHeight<=0||issue.clientWidth<=0||issue.scrollHeight<=issue.clientHeight+2||issue.scrollWidth>issue.clientWidth+2)return null;
 const slots=l.layout.slots, roles=['title','claim','body','table','source'];
 if(!Array.isArray(slots)||slots.length!==roles.length||slots.some((s,i)=>s.role!==roles[i]||!isRect(s.rect)||
   s.binding||Math.abs(s.rect.x-slots[0].rect.x)>EPS||Math.abs(s.rect.w-slots[0].rect.w)>EPS||
   (i>0&&s.rect.y<slots[i-1].rect.y+slots[i-1].rect.h-EPS)))return null;
 const gain=slots[1].rect.h*(issue.scrollHeight-issue.clientHeight+6)/issue.clientHeight;
 if(gain>.13||slots[1].rect.h+gain>.24||slots[3].rect.h-gain<.30)return null;
 const resized=slots.map((s,i)=>i===1?{...s,rect:{...s.rect,h:s.rect.h+gain}}:
  i===2?{...s,rect:{...s.rect,y:s.rect.y+gain}}:i===3?{...s,rect:{...s.rect,y:s.rect.y+gain,h:s.rect.h-gain}}:s);
 if(!resized.every(s=>isRect(s.rect)))return null;
 return {...page,nativeLayout:{...l,layout:{...l.layout,slots:resized}}};
}

function measuredCompactClaimFit(page,issue,config,splitLead=false){
 const i=page.item,l=page.nativeLayout
 if(!Array.isArray(i?.table?.rows)||i.table.rows.length<2||i.table.merges?.length||i.table.headerMerges?.length||
    i.caseStudy||i.figure||i.figures?.length||i.illustration||i.illustrations?.length||i.timeline||i.diagram||i.chart||
    l?.renderer!==LEGACY||l.layout?.kind!=='table'||l.resourceRefs?.length||
    Object.keys(l.manual??{}).some(k=>k!=='theme')||!clear(l.manual?.theme??{})||
    config.global||!clear(config.globalOverrides??{})||config.local?.[page.id]||config.manual?.[page.id]||
    config.contentMappings?.[page.id]||config.mediaStyle||page.protectedLayout||page.contentMappingSource||
    page.illustrationPlan||(page.tablePart&&!splitLead)||Object.keys(page.nativeAssets??{}).length||
    issue.pageId!==page.id||issue.code!=='overflow'||issue.slot!=='claim'||issue.slotId||issue.binding||
    ![issue.clientHeight,issue.scrollHeight,issue.clientWidth,issue.scrollWidth].every(Number.isFinite)||
    issue.clientHeight<=0||issue.clientWidth<=0||issue.scrollHeight<=issue.clientHeight+2||issue.scrollWidth>issue.clientWidth+2)return null
 try{
  const nativeLayout=resolvePage({page,measuredCompactTable:true})
  return nativeLayout.platformStructuredDefault&&nativeLayout.theme.bodySize===l.theme.bodySize
   ?{...page,nativeLayout}:null
 }catch{return null}
}

// Only the platform's unbound, native composition may reallocate unused table
// capacity to a title. No content, typography or source slot changes.
export function measuredPreviewTitleFit(page,issue,config){
 const {item,nativeLayout:l}=page;
 if(l?.renderer!=='pre-design-native-html-v2.0'||l.platformStructuredDefault!==true||
    l.layout?.kind!=='composition'||l.canvas?.height!==900||
    !Array.isArray(item?.table?.rows)||item.table.rows.length<2||
    item.table.merges?.length||item.table.headerMerges?.length||
    item.caseStudy||item.figure||item.figures?.length||item.illustration||item.illustrations?.length||item.timeline||item.diagram||item.chart||
    l.resourceRefs?.length||Object.keys(l.manual??{}).some(k=>k!=='theme')||!clear(l.manual?.theme??{})||
    config.global||!clear(config.globalOverrides??{})||config.local?.[page.id]||config.manual?.[page.id]||
    config.contentMappings?.[page.id]||config.mediaStyle||page.protectedLayout||page.contentMappingSource||
    page.illustrationPlan||page.tablePart||Object.keys(page.nativeAssets??{}).length||
    issue.pageId!==page.id||issue.code!=='overflow'||issue.slot!=='title'||issue.slotId||issue.binding||
    ![issue.clientHeight,issue.scrollHeight,issue.clientWidth,issue.scrollWidth].every(Number.isFinite)||
    issue.clientHeight<=0||issue.clientWidth<=0||issue.scrollHeight<=issue.clientHeight+2||issue.scrollWidth>issue.clientWidth+2)return null;
 const rows=l.layout.slots,t=rows?.[0],table=rows?.at(-2),source=rows?.at(-1);
 if(!Array.isArray(rows)||rows.length<3||t?.role!=='title'||table?.role!=='table'||source?.role!=='source'||
    rows.slice(1,-2).some(s=>!['claim','body','text'].includes(s.role))||
    rows.some((s,i)=>!isRect(s.rect)||Math.abs(s.rect.x-t.rect.x)>EPS||Math.abs(s.rect.w-t.rect.w)>EPS||
     (i>0&&s.rect.y<rows[i-1].rect.y+rows[i-1].rect.h-EPS))||
    Math.abs(issue.clientHeight-t.rect.h*l.canvas.height)>3)return null;
 const gain=(issue.scrollHeight-issue.clientHeight+8)/l.canvas.height;
 if(gain>.07||t.rect.h+gain>.18||table.rect.h-gain<.30)return null;
 const slots=rows.map((s,i)=>s===source?s:i===0?{...s,rect:{...s.rect,h:s.rect.h+gain}}:
  {...s,rect:{...s.rect,y:s.rect.y+gain,h:s.rect.h-(s===table?gain:0)}});
 if(!slots.every(s=>isRect(s.rect)))return null;
 return {...page,nativeLayout:{...l,layout:{...l.layout,slots}}};
}

// Only promote a legacy table after the existing measured claim fit has
// already accepted its identity and binding. Reuse the native slot builder,
// but never shrink text to make the new rendering fit.
function promoteLegacyComparison(page){
 const bodySize=page.nativeLayout?.theme?.bodySize;
 if(!Number.isFinite(bodySize)||bodySize<24||bodySize>30)return null;
 try{
  const l=resolvePage({page,measuredCompactTable:true});
  const slots=l.layout?.slots;
  if(!l.platformStructuredDefault||!slots||l.theme.bodySize!==bodySize||
    !slots.some(s=>s.role==='table')||!slots.some(s=>s.role==='source')||
    slots.some(s=>['claim','body','text'].includes(s.role)&&s.style?.fontSize!==bodySize))return null;
  return {...l,layout:{...l.layout,slots:slots.map(s=>s.role==='table'?{
   ...s,style:{...s.style,fontSize:Math.max(bodySize,s.style?.fontSize??0)}
  }:s)}};
 }catch{return null}
}

// Carry fitting evidence in a private per-attempt set, never in stored authored pages.
export async function fitMixedSourcePreview(initial,error,config,compile,verify,splitTables,{verifyMatrix}={}) {
 let pages=initial;
 const fitted=new Set(), splitLeads=new Set();
 let lastFingerprint=null;
 for(let round=0;round<4;round++){
  const issues=error?.pageIssues;
  if(error?.code!=='LAYOUT_PAGE_UNFIT'||!Array.isArray(issues)||!issues.length||
    issues.some(i=>i.code!=='overflow'||!['claim','table','title'].includes(i.slot)))throw error;
  const index=new Map(pages.map(p=>[p.id,p]));
  if(index.size!==pages.length||issues.some(i=>!index.has(i.pageId)))throw error;
  const unique=new Set(issues.map(i=>i.pageId+'\0'+i.slot));if(unique.size!==issues.length)throw error;
  const key=JSON.stringify(issues.map(i=>[i.pageId,i.slot,i.clientHeight,i.scrollHeight,i.clientWidth,i.scrollWidth]).sort());
  if(key===lastFingerprint)throw error;lastFingerprint=key;
  if(verifyMatrix){
   const result=await fitMeasuredPreviewMatrix(pages,error,config,verifyMatrix,{fitted,promoteLegacy:promoteLegacyComparison});
   if(result)return result;
  }
  const tableOnly=issues.filter(i=>i.slot==='table');
  // For a page with both issues split the table first, then measure the new lead page again.
  const splitIds=new Set(tableOnly.map(i=>i.pageId));
  const replacements=new Map();
  for(const i of issues.filter(i=>i.slot==='title')){
   if(issues.some(other=>other.pageId===i.pageId&&other!==i))throw error;
   const page=measuredPreviewTitleFit(index.get(i.pageId),i,config);
   if(!page)throw error;
   replacements.set(i.pageId,page);
  }
  // A legacy table with simultaneous claim and grid overflow cannot use the
  // structured table splitter yet. First try the existing capacity-preserving
  // compact claim layout; let the browser remeasure its table before splitting.
  const remeasure=new Set();
  for(const i of issues.filter(i=>i.slot==='claim'&&splitIds.has(i.pageId))){
   const page=measuredCompactClaimFit(index.get(i.pageId),i,config);
   if(page){replacements.set(i.pageId,page);fitted.add(i.pageId);remeasure.add(i.pageId)}
  }
  for(const i of issues.filter(i=>i.slot==='claim'&&!splitIds.has(i.pageId))){
   const page=measuredPreviewClaimFit(index.get(i.pageId),i,config)??fitNativeTableClaimCapacity(index.get(i.pageId),i,config)??measuredCompactClaimFit(index.get(i.pageId),i,config,splitLeads.has(i.pageId))??
     (splitLeads.has(i.pageId)?fitMeasuredSplitLeadGap(index.get(i.pageId),i,config):
      (!index.get(i.pageId).tablePart?fitMeasuredSplitLeadGap(index.get(i.pageId),i,config,{allowUnpartitioned:true}):null));
   if(!page)throw error;
   replacements.set(i.pageId,page);fitted.add(i.pageId);
  }
  if(replacements.size)pages=pages.map(p=>replacements.get(p.id)??p);
  const readyToSplit=tableOnly.filter(i=>!remeasure.has(i.pageId));
  if(readyToSplit.length){
   pages=splitTables(pages,{code:error.code,pageIssues:readyToSplit,message:error.message},config,compile,fitted);
   // The lead is recompiled after splitting and may fall back to a short legacy claim slot.
   // Only parts produced by this measured attempt can use the split-lead fallback.
   for(const {pageId} of readyToSplit){
    const part=pages.find(page=>page.id===pageId)?.tablePart;
    if(part?.sourcePageId===pageId&&part.part===1&&part.rowStart===0)splitLeads.add(pageId);
   }
  }
  try{return {pages,qa:await verify(pages)}}catch(next){error=next}
 }
 throw error;
}
