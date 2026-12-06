import {isDeepStrictEqual} from 'node:util'
import {z} from 'zod'
import {decodeLayoutResponse} from './layout-library/response.mjs'
import {verifiedPolicySources,verifiedPublicSources} from './policy-evidence.mjs'
import {workflowError} from './workflow-contract.mjs'

const chapterId=z.string().regex(/^(?:0[1-9]|1[01])$/u)
const blockId=z.string().regex(/^outline-(?:0[1-9]|1[01])-[1-9]\d*$/u)
const axis=z.enum(['policySources','externalSources'])
const short=(max)=>z.string().trim().min(1).max(max)
const revisions=z.object({
 sections:z.array(z.object({id:blockId,publication:z.enum(['publishable','notes-only'])}).strict()),
 leads:z.array(z.object({id:chapterId,heading:short(80).optional(),paragraphs:z.array(short(2000)).min(1).max(3)}).strict()),
 anchors:z.array(z.object({id:short(140),anchor:short(32)}).strict()),
 sources:z.array(z.object({field:axis,index:z.number().int().nonnegative(),quote:short(1600),summary:short(500)}).strict()),
}).strict()

function sourceFailures(doc,reads){
 return [['policySources',verifiedPolicySources],['externalSources',verifiedPublicSources]].flatMap(([field,verify])=>{
  try {verify(doc[field]??[],reads);return []}
  catch(error){
   if(error.code!=='WORKFLOW_POLICY_INVALID')throw error
   return error.workflowSourceIssues.map(issue=>{
    const source=doc[field][issue.index]
    const excerpts=reads.filter(row=>row.url===source.url).map(row=>row.text)
    return {field,index:issue.index,source,excerpts:[...new Set(excerpts)].slice(0,3).map(value=>value.slice(0,18000))}
   })
  }
 })
}

export function prepareReportRecovery(response,reads){
 const doc=decodeLayoutResponse(response)
 if(!Array.isArray(doc.blocks)||!Array.isArray(doc.editorial?.chapters))throw workflowError('原回复缺少完整章节结构。')
 if(doc.reportSubtitle===doc.editorial.subtitle)delete doc.reportSubtitle
 const publicBlocks=doc.blocks.filter(block=>block.publication!=='notes-only')
 for(const block of publicBlocks){
  if(block.caseCoverage&&isDeepStrictEqual(block.caseCoverage,doc.editorial.caseCoverage))delete block.caseCoverage
 }
 const sections=publicBlocks.filter(b=>b.items?.length&&b.missingData?.length).map(block=>({
  id:block.id,heading:block.heading,sectionText:block.sectionText,missingData:block.missingData,contents:block.items.map(item=>item.title),
 }))
 const leads=doc.editorial.chapters.flatMap(chapter=>{
  const block=publicBlocks.find(block=>block.id.startsWith('outline-'+chapter.id+'-')&&block.items?.length)
  const item=block?.items[0]
  return item&&(chapter.lead?.length>80||chapter.lead!==item.paragraphs?.[0])?
   [{id:chapter.id,heading:chapter.heading,previousLead:chapter.lead,paragraphs:item.paragraphs,item}]:[]
 })
 const anchors=publicBlocks.flatMap(block=>(block.items??[]).flatMap((item,index)=>(item.illustrations??[])
  .flatMap((image,imageIndex)=>image.textAnchor?.length>32?[{id:block.id+':'+index+':'+imageIndex,
   item,image,caption:image.caption,paragraphs:item.paragraphs,points:item.points}]:[])))
 const sources=sourceFailures(doc,reads)
 return {doc,sections,leads,anchors,sources,
  prompt:JSON.stringify({sections,leads:leads.map(({item,...lead})=>lead),
   anchors:anchors.map(({item,image,...anchor})=>anchor),sources})}
}

export function applyReportRecovery(plan,response){
 const patch=revisions.parse(decodeLayoutResponse(response))
 const index=(candidates,expected,key)=>{
  const values=new Map(candidates.map(entry=>[key(entry),entry]))
  if(values.size!==candidates.length||values.size!==expected.length||expected.some(entry=>!values.has(key(entry)))){
   throw workflowError('局部修订未完整覆盖指定字段或越出了原项目范围。')
  }
  return values
 }
 const sections=index(patch.sections,plan.sections,row=>row.id)
 const leads=index(patch.leads,plan.leads,row=>row.id)
 const anchors=index(patch.anchors,plan.anchors,row=>row.id)
 const sources=index(patch.sources,plan.sources,row=>row.field+':'+row.index)
 for(const block of plan.doc.blocks){
  const branch=sections.get(block.id)
  if(!branch)continue
  if(branch.publication==='notes-only'){
   block.publication='notes-only'
   block.items=[]
   if(!block.internalNotes?.length)block.internalNotes=[block.missingData[0]]
   delete block.sectionText
   delete block.sectionEvidenceIndexes
  }else{
   // Keep every gap even when there is enough verified content for a public section.
   block.internalNotes=[...new Set([...block.internalNotes,...block.missingData])]
   delete block.missingData
   if(block.internalNotes.length>5)throw workflowError('内部备注超出可呈现的范围，须由模型归并。')
  }
 }
 for(const target of plan.leads){
  const {paragraphs,heading}=leads.get(target.id)
  if(heading!==undefined&&heading!==target.heading)throw workflowError('章首修订不改变已核对的目录名称。')
  if(paragraphs[0].length>80)throw workflowError('章首核心判断仍超出长度要求。')
  plan.doc.editorial.chapters.find(chapter=>chapter.id===target.id).lead=paragraphs[0]
  target.item.paragraphs=paragraphs
 }
 for(const target of plan.anchors){
  const value=anchors.get(target.id).anchor
  if(![...target.item.paragraphs,...target.item.points].some(text=>text.includes(value))||!target.image.caption.includes(value)){
   throw workflowError('图片锚点须为该页正文和图注的连续共同短语。')
  }
  target.image.textAnchor=value
 }
 for(const target of plan.sources){
  const source=sources.get(target.field+':'+target.index)
  Object.assign(plan.doc[target.field][target.index],{quote:source.quote,summary:source.summary})
 }
 return JSON.stringify(plan.doc)
}
