// Fallback only for explicitly measured, unbound native presentation pages.
import {fitMeasuredNativeOverflow} from './workflow-measured-fit.mjs'
const supported=p=>{
 const l=p?.nativeLayout;
 return l?.platformStructuredDefault&&!l.resourceRefs?.length&&!l.manual?.layoutId&&
  !Object.keys(l.manual?.theme??{}).length&&!p.protectedLayout&&!p.contentMappingSource&&!p.illustrationPlan
}
const realVisual=i=>Boolean(i.figure||i.figures?.length||i.chart||i.diagram||i.timeline||i.illustration||i.illustrations?.length)
const configBound=(c,p)=>Boolean(c.global||Object.keys(c.globalOverrides??{}).length||c.local?.[p.id]||c.manual?.[p.id]||c.contentMappings?.[p.id])
export function splitMeasuredMixedTable(page,issue,taken,hasBinding=false) {
 const item=page?.item,table=item?.table;
 if(hasBinding||!supported(page)||!item||!realVisual(item)||item.caseStudy||page.tableContinuation||page.tablePart||
    !Array.isArray(table?.rows)||table.rows.length<2||table.rows.length>24||table.merges?.length||table.headerMerges?.length||
    issue?.pageId!==page.id||issue.code!=='overflow'||issue.slot!=='table'||issue.slotId||issue.binding||
    !['scrollHeight','clientHeight','scrollWidth','clientWidth'].every(key=>Number.isFinite(issue[key]))||
    issue.clientHeight<=0||issue.scrollHeight<=issue.clientHeight+2||issue.scrollWidth>issue.clientWidth+2)return null;
 const bound=table.rows.length>5?4:5,total=Math.ceil(table.rows.length/bound);
 const ids=Array.from({length:total},(_,i)=>page.id+'-table-part-'+(i+1));
 if(ids.some(id=>taken.has(id)))return null;
 const {table:_ignored,...lead}=item;
 const {nativeAssets:_assets,figureTonePlan:_tone,reuseGenerated:_cached,...context}=page;
 const continuations=ids.map((id,index)=>{
  const rowStart=index*bound,rowEnd=Math.min(rowStart+bound,table.rows.length)
  return {...context,id,tableContinuation:{sourcePageId:page.id,part:index+1,parts:total,rowStart,rowEnd},
    item:{id:item.id,title:item.title+(total===1?'（对照表）':'（对照表 '+(index+1)+'/'+total+'）'),paragraphs:[],points:[],
      evidenceIndexes:item.evidenceIndexes,table:{...table,rows:table.rows.slice(rowStart,rowEnd)}}}
 })
 return [{...page,item:lead},...continuations]
}
export function repairMeasuredPresentation(pages,error,config,compile,reflow){
 const all=error?.pageIssues;
 if(!Array.isArray(all)||!all.length||all.some(x=>x.code!=='overflow'))throw error;
 const ids=new Set(pages.map(p=>p.id));
 if(ids.size!==pages.length||all.some(x=>!ids.has(x.pageId)))throw error;
 let didSplit=false;
 const next=pages.flatMap(page=>{
  const issues=all.filter(i=>i.pageId===page.id);
  if(!issues.length)return [page];
  const layout=page.nativeLayout;
  if(!layout||layout.resourceRefs?.length||layout.manual?.layoutId||Object.keys(layout.manual?.theme??{}).length)throw error;
  const fitted=fitMeasuredNativeOverflow(page,issues);
  if(fitted)return [fitted];
  const split=issues.length===1?splitMeasuredMixedTable(page,issues[0],ids,configBound(config,page)):null;
  if(split){
    const updated=compile(split,config);
    if(updated.length!==split.length||updated.some((p,i)=>p.id!==split[i].id)||
        !updated[0].nativeLayout?.layout?.slots?.some(slot=>['image','chart','diagram','timeline'].includes(slot.role))||
        updated.slice(1).some(p=>!p.nativeLayout?.layout?.slots?.some(slot=>slot.role==='table')))
      throw error;
    const [lead,...tableParts]=updated;
    // The mixed page was already measured as too dense. Its new image-only lead
    // can fall back to a legacy layout with a short, fixed prose band.
    // Reflow that lead from the retained content and source image, not the table parts.
    if(!lead.nativeLayout.platformReportLayout){
     const stacked=reflow(lead);
     if(stacked.platformReportLayout!=='scene-wide-copy'||stacked.resourceRefs?.length||
        !stacked.layout?.slots?.some(slot=>slot.role==='image')||
        (lead.item.paragraphs?.length&&!stacked.layout.slots.some(slot=>slot.role==='claim'))||
        (lead.item.points?.length&&!stacked.layout.slots.some(slot=>slot.role==='body')))throw error;
     updated[0]={...lead,nativeLayout:stacked};
    }
    for(const part of tableParts)ids.add(part.id);
    didSplit=true;
    return updated;
  }
  const stacked=reflow(page);
  if(!['scene-wide-copy','data-side-image'].includes(stacked.platformReportLayout))throw error;
  return [{...page,nativeLayout:stacked}];
 });
 return didSplit?next.map((page,i)=>page.number===i+1?page:{...page,number:i+1}):next;
}
