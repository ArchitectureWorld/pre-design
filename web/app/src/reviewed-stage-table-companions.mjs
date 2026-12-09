const plain=v=>!v||typeof v==='object'&&!Array.isArray(v)&&!Object.keys(v).length
function validLead(page,pages){
 const t=page.tablePart
 if(!t||t.part!==1||t.sourcePageId!==page.id||t.rowStart!==0)return false
 const first=pages.indexOf(page), group=pages.filter(p=>p.tablePart?.sourcePageId===page.id)
 if(group.length<2||group.length>12||group[0]!==page)return false
 let at=0
 return group.every((p,i)=>{
  const a=p.tablePart, rows=p.item?.table?.rows
  if(p!==pages[first+i]||a.part!==i+1||a.parts!==group.length||a.rowStart!==at||
   p.blockId!==page.blockId||p.itemId!==page.itemId||!Array.isArray(rows)||!rows.length||
   JSON.stringify(p.item.table.columns)!==JSON.stringify(page.item.table.columns)||
   JSON.stringify(p.item.evidenceIndexes)!==JSON.stringify(page.item.evidenceIndexes)||
   i>0&&(p.item.paragraphs?.length||p.item.points?.length||p.item.textBlocks?.length)||
   a.rowEnd!==at+rows.length)return false
  at=a.rowEnd
  return true
 })
}
function eligible(page,config,partition){
 const i=page.item,l=page.nativeLayout
 return ((l?.renderer==='pre-design-native-html-v1.0'&&l.layout?.kind==='table')||
        (l?.renderer==='pre-design-native-html-v2.0'&&l.platformStructuredDefault===true&&l.layout?.kind==='composition'))&&
  i?.title&&Array.isArray(i.evidenceIndexes)&&i.evidenceIndexes.length>0&&Array.isArray(i.table?.columns)&&i.table.columns.length>0&&
  Array.isArray(i.table?.rows)&&i.table.rows.length>=(partition?1:2)&&
  !i.table.merges?.length&&!i.table.headerMerges?.length&&
  Array.isArray(i.paragraphs)&&i.paragraphs.some(p=>typeof p==='string'&&p.trim())&&
  i.paragraphs.every(p=>typeof p==='string')&&Array.isArray(i.points)&&i.points.every(p=>typeof p==='string')&&
  !i.textBlocks?.length&&!i.caseStudy&&!i.figure&&!i.figures?.length&&!i.chart&&!i.diagram&&!i.timeline&&!i.illustration&&!i.illustrations?.length&&
  !l.resourceRefs?.length&&Object.keys(l.manual??{}).every(k=>k==='theme')&&plain(l.manual?.theme)&&!config.global&&plain(config.globalOverrides)&&
  !config.local?.[page.id]&&!config.manual?.[page.id]&&!config.contentMappings?.[page.id]&&!config.mediaStyle&&
  !page.protectedLayout&&!page.contentMappingSource&&!page.illustrationPlan&&!page.stageTableCompanion&&plain(page.nativeAssets)
}

// Split geometry only; preserve exact approved paragraphs, table rows and
// evidence on adjacent pages. The calling browser gate verifies both pages.
export function fitReviewedStageTableCompanions(pages,error,config,compile){
 if(error?.code!=='LAYOUT_PAGE_UNFIT'||!Array.isArray(error.pageIssues)||!error.pageIssues.length||
  error.pageIssues.length>8||!Array.isArray(pages)||typeof compile!=='function')return null
 const groups=new Map(),known=new Set(pages.map(p=>p.id));
 const overflowingGrid=new Set(error.pageIssues.filter(i=>i.slot==='table').map(i=>i.pageId));
 if(known.size!==pages.length)return null
 for(const issue of error.pageIssues){
  if(!known.has(issue.pageId)||issue.code!=='overflow'||!['claim','table'].includes(issue.slot)||issue.slotId||issue.binding||
   ![issue.clientHeight,issue.scrollHeight,issue.clientWidth,issue.scrollWidth].every(Number.isFinite)||
   issue.clientHeight<=0||issue.clientWidth<=0||issue.scrollHeight<=issue.clientHeight+2||
   issue.scrollWidth>issue.clientWidth+2||issue.slot==='claim'&&issue.scrollHeight<1.7*issue.clientHeight&&!overflowingGrid.has(issue.pageId))return null
  const roles=groups.get(issue.pageId)??new Set()
  if(roles.has(issue.slot))return null
  roles.add(issue.slot);groups.set(issue.pageId,roles)
 }
 const result=[]
 for(const page of pages){
  if(!groups.has(page.id)){result.push(page);continue}
  const partition=page.tablePart?validLead(page,pages):false
  const id=page.id+(partition?'-analysis':'-data-table')
  if(page.tablePart&&!partition||!eligible(page,config,partition)||known.has(id))return null
  const {nativeLayout,nativeAssets,tablePart,...plainPage}=page, {table,...narrative}=page.item
  const copy=part=>({sourcePageId:page.id,part})
  const lead={...plainPage,id:partition?id:page.id,layout:'points',stageTableCompanion:copy('analysis'),
   item:{...narrative,presentation:{...narrative.presentation,layout:'points'}}}
  const grid={...plainPage,id:partition?page.id:id,...(partition?{tablePart}:{}),layout:'table',stageTableCompanion:copy('table'),
   item:{...page.item,title:page.item.title+(partition?'':'（数据表）'),paragraphs:[],points:[]}}
  let out
  try{out=compile([lead,grid],config)}catch{return null}
  if(out?.length!==2||out[0].id!==lead.id||out[1].id!==grid.id)return null
  result.push(out[0],spaceTableCompanion(out[1]))
 }
 return result.map((page,index)=>({...page,number:index+1}))
}


// Give a separated data table the blank former claim/body area, not smaller typography.
function spaceTableCompanion(page){
 const l=page.nativeLayout,i=page.item;
 if(i.paragraphs?.length||i.points?.length||i.textBlocks?.length||
    !(l?.renderer==='pre-design-native-html-v1.0'&&l.layout?.kind==='table'||
      l?.renderer==='pre-design-native-html-v2.0'&&l.platformStructuredDefault===true&&l.layout?.kind==='composition'))return page
 const slots=l.layout.slots,title=slots?.[0],source=slots?.at(-1),table=slots?.find(s=>s.role==='table');
 if(title?.role!=='title'||source?.role!=='source'||!table||!Array.isArray(slots)||slots.some(s=>!['title','claim','body','table','source'].includes(s.role)||s.binding||
  !['x','y','w','h'].every(k=>Number.isFinite(s.rect?.[k]))||
  Math.abs(s.rect.x-title.rect.x)>.001||Math.abs(s.rect.w-title.rect.w)>.001))return page;
 const y=title.rect.y+title.rect.h+.025,end=source.rect.y-.018;
 if(y>=table.rect.y||end-y<table.rect.h||end-y>.82)return page;
 const area={...table,rect:{...table.rect,y,h:end-y}};
 return {...page,nativeLayout:{...l,layout:{...l.layout,slots:[title,area,source]}}}
}
