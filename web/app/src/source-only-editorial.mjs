const failure=()=>Object.assign(new Error('局部汇报修订超出已退回位置，已停止且未改动原稿。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const decode=value=>{
 try{return JSON.parse(String(value).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}
 catch{throw failure()}
}
export function scopedEditorialPlan(response,issues){
 const source=decode(response)
 if(!Array.isArray(source?.blocks)||!Array.isArray(issues)||!issues.length||issues.length>100)throw failure()
 const known=new Set(source.blocks.map(b=>b.id)),affected=new Set(),headers=new Set(),leads=new Set()
 for(const issue of issues){
  if(issue.field==='整册分期决策'){headers.add('decisionLedger');continue}
  if(issue.target==='标题'){
   if(issue.field==='报告标题')headers.add('reportTitle')
   else if(issue.field==='副标题')headers.add('subtitle')
   else if(['汇报结构','章节标题'].includes(issue.field))headers.add('editorial')
   else throw failure()
  }else{
   const id=String(issue.target??'').replace(/-item-\d+$/u,'')
   if(!known.has(id))throw failure()
   affected.add(id)
   if(issue.field==='汇报结构'&&String(issue.instruction??'').includes('paragraphs[0]')){
    const chapter=id.match(/^outline-(\d{2})-/u)?.[1]
    if(!source.editorial?.chapters?.some(c=>c.id===chapter))throw failure()
    leads.add(chapter);headers.add('chapterLeads')
   }
  }
 }
 if(affected.size>24||affected.size+headers.size===0)throw failure()
 if(headers.has('editorial')){headers.delete('subtitle');headers.delete('decisionLedger');headers.delete('chapterLeads')}
 return {source,ids:[...affected],blocks:source.blocks.filter(b=>affected.has(b.id)),headerKeys:[...headers],leadIds:[...leads],issues}
}
export function applyScopedEditorial(plan,response){
 const patch=decode(response),keys=new Set(['blocks',...plan.headerKeys])
 if(!patch||Object.keys(patch).length!==keys.size||Object.keys(patch).some(k=>!keys.has(k))||!Array.isArray(patch.blocks))throw failure()
 for(const key of plan.headerKeys){
  if(key==='editorial'?!patch.editorial||typeof patch.editorial!=='object'||Array.isArray(patch.editorial):key==='decisionLedger'||key==='chapterLeads'?!Array.isArray(patch[key]):typeof patch[key]!=='string'||!patch[key].trim())throw failure()
 }
 const leads=new Map((patch.chapterLeads??[]).map(c=>[c?.id,c?.lead]))
 if(patch.chapterLeads&&(leads.size!==patch.chapterLeads.length||leads.size!==plan.leadIds.length||plan.leadIds.some(id=>typeof leads.get(id)!=='string'||!leads.get(id).trim())||
    patch.chapterLeads.some(c=>Object.keys(c).length!==2)))throw failure()
 const replacements=new Map(patch.blocks.map(b=>[b?.id,b]))
 if(replacements.size!==patch.blocks.length||replacements.size!==plan.ids.length||plan.ids.some(id=>!replacements.has(id)))throw failure()
 return JSON.stringify({...plan.source,...(patch.reportTitle?{reportTitle:patch.reportTitle}:{}),
  ...(patch.editorial?{editorial:patch.editorial}:patch.subtitle||patch.decisionLedger||leads.size?{editorial:{...plan.source.editorial,
    ...(leads.size?{chapters:plan.source.editorial.chapters.map(c=>leads.has(c.id)?{...c,lead:leads.get(c.id)}:c)}:{}),...(patch.subtitle?{subtitle:patch.subtitle}:{}),...(patch.decisionLedger?{decisionLedger:patch.decisionLedger}:{})}}:{}),
  blocks:plan.source.blocks.map(b=>replacements.get(b.id)??b)})
}
