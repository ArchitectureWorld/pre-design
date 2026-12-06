import {isDeepStrictEqual} from 'node:util'
import {auditVisiblePages} from './visible-audit.mjs'
const bad=()=>Object.assign(new Error('校对未能保留原文字段范围、计数口径或引用。'),{code:'SOURCE_COPY_SCOPE',statusCode:409})
const key=(itemId,path)=>itemId+'|'+path
const editPaths=/^(?:title|(?:paragraphs|points)\.\d+|(?:figure\.|figures\.\d+\.)(?:caption|description)|table\.(?:columns\.\d+|rows\.\d+\.\d+))$/u
const nodes=raw=>raw.blocks.flatMap(b=>b.items)
const pages=raw=>nodes(raw).map(item=>({id:'visual-page-'+item.id,item}))
function address(item,path){
 if(!editPaths.test(path))throw bad()
 const parts=path.split('.')
 const field=parts.pop()
 const host=parts.reduce((o,k)=>o?.[k],item)
 if(typeof host?.[field]!=='string')throw bad()
 return {host,field}
}
export function restoreCopyDraft(doc){
 if(!doc.clientReport?.title||!doc.clientReport.editorial)return null
 return {reportTitle:doc.clientReport.title,editorial:doc.clientReport.editorial,
   ...(doc.clientReport.policyResearch?{policyEvidenceIndexes:doc.clientReport.policyResearch.evidenceIndexes,policyGaps:doc.clientReport.policyResearch.gaps}:{}),
   blocks:doc.blocks.map(b=>({id:b.id,heading:b.title,items:b.items,internalNotes:b.internalNotes,
    ...(b.publication==='notes-only'?{publication:b.publication,...(b.missingData?.length?{missingData:b.missingData}:{})}:{sectionText:b.sectionText,sectionEvidenceIndexes:b.sectionEvidenceIndexes})}))}
}
export function makeCopyPlan(doc,refs=[],{decisionLanguage=false}={}){
 const raw=restoreCopyDraft(doc)
 if(!raw)throw bad()
 const opts={internalRefs:new Set(refs),decisionLanguage}, found=auditVisiblePages(pages(raw),opts), grouped=new Map()
 const byId=new Map(nodes(raw).map(item=>[item.id,item]))
 for(const {itemId,path,reason,match} of found){
  if(!editPaths.test(path)||!byId.has(itemId))throw bad()
  const uid=key(itemId,path)
  if(!grouped.has(uid)){
   const {host,field}=address(byId.get(itemId),path)
   grouped.set(uid,{itemId,path,previous:host[field],evidenceIndexes:byId.get(itemId).evidenceIndexes,issues:[]})
  }
  grouped.get(uid).issues.push({reason,match})
 }
 if(!grouped.size||grouped.size>16)throw bad()
 return {raw,clauses:[...grouped.values()],opts}
}
const values=(s,ignore)=>{
 const v=ignore.reduce((text,term)=>text.replaceAll(term,''),s).normalize('NFKC')
 return {numbers:[...v.matchAll(/[0-9]+(?:\.[0-9]+)?/gu)].map(m=>m[0]).sort(),
  counts:[...v.matchAll(/([0-9]+)\s*(处|户|栋|幢|间|座|套)/gu)].map(m=>m[1]+m[2]).sort()}
}
export function applyCopyPlan(plan,text){
 let patch
 try{patch=JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}catch{throw bad()}
 if(!patch||Object.keys(patch).join()!=='changes'||!Array.isArray(patch.changes)||patch.changes.length!==plan.clauses.length)throw bad()
 const output=structuredClone(plan.raw),byId=new Map(nodes(output).map(i=>[i.id,i]))
 const expected=new Map(plan.clauses.map(c=>[key(c.itemId,c.path),c]))
 for(const c of patch.changes){
  if(!c||Object.keys(c).sort().join()!=='itemId,path,text'||typeof c.itemId!=='string'||typeof c.path!=='string'||typeof c.text!=='string'||!c.text.trim()||c.text.length>2200)throw bad()
  const uid=key(c.itemId,c.path),prior=expected.get(uid)
  if(!prior)throw bad()
  expected.delete(uid)
  const {host,field}=address(byId.get(c.itemId),c.path)
  const exempt=prior.issues.filter(i=>i.reason==='internal-reference').map(i=>i.match)
  if(!isDeepStrictEqual(values(c.text,exempt),values(prior.previous,exempt)))throw bad()
  host[field]=c.text.trim()
 }
 if(auditVisiblePages(pages(output),plan.opts).length)throw bad()
 return JSON.stringify(output)
}
