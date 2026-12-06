const EPS=1e-6;
const valid=r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k]))&&r.w>0&&r.h>0&&r.x>=-EPS&&r.y>=-EPS&&r.x+r.w<=1+EPS&&r.y+r.h<=1+EPS;
const overlap=(a,b)=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>EPS&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>EPS;
function gain(size,used,slot){
 if(!Number.isFinite(size)||!Number.isFinite(used)||size<=0||used<=size+2)return 0;
 return (used-size+5)*slot/size;
}
export function fitMeasuredNativeOverflow(page,issues){
 const layout=page.nativeLayout,model=layout?.layout;
 if(!layout?.platformStructuredDefault||!Array.isArray(model?.slots)||layout.resourceRefs?.length||
   Object.keys(layout.manual??{}).some(k=>k!=='theme')||Object.keys(layout.manual?.theme??{}).length||
   !issues.length)return null;
 const [issue]=issues;
 if(issues.some(i=>i.code!=='overflow'||i.pageId!==page.id||i.slotId||i.binding))return null;
 const slots=model.slots;
 if(!slots.every(s=>valid(s.rect))||new Set(slots.map(s=>s.id)).size!==slots.length)return null;
 const slot=slots.find(s=>s.id===issue.slot&&s.role===issue.slot);
 if(!slot)return null;
 const x=gain(issue.clientWidth,issue.scrollWidth,slot.rect.w);
 const y=gain(issue.clientHeight,issue.scrollHeight,slot.rect.h);
 const next=new Map();
 const add=(s,rect)=>next.set(s.id,rect);
 if(['scene-half','scene-column','scene-row','scene-strip','scene-wide-copy'].includes(layout.platformReportLayout)&&
    issues.every(i=>['title','claim','body'].includes(i.slot))){
  const copy=slots.filter(s=>['title','claim','body','text'].includes(s.role)).sort((a,b)=>a.rect.y-b.rect.y);
  const title=copy[0], byRole=new Map(issues.map(i=>[i.slot,i]));
  if(title?.role!=='title'||byRole.size!==issues.length||copy.some((s,i)=>
    Math.abs(s.rect.x-title.rect.x)>EPS||Math.abs(s.rect.w-title.rect.w)>EPS||
    i>0&&s.rect.y<copy[i-1].rect.y+copy[i-1].rect.h-EPS)||
    issues.some(i=>copy.filter(s=>s.role===i.slot&&s.id===i.slot).length!==1))return null;
  let shift=0;
  for(const s of copy){
   const i=byRole.get(s.role);
   if(i&&(!['clientWidth','scrollWidth','clientHeight','scrollHeight'].every(k=>Number.isFinite(i[k]))||
      i.clientWidth<=0||i.clientHeight<=0||i.scrollWidth>i.clientWidth+2))return null;
   const extra=i?gain(i.clientHeight,i.scrollHeight,s.rect.h):0;
   if(i&&(!extra||extra>.09)||shift+extra>.14)return null;
   if(shift||extra)add(s,{...s.rect,y:s.rect.y+shift,h:s.rect.h+extra});
   shift+=extra;
  }
 }else if(issues.length!==1)return null;
 else if(issue.slot==='table'&&model.kind==='composition'&&!!page.item?.table&&!x&&y>0&&y<=.024){
  add(slot,{...slot.rect,y:slot.rect.y-y,h:slot.rect.h+y});
 }else if(issue.slot==='chart'&&model.kind==='composition'&&!!page.item?.chart&&!y&&x>0&&x<=.02&&
    ['clientWidth','scrollWidth','clientHeight','scrollHeight'].every(k=>Number.isFinite(issue[k]))&&
    issue.clientWidth>0&&issue.clientHeight>0&&issue.scrollHeight<=issue.clientHeight+2){
  // Preserve all data, labels and font sizes. Only spend verified empty space to the right.
  add(slot,{...slot.rect,w:slot.rect.w+x});
 }else if(issue.slot==='body'&&layout.platformReportLayout==='relation'&&!!page.item?.diagram&&!y&&x>0&&x<=.02){
  add(slot,{...slot.rect,w:slot.rect.w+x});
 }else return null;
 for(const [id,rect] of next){
  if(!valid(rect)||slots.some(other=>other.id!==id&&overlap(rect,next.get(other.id)??other.rect)))return null;
 }
 return {...page,nativeLayout:{...layout,layout:{...model,slots:slots.map(s=>next.has(s.id)?{...s,rect:next.get(s.id)}:s)}}};
}

