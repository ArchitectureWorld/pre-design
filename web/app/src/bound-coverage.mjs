import {createHash} from 'node:crypto'
import {verifyCoverage} from './coverage.mjs'

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(x)
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const key=x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]{1,90}$/u.test(x)
const arr=(x,max)=>Array.isArray(x)&&x.length>0&&x.length<=max
const norm=x=>typeof x==='string'?x.normalize('NFKC').replace(/\s+/gu,''):''
const no=(issue)=>({ok:false,issues:[issue]})
const allUnique=xs=>new Set(xs).size===xs.length

function visibleTarget(page,fullListId){
 if(!page||(Boolean(page.table)===Boolean(page.diagram)))return null
 const scope={scopeText:page.caption??page.diagram?.caption??page.table?.caption,fullListId:page.fullListId===fullListId?fullListId:undefined}
 return page.diagram?{kind:'diagram',nodes:page.diagram.nodes,edges:page.diagram.edges,...scope}
  :{kind:'table',rows:page.table.rows,...scope}
}
export function auditBoundCoverage({projectId,draft,source,pin,mappingByPage}={}){
 // These records are provided by authorized storage reads, never by the writer.
 if(!uuid(projectId)||pin?.projectId!==projectId||draft?.projectId!==projectId||!uuid(pin.draftId)||
    pin.draftId!==draft.id||!sha(pin.inputHash)||pin.inputHash!==draft.inputHash||!Number.isSafeInteger(pin.draftVersion)||
    pin.draftVersion<1||pin.draftVersion!==draft.version||!uuid(pin.sourceJobId)||pin.sourceJobId!==draft.sourceJobId||
    !key(pin.sourceTaskId)||pin.sourceTaskId!==source?.taskId||!sha(pin.sourceCandidateHash)||
    pin.sourceCandidateHash!==source.candidateHash||source.reviewStatus!=='approved'||
    !arr(source.rows,100)||!sha(pin.sourceRowsHash)||pin.sourceRowsHash!==hash(source.rows))return no('stale-or-unapproved-source')
 if(!arr(pin.keys,100)||pin.keys.length!==source.rows.length||
    pin.keys.some(x=>!key(x?.key)||!arr(x.names,8)||x.names.some(n=>!norm(n)))||
    !allUnique(pin.keys.map(x=>x.key)))return no('invalid-pinned-universe')
 const anchors=source.rows.map(row=>Array.isArray(row)?norm(row[0]):'')
 if(anchors.some(x=>!x)||!allUnique(anchors))return no('ambiguous-frozen-list')
 const matches=pin.keys.map(x=>anchors.filter(a=>x.names.map(norm).includes(a)))
 if(matches.some(m=>m.length!==1)||!allUnique(matches.map(a=>a[0])))return no('pinned-items-do-not-match-source')
 if(!arr(pin.pages,16)||pin.pages.some(x=>!key(x?.pageId)||!['complete','subset'].includes(x.mode))||
    !allUnique(pin.pages.map(x=>x.pageId))||!arr(draft.pages,300)||!allUnique(draft.pages.map(p=>p?.id)))return no('invalid-page-scope')
 if(!mappingByPage||typeof mappingByPage!=='object'||Array.isArray(mappingByPage))return no('missing-mapping')
 const pages=new Map(draft.pages.map(p=>[p.id,p])),scope=new Map(pin.pages.map(p=>[p.pageId,p]))
 if(Object.keys(mappingByPage).some(k=>!scope.has(k)))return no('unexpected-mapping-page')
 const results=[]
 for(const p of pin.pages){
  const page=pages.get(p.pageId), map=Object.hasOwn(mappingByPage,p.pageId)?mappingByPage[p.pageId]:undefined
  if(!map||!Object.hasOwn(map,'bindings')||Object.keys(map).some(k=>!['bindings','omitted'].includes(k)))return no('missing-or-invalid-page-mapping')
  const target=visibleTarget(page,p.fullListId)
  if(!target)return no('missing-pinned-visual')
  let full
  if(p.mode==='subset'){
   const complete=pages.get(p.fullListId)
   if(!complete||scope.get(p.fullListId)?.mode!=='complete'||!Object.hasOwn(mappingByPage,p.fullListId))return no('missing-complete-sibling')
   full={id:complete.id,title:complete.title,target:visibleTarget(complete),bindings:mappingByPage[p.fullListId].bindings}
  }
  const result=verifyCoverage({mode:p.mode,expected:pin.keys,bindings:map.bindings,target,omitted:map.omitted,full})
  results.push({pageId:p.pageId,...result})
 }
 if(results.some(r=>!r.ok))return {ok:false,issues:['coverage-mismatch'],results}
 return {ok:true,issues:[],results,digest:hash({pin,sourceCandidateHash:source.candidateHash,draftId:draft.id,inputHash:draft.inputHash,version:draft.version,pages:pin.pages.map(p=>pages.get(p.pageId)),mappingByPage})}
}
