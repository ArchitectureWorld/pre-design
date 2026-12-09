import {fitReviewedStageTableCompanions} from './reviewed-stage-table-companions.mjs'
const plain=v=>!v||typeof v==='object'&&!Array.isArray(v)&&!Object.keys(v).length
const text=x=>typeof x==='string'&&x.trim().length>0
const cleanIssue=i=>i?.code==='overflow'&&['claim','body','table'].includes(i.slot)&&!i.slotId&&!i.binding&&
 [i.clientHeight,i.scrollHeight,i.clientWidth,i.scrollWidth].every(Number.isFinite)&&
 i.clientHeight>0&&i.clientWidth>0&&i.scrollHeight>i.clientHeight+2&&i.scrollWidth<=i.clientWidth+2
const unbound=(p,c)=>!c.global&&plain(c.globalOverrides)&&!c.local?.[p.id]&&!c.manual?.[p.id]&&!c.contentMappings?.[p.id]&&!c.mediaStyle&&
 !p.protectedLayout&&!p.contentMappingSource&&!p.illustrationPlan&&!p.tablePart&&!p.stageNarrativePart&&plain(p.nativeAssets)
const narrative=p=>p?.item&&!p.item.table
function pagesFor(p,c){
 const i=p.item,l=p.nativeLayout,roles=['title','claim','body','source'];
 const v1=l?.renderer==='pre-design-native-html-v1.0'&&['points','columns','focus'].includes(l.layout?.kind)
 const v2=l?.renderer==='pre-design-native-html-v2.0'&&l.platformStructuredDefault===true&&l.platformReportLayout==='text'&&l.layout?.kind==='composition'
 if(!unbound(p,c)||(!v1&&!v2)||
    l.canvas?.height!==900||l.canvas?.width!==1600||l.resourceRefs?.length||
    Object.keys(l.manual??{}).some(k=>k!=='theme')||!plain(l.manual?.theme)||
    i.table||i.caseStudy||i.figure||i.figures?.length||i.chart||i.diagram||i.timeline||i.illustration||i.illustrations?.length||i.textBlocks?.length||
    !text(i.title)||!Array.isArray(i.evidenceIndexes)||!i.evidenceIndexes.length||
    !Array.isArray(i.paragraphs)||!i.paragraphs.every(text)||!Array.isArray(i.points)||!i.points.every(text))return null
 const slots=l.layout.slots;
 if(!Array.isArray(slots)||slots.length!==4||slots.some((s,n)=>s.role!==roles[n]||s.binding||
  !['x','y','w','h'].every(k=>Number.isFinite(s.rect?.[k]))||s.rect.x<0||s.rect.y<0||s.rect.w<=0||s.rect.h<=0||
  s.rect.x+s.rect.w>1.00001||s.rect.y+s.rect.h>1.00001||
  Math.abs(s.rect.x+s.rect.w-slots[0].rect.x-slots[0].rect.w)>.001||
  (v1&&l.layout.kind==='focus'&&s.role==='body'?s.rect.x<slots[0].rect.x||s.rect.x-slots[0].rect.x>.051:Math.abs(s.rect.x-slots[0].rect.x)>.001)))return null
 const [title,claim,body,source]=slots, fs=Math.max(l.theme?.bodySize??NaN,claim.style?.fontSize??0,body.style?.fontSize??0),
  lh=Math.max(l.theme?.lineHeight??NaN,claim.style?.lineHeight??0,body.style?.lineHeight??0);
 if(!Number.isFinite(fs)||fs<22||fs>44||!Number.isFinite(lh)||lh<1.2||lh>1.9||
    title.rect.y+title.rect.h>claim.rect.y+.001)return null
 const begin=claim.rect.y*900,end=source.rect.y*900-20,available=end-begin, gap=22;
 if(available<520||available>720)return null
 // Estimate conservatively; the real Chromium measurement remains mandatory.
 const w=claim.rect.w*1600, rows=(v,bullet)=>v.split(/\r?\n/u).reduce((n,line)=>n+Math.max(1,Math.ceil([...line].length*fs/(w-(bullet?2*fs:fs)))),0)
 const px=(v,bullet)=>rows(v,bullet)*fs*lh+(bullet?.55*fs:0)+5;
 const max=available-24,parts=[];
 let g={paragraphs:[],points:[],claim:0,body:0};
 const items=[...i.paragraphs.map(value=>({value,bullet:false})),...i.points.map(value=>({value,bullet:true}))];
 for(const {value,bullet} of items){
  const n=px(value,bullet)
  if(n>max-20)return null; // preserve a whole paragraph; never truncate
  const k=bullet?'body':'claim',field=bullet?'points':'paragraphs',different=bullet&&g.claim>0;
  if(g.claim+g.body+n+(different?gap:0)>max){parts.push(g);g={paragraphs:[],points:[],claim:0,body:0};}
  g[k]+=n;g[field].push(value);
 }
 if(g.claim+g.body)parts.push(g)
 if(!parts.length||parts.length>10)return null;
 return parts.map((x,n)=>{
  const hasClaim=x.paragraphs.length>0, hasBody=x.points.length>0, cg=hasClaim&&hasBody?gap:0;
  const hc=hasBody?(hasClaim?Math.min(available-cg-70,x.claim+18):0):available;
  const yBody=hasClaim?begin+hc+cg:begin;
  const at=(s,y,h)=>({...s,rect:{...s.rect,y:y/900,h:h/900}})
  const selected=[title,...(hasClaim?[at(claim,begin,hc)]:[]),...(hasBody?[at(body,yBody,end-yBody)]:[]),source];
  return {...p,id:n?p.id+'-narrative-'+(n+1):p.id,stageNarrativePart:{sourcePageId:p.id,part:n+1,parts:parts.length},
   layout:'points',nativeLayout:{...l,layout:{...l.layout,kind:v2?'composition':'points',slots:selected}},
   item:{...i,paragraphs:x.paragraphs,points:x.points}};
 });
}

export function fitReviewedStageNarrative(pages,error,config){
 if(error?.code!=='LAYOUT_PAGE_UNFIT'||!Array.isArray(error.pageIssues)||!error.pageIssues.length||error.pageIssues.length>16||
    !Array.isArray(pages)||!config)return null;
 const keys=new Set(pages.map(p=>p.id)),ids=new Set(),found=new Set();
 if(keys.size!==pages.length)return null
 for(const i of error.pageIssues){
  if(!keys.has(i.pageId)||!cleanIssue(i)||i.slot==='table')return null
  ids.add(i.pageId)
 }
 const result=[]
 for(const p of pages){
  if(!ids.has(p.id)){result.push(p);continue}
  const leaves=narrative(p)&&pagesFor(p,config)
  if(!leaves||leaves.slice(1).some(q=>keys.has(q.id)||found.has(q.id)))return null;
  for(const leaf of leaves)found.add(leaf.id);
  result.push(...leaves);
 }
 return result.map((p,n)=>({...p,number:n+1}));
}

export async function fitReviewedStageOverflow(pages,error,config,compile,verify){
 const original=pages;
 for(let round=0;round<3;round++){
  const issues=error?.pageIssues;
  if(error?.code!=='LAYOUT_PAGE_UNFIT'||!Array.isArray(issues)||!issues.length||issues.some(i=>!cleanIssue(i)))return null
  const byId=new Map(pages.map(p=>[p.id,p]));
  if(issues.some(i=>!byId.has(i.pageId)))return null;
  const table=issues.filter(i=>byId.get(i.pageId).item?.table), prose=issues.filter(i=>narrative(byId.get(i.pageId)));
  const scoped=pageIssues=>({code:error.code,pageIssues});
  if(table.length){const fitted=fitReviewedStageTableCompanions(pages,scoped(table),config,compile);if(!fitted)return null;pages=fitted;}
  if(prose.length){const fitted=fitReviewedStageNarrative(pages,scoped(prose),config);if(!fitted)return null;pages=fitted;}
  if(pages===original||(!table.length&&!prose.length))return null;
  try{return {pages,qa:await verify(pages)}}catch(next){error=next;}
 }
 return null;
}
