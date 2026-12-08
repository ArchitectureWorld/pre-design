import {isDeepStrictEqual as same} from 'node:util'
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
// Repair prompt metadata only. Keep the recorded issue, common public validator,
// archive binding and editable block set unchanged.
export function tableRepairIssues(plan){
 const blocks=new Map(plan.blocks.map(b=>[b.id,b]))
 return plan.issues.map(issue=>{
  if(issue.field!=='表格内容'||typeof issue.statement!=='string'||!issue.statement)return issue
  const target=/^(outline-\d{2}-\d+)-item-([1-9]\d*)$/u.exec(issue.target)
  const page=target&&blocks.get(target[1])?.items?.[Number(target[2])-1]
  const table=page?.table
  if(!Array.isArray(table?.columns)||!Array.isArray(table?.rows))return issue
  const found=[]
  const locate=(cells,area,row)=>{
   if(!Array.isArray(cells))return
   for(const [i,value] of cells.entries())if(typeof value==='string'&&value.trim()===issue.statement)
    found.push({area,...(row!==undefined?{row}:{}),column:i+1})
  }
  locate(table.columns,'header')
  for(const [i,row] of table.rows.entries())locate(row,'body',i+1)
  return found.length===1?{...issue,tableCell:found[0]}:issue
 })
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

// Archive recovery only: reconcile an addressed page repeated as an identical root
// entry. Never let representation recovery change other pages, evidence, or notes.
export function splitCertifiedLead(value,limit=80){
 if(typeof value!=='string'||value.length<=limit)return null
 const closers=new Set('）)]】」』》〉”’')
 const pairs=new Map([...'（(［[【「『《〈“‘'].map((c,i)=>[c,[...'）)］]】」』》〉”’'][i]]))
 const stack=[]
 const cuts=[]
 for(let i=0;i<value.length;i++){
  const c=value[i]
  if(pairs.has(c))stack.push(pairs.get(c))
  else if(closers.has(c)||c==='］'){
   if(stack.pop()!==c)return null
  }else if(!stack.length&&/[。！？；]/u.test(c)&&i+1>=20&&i+1<=limit)cuts.push(i+1)
 }
 const cut=cuts.at(-1)
 if(stack.length||!cut||!value.slice(cut).trim()||value.slice(0,cut).trim()!==value.slice(0,cut)||value.slice(cut).trim()!==value.slice(cut))return null
 return [value.slice(0,cut),value.slice(cut)]
}
export function recoverDuplicateEditorialPage(plan,response,{mirrorChapterLead=false,reflowChapterLead=false}={}){
 const patch=decode(response)
 if(!Array.isArray(patch?.blocks)||plan.issues.some(x=>x.category!=='汇报用语'))throw failure()
 const allowedSections=new Set(),selectedPages=new Map()
 for(const issue of plan.issues){
  if(issue.target==='标题'&&['报告标题','副标题'].includes(issue.field))continue
  if(issue.field==='节正文'&&plan.ids.includes(issue.target)){allowedSections.add(issue.target);continue}
  const match=String(issue.target??'').match(/^(outline-\d{2}-\d+)-item-([1-9]\d*)$/u)
  if(issue.field!=='页结论'||!match||!plan.ids.includes(match[1]))throw failure()
  selectedPages.set(issue.target,{id:match[1],offset:Number(match[2])-1})
 }
 const actual=new Map(patch.blocks.map(row=>[row?.id,row]))
 if(actual.size!==patch.blocks.length)throw failure()
 const aliases=patch.blocks.filter(row=>!plan.ids.includes(row?.id))
 if(!aliases.length||aliases.length>6)throw failure()
 for(const row of aliases){
  const selected=selectedPages.get(row.id)
  const nested=selected&&actual.get(selected.id)?.items?.[selected.offset]
  if(!nested||(nested.id!==undefined&&nested.id!==row.id))throw failure()
  const {id:rootId,...rootPage}=row,{id:nestedId,...nestedPage}=nested
  if(!same(rootPage,nestedPage))throw failure()
 }
 const cleaned=[]
 for(const id of plan.ids){
  const prior=plan.blocks.find(b=>b.id===id),next=actual.get(id)
  if(!prior||!next||!Array.isArray(prior.items)||!Array.isArray(next.items)||prior.items.length!==next.items.length)throw failure()
  const {items:a,sectionText:s,internalNotes:n,...rest}=prior,{items:b,sectionText:t,internalNotes:m,...other}=next
  if(!same(rest,other)||!allowedSections.has(id)&&!same(s,t)||
     allowedSections.has(id)&&(typeof t!=='string'||!t.trim()))throw failure()
  const items=prior.items.map((page,i)=>{
   const n=next.items[i],allowed=selectedPages.has(id+'-item-'+(i+1))
   if(!allowed){if(!same(page,n))throw failure();return page}
   const {paragraphs:before,...frozen}=page,{paragraphs:edited,...after}=n
   if(!same(frozen,after)||!Array.isArray(edited)||!edited.length||
      edited.some(line=>typeof line!=='string'||!line.trim()))throw failure()
   return {...page,paragraphs:edited}
  })
  cleaned.push({...prior,...(allowedSections.has(id)?{sectionText:t}:{}),items})
 }
 const merged=applyScopedEditorial(plan,JSON.stringify({...patch,blocks:cleaned}))
 if(!mirrorChapterLead)return merged
 // In this representation the chapter lead is a verbatim mirror, not separate copy.
 // Derive it only from an addressed first page with an exact old mirror.
 const patched=decode(merged),chapters=patched.editorial?.chapters
 if(!Array.isArray(chapters)||!same(chapters,plan.source.editorial?.chapters))throw failure()
 let updated=0
 for(const chapter of chapters){
  const prefix='outline-'+chapter.id+'-'
  const first=plan.source.blocks.find(b=>b.id.startsWith(prefix)&&b.publication!=='notes-only'&&b.items?.length)
  if(!first||!selectedPages.has(first.id+'-item-1'))continue
  const firstPage=patched.blocks.find(b=>b.id===first.id)?.items?.[0]
  const initial=first.items[0]?.paragraphs?.[0],current=firstPage?.paragraphs?.[0]
  if(typeof initial!=='string'||typeof current!=='string'||chapter.lead!==initial)throw failure()
  if(current===initial)continue
  if(reflowChapterLead&&current.length>80){
   const split=splitCertifiedLead(current)
   if(!split||split.join('')!==current)throw failure()
   firstPage.paragraphs.splice(0,1,...split)
   chapter.lead=split[0]
  }else chapter.lead=current
  updated++
 }
 if(!updated)throw failure()
 return JSON.stringify(patched)
}
