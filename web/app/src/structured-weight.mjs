import {hasVisualMedia,structuredTimelineMarkup} from './layout-library/composition-render.mjs';
const marker='composition-weight-v1';
const invalid=()=>{throw Object.assign(new Error('这项图面调整与当前输出或版式不匹配；既有成果未改变。'),{statusCode:409,code:'VISUAL_WEIGHT_REVISION_STALE'});};
function eligible(page){
 const slots=page.nativeLayout?.layout?.slots??[];
 if(slots.some(s=>s.role==='timeline'&&s.rect.w>=.65&&s.rect.h>=.28)&&structuredTimelineMarkup(page.item.timeline))return true;
 const evidence=page.nativeAssets?.evidenceGraphics;
 return !!(evidence&&Object.values(evidence).some(x=>x.kind==='evidence-graphic-v1')&&slots.some(s=>s.role==='image'&&s.rect.w>=.35&&s.rect.h>=.7)&&hasVisualMedia(page,'figure-0'));
}
const tableMarker='composition-table-priority-v1';
const same=(a,b)=>Math.abs(a-b)<1e-6;
const overlap=(a,b)=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1e-6&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1e-6;
function prioritizeTable(page){
 const layout=page.nativeLayout,item=page.item,b=layout?.layout;
 if(!layout?.platformStructuredDefault||b?.kind!=='composition'||layout?.resourceRefs?.length||layout?.manual?.layoutId||
    Object.keys(layout?.manual?.theme??{}).length||page.visualWeight||item?.figure||item?.figures?.length||item?.diagram||item?.timeline||item?.chart)return null;
 const table=item?.table,briefs=item?.illustrations??(item?.illustration?[item.illustration]:[]);
 if(!Array.isArray(table?.rows)||table.rows.length<4||table.rows.length>8||!Array.isArray(table.columns)||table.columns.length!==4||
    table.rows.some(r=>!Array.isArray(r)||r.length!==4||r.some(c=>typeof c!=='string'||!c.trim()))||
    briefs.length!==1||briefs[0].kind!=='example'||!hasVisualMedia(page,'figure-0'))return null;
 const slots=b.slots,find=role=>slots.filter(s=>s.role===role);
 const [t]=find('table'),[i]=find('image');
 if(find('table').length!==1||find('image').length!==1||!t||!i)return null;
 const ir=i.rect,tr=t.rect,left=ir.x,right=tr.x+tr.w,span=right-left,gap=tr.x-ir.x-ir.w;
 if(![left,right,span,gap].every(Number.isFinite)||left<0||right>1||gap<.018||gap>.04||span<.82||tr.w<span*.53||tr.w>span*.66||ir.h<.32||tr.h<.32||
    !same(ir.y+ir.h,tr.y+tr.h))return null;
 const tw=span*.735, iw=span-tw-gap;
 if(iw<.18||iw>.25)return null;
 const rt={...tr,x:left,w:tw},ri={...ir,x:left+tw+gap,w:iw,y:ir.y+.02,h:.244};
 if(overlap(rt,ri)||slots.some(s=>s!==i&&s!==t&&(overlap(rt,s.rect)||overlap(ri,s.rect))))return null;
 return {...page,visualWeight:tableMarker,nativeLayout:{...layout,layout:{...b,slots:slots.map(s=>s===t?{...s,rect:rt}:s===i?{...s,rect:ri}:s)}}};
}


const continuationMarker='composition-continuation-cards-v1';
function spreadSparseContinuation(page){
 const l=page.nativeLayout,table=page.item?.table,c=page.tableContinuation;
 if(page.visualWeight||!c||!Number.isInteger(c.rowStart)||!Number.isInteger(c.rowEnd)||c.rowStart<0||!c.sourcePageId||
    l?.renderer!=='pre-design-native-html-v2.0'||!l?.platformStructuredDefault||l.layout?.kind!=='composition'||
    l.resourceRefs?.length||l.manual?.layoutId||Object.keys(l.manual?.theme??{}).length||
    !Array.isArray(table?.rows)||!(table.rows.length===3||table.rows.length===4)||c.rowEnd-c.rowStart!==table.rows.length||
    table.columns?.length!==3||table.headerMerges?.length||table.merges?.length||
    table.rows.some(row=>!Array.isArray(row)||row.length!==3||row.some(v=>typeof v!=='string'||[...v].length>48))||
    page.item.paragraphs?.length||page.item.points?.length||page.item.textBlocks?.length)return null;
 const slots=l.layout.slots,area=slots.filter(s=>s.role==='table');
 if(area.length!==1||!slots.every(x=>['title','table','source'].includes(x.role))||
    area[0].rect.w<.82||area[0].rect.h<.56)return null;
 return {...page,visualWeight:continuationMarker};
}
export function reflowVisualWeights(source,body,currentRevision){
 const list=body.weightPageIds,ids=new Set(list);
 if(!source||source.id!==body.baseVisualId||currentRevision!==body.expectedBindingRevision||currentRevision!==source.layoutBindingRevision||
    ids.size!==list.length||!ids.size||ids.size>8)invalid();
 const found=source.pages.filter(p=>ids.has(p.id));
 if(found.length!==ids.size)invalid();
 const planned=new Map();
 for(const p of found){
  const next=spreadSparseContinuation(p)??prioritizeTable(p)??(!p.visualWeight&&eligible(p)?{...p,visualWeight:marker}:null);
  if(!next)invalid();
  planned.set(p.id,next);
 }
 return source.pages.map(p=>planned.get(p.id)??p);
}

// The renderer originally created these appendix pages only after measured
// overflow on a mixed page. On a layout-only revision, the lead still must
// carry a real visual; the appendix is still checked for readable overflow.
export function requiredVisualsForWeightRevision(source,pages,ids){
 const a=new Map(source.pages.map(p=>[p.id,p])),b=new Map(pages.map(p=>[p.id,p]));
 return [...new Set(ids.map(id=>{
  const before=a.get(id),after=b.get(id),c=before?.tableContinuation;
  if(after?.visualWeight!==continuationMarker)return id;
  const parent=a.get(c?.sourcePageId);
  const related=source.pages.filter(p=>p.tableContinuation?.sourcePageId===c?.sourcePageId);
  if(!parent||b.get(parent.id)!==parent||!c||related.length!==c.parts||related.length<2||related.length>8||
     !parent.item?.evidenceIndexes?.length||before.item!==after.item||before.nativeLayout!==after.nativeLayout||
     !parent.nativeLayout?.layout?.slots?.some(slot=>['image','diagram','chart','timeline'].includes(slot.role))||
     !related.every((p,i)=>p.number===parent.number+i+1&&p.tableContinuation.part===i+1&&
       p.tableContinuation.parts===related.length&&p.tableContinuation.rowStart===(i?related[i-1].tableContinuation.rowEnd:0)&&
       p.tableContinuation.rowEnd>p.tableContinuation.rowStart&&
       p.item?.table?.rows?.length===p.tableContinuation.rowEnd-p.tableContinuation.rowStart&&
       JSON.stringify(p.item.evidenceIndexes)===JSON.stringify(parent.item.evidenceIndexes)))return id;
  return parent.id;
 }))];
}

