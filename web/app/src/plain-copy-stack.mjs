const EPS=1e-6;
const blank=x=>x==null||typeof x==='object'&&!Object.keys(x).length;
const valid=r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k]))&&r.w>0&&r.h>0&&r.x>=0&&r.y>=0&&r.x+r.w<=1+EPS&&r.y+r.h<=1+EPS;
const mediaKeys=['figure','figures','illustration','illustrations','timeline','diagram','chart','table','textBlocks','caseStudy'];
// Fit only a plain, unmodified native copy stack using measured vertical overflow.
// Use existing space above the source note; never shrink type or alter copy, source, or other pages.
export function fitPlainCopyStack(page,issues,cfg){
 const l=page?.nativeLayout, slots=l?.layout?.slots, roles=['title','claim','body','source'];
 if(!cfg||l?.renderer!=='pre-design-native-html-v2.0'||l.platformStructuredDefault!==true||l.platformReportLayout!=='text'||
    l.layout.kind!=='composition'||!Number.isFinite(l.canvas?.height)||l.canvas.height<500||
    page.protectedLayout||page.contentMappingSource||page.illustrationPlan||!blank(page.nativeAssets)||
    mediaKeys.some(k=>page.item?.[k]!=null)||l.resourceRefs?.length||
    Object.keys(l.manual??{}).some(k=>k!=='theme')||!blank(l.manual?.theme)||
    cfg.global||!blank(cfg.globalOverrides)||cfg.local?.[page.id]||cfg.manual?.[page.id]||cfg.contentMappings?.[page.id]||
    !Array.isArray(slots)||slots.length!==roles.length||slots.some((s,i)=>s.role!==roles[i]||s.id!==s.role||s.binding||
      (s.layer!=null&&s.layer!==0)||!valid(s.rect)||Math.abs(s.rect.x-slots[0].rect.x)>EPS||
      Math.abs(s.rect.w-slots[0].rect.w)>EPS||(i>0&&s.rect.y+EPS<slots[i-1].rect.y+slots[i-1].rect.h))||
    !Array.isArray(issues)||!issues.length||issues.length>3)return null;
 const additions=new Map();
 for(const i of issues){
  if(i?.pageId!==page.id||i.code!=='overflow'||!roles.slice(0,3).includes(i.slot)||i.slotId||i.binding||additions.has(i.slot)||
   ![i.clientWidth,i.scrollWidth,i.clientHeight,i.scrollHeight].every(Number.isFinite)||i.clientWidth<=0||i.clientHeight<=0||
    i.scrollWidth>i.clientWidth+2||i.scrollHeight<=i.clientHeight+2)return null;
  additions.set(i.slot,(i.scrollHeight-i.clientHeight+8)*slots[roles.indexOf(i.slot)].rect.h/i.clientHeight);
 }
 let extra=0;
 const updated=slots.map(s=>{
  if(s.role==='source')return s;
  const gain=additions.get(s.role)??0;
  const next={...s,rect:{...s.rect,y:s.rect.y+extra,h:s.rect.h+gain}};
  extra+=gain;
  return next;
 });
 const bottom=updated[2].rect.y+updated[2].rect.h;
 if(bottom+18/l.canvas.height>slots[3].rect.y||updated.some(s=>!valid(s.rect)))return null;
 return {...page,nativeLayout:{...l,layout:{...l.layout,slots:updated}}};
}
