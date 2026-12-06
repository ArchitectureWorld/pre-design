const capacity=error=>error?.code==='LAYOUT_PAGE_UNFIT'&&error.message.startsWith('本页表格和正文在可读字号下仍放不下')
const standalone=item=>item?.table?.rows?.length>1&&!item.table.merges?.length&&!item.figure&&!item.figures?.length&&!item.chart&&!item.diagram&&!item.timeline&&!item.illustration&&!item.illustrations?.length&&!item.caseStudy
const bound=(page,config)=>config.global||Object.keys(config.globalOverrides??{}).length||
 config.local?.[page.id]||config.manual?.[page.id]||config.contentMappings?.[page.id]||page.protectedLayout||page.contentMappingSource||page.illustrationPlan
function splitTable(page,allPages,error){
 const table=page.item.table,mid=Math.ceil(table.rows.length/2),trailingId=page.id+'-table-2'
 const sourcePageId=page.tablePart?.sourcePageId??page.id,offset=page.tablePart?.rowStart??0
 if(allPages.some(p=>p.id===trailingId))throw error
 return [table.rows.slice(0,mid),table.rows.slice(mid)].map((rows,i)=>{
  const item={...page.item,table:{...table,rows}}
  if(i){
   item.title=page.item.title.endsWith('（续）')?page.item.title:page.item.title+'（续）';item.paragraphs=[];item.points=[];delete item.textBlocks
  }
  return {...page,id:i?trailingId:page.id,item,tablePart:{sourcePageId,part:i+1,parts:2,rowStart:offset+(i?mid:0),rowEnd:offset+(i?table.rows.length:mid)}}
 })
}
export function compilePreviewTables(pages,config,compile){
 let didSplit=false
 const out=[]
 for(const page of pages){
  try{out.push(...compile([page],config));continue}catch(error){
   if(!capacity(error)||!standalone(page.item)||bound(page,config))throw error
   try{
    out.push(...compile(splitTable(page,[...pages,...out],error),config));didSplit=true
   }catch(splitError){if(!capacity(splitError))throw splitError;throw error}
  }
 }
 return didSplit?out.map((page,index)=>({...page,number:index+1})):out
}

function hasValidPartition(pages,page){
 if(!page.tablePart)return true
 const {sourcePageId}=page.tablePart,group=pages.filter(p=>p.tablePart?.sourcePageId===sourcePageId)
 if(group[0]?.id!==sourcePageId||group.length<2||group.length>=40)return false
 let desiredStart=0
 return group.every((p,i)=>{
  const t=p.tablePart,len=p.item?.table?.rows?.length
  if(!len||p.blockId!==page.blockId||p.itemId!==page.itemId||t.part!==i+1||t.parts!==group.length||
     t.rowStart!==desiredStart||t.rowEnd!==t.rowStart+len)return false
  desiredStart=t.rowEnd
  return true
 })
}

function numberParsedTables(pages){
 const totals=new Map(),seen=new Map()
 for(const p of pages)if(p.tablePart){const id=p.tablePart.sourcePageId;totals.set(id,(totals.get(id)??0)+1)}
 return pages.map((p,i)=>{
  if(!p.tablePart)return {...p,number:i+1}
  const root=p.tablePart.sourcePageId,part=(seen.get(root)??0)+1
  seen.set(root,part)
  return {...p,number:i+1,tablePart:{...p.tablePart,part,parts:totals.get(root)}}
 })
}

export function splitMeasuredPreviewTables(pages,error,config,compile,fittedLegacyIds=new Set()){
 const issues=error?.pageIssues
 if(error?.code!=='LAYOUT_PAGE_UNFIT'||!issues?.length||
  issues.some(i=>i.code!=='overflow'||i.slot!=='table'||i.slotId||i.binding||
   ![i.scrollHeight,i.clientHeight,i.scrollWidth,i.clientWidth].every(Number.isFinite)||
   i.scrollHeight<=i.clientHeight+2||i.scrollWidth>i.clientWidth+2))throw error
 const ids=new Set(issues.map(i=>i.pageId))
 if(ids.size!==issues.length||[...ids].some(id=>!pages.some(p=>p.id===id)))throw error
 const changed=pages.flatMap(page=>{
  if(!ids.has(page.id))return [page]
  const layout=page.nativeLayout
  if(!hasValidPartition(pages,page)||!standalone(page.item)||bound(page,config)||(!layout?.platformStructuredDefault&&!(fittedLegacyIds.has(page.id)&&layout?.renderer==='pre-design-native-html-v1.0'))||
   layout.resourceRefs?.length||layout.manual?.layoutId||Object.keys(layout.manual?.theme??{}).length||
   Object.keys(page.nativeAssets??{}).length)throw error
  return compile(splitTable(page,pages,error),config)
 })
 return numberParsedTables(changed)
}

// Retry only measured vertical overflow on an unbound, table-only page. Each
// iteration must make a genuine split; one-row or non-table failures propagate.
export async function verifySplitPreviewTables(initial,measuredError,config,compile,verify){
 let pages=initial,error=measuredError
 for(let round=0;round<4;round++){
  const next=splitMeasuredPreviewTables(pages,error,config,compile)
  if(next.length<=pages.length)throw error
  pages=next
  try{return {pages,qa:await verify(pages)}}catch(nextError){error=nextError}
 }
 throw error
}
