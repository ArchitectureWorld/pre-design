const targets=['行政村','居民点','社区','点位','设施','地块','村']
const names=targets.join('|')
const units='个|处|块|座'
const qual='(?:干流|河道|线路|道路|公路)?沿线|下游(?:沿线)?'
const ordinal='[1-9][0-9]{0,2}'
const directional=()=>new RegExp('('+qual+')\\s*(?:内|的|涉及|共有|共|分布|有){0,4}\\s*('+ordinal+')\\s*(?:'+units+')?\\s*('+names+')','gu')
const areal=()=>new RegExp('(?:行政|规划|管理|承雨|集水|服务|流域|保护|用地|管控)范围\\s*(?:内|中)?\\s*(?:涉及|分布|有|包括|共有|共){0,4}\\s*(?:('+names+')\\s*(?:共有|共|计)?\\s*('+ordinal+')\\s*(?:'+units+')|('+ordinal+')\\s*(?:'+units+')?\\s*('+names+'))','gu')
const key=(number,name)=>number+'|'+(name==='行政村'?'村':name)
const queryCue=/是否为?|拟设|拟增|假设(?:有)?|假定(?:有)?|未证实|不能认定|不能认作|不等同(?:于)?|不代表\s*$/u
const digits=text=>text.replace(/[０-９]/gu,c=>String(c.charCodeAt(0)-0xff10))
const emitted=new Set(['fact','inference','proposal'])
const limit=12
function claims(text){
 const normalized=digits(text)
 // Full-width digits retain the original UTF-16 offsets.
 return [...normalized.matchAll(directional())].flatMap(m=>{
  const left=normalized.slice(Math.max(0,m.index-12),m.index)
  if(queryCue.test(left))return []
  const span=text.slice(m.index,m.index+m[0].length)
  return [{key:key(m[2],m[3]),original:span,role:m[1].startsWith('下游')?'downstream':'route'}]
 })
}
function readEvidence(evidence,indexes){
 const roles=new Map(),areas=new Map()
 for(const i of indexes){
  const e=evidence[i]
  if(e?.kind!=='content'||typeof e.quote!=='string'||!Number.isSafeInteger(i)||i<0)continue
  const q=e.quote.normalize('NFKC').replace(/\s+/gu,'')
  for(const m of q.matchAll(areal())){
   const k=key(m[2]??m[3],m[1]??m[4])
   if(!areas.has(k))areas.set(k,[])
   areas.get(k).push(i)
  }
  for(const c of claims(q)){
   if(!roles.has(c.key))roles.set(c.key,new Set())
   roles.get(c.key).add(c.role)
  }
 }
 return {roles,areas}
}
// Adjacent numbers may have different roles. Offer a reviewer the exact copied
// phrase and candidate source index; never replace text or change a verdict.
function spatialScopeRoleHints(finding,evidence){
 if(!Array.isArray(evidence)||!Array.isArray(finding?.conclusions))return []
 const cited=new Set(finding.conclusions.filter(c=>emitted.has(c?.kind)).flatMap(c=>c.evidenceIndexes??[]))
 const fields=[['finding.answer',finding.answer,cited]]
 finding.conclusions.forEach((c,i)=>{
  if(!emitted.has(c?.kind)||!Array.isArray(c.evidenceIndexes))return
  fields.push(['finding.conclusions['+i+']',c.text,new Set(c.evidenceIndexes)])
 })
 const issues=[],seen=new Set()
 for(const [target,text,indexes] of fields){
  if(typeof text!=='string'||!indexes.size)continue
  const {roles,areas}=readEvidence(evidence,indexes)
  for(const hit of claims(text)){
   const matches=areas.get(hit.key)
   if(!matches||roles.get(hit.key)?.has(hit.role))continue
   const k=target+'|'+hit.original
   if(seen.has(k))continue
   seen.add(k);issues.push({target,original:hit.original,evidenceIndexes:matches.slice(0,4),reason:'scope-role-needs-source'})
   if(issues.length>=limit)return issues
  }
 }
 return issues
}

export function scopeRoleHints(finding,evidence){
 const existing=spatialScopeRoleHints(finding,evidence)
 if(finding?.status!=='conditional'||!Array.isArray(evidence)||!Array.isArray(finding.gaps)||finding.gaps.length||
    !Array.isArray(finding.conclusions))return existing
 const indexes=finding.conclusions.flatMap((c,index)=>['inference','proposal'].includes(c?.kind)&&
  Array.isArray(c.assumptions)&&c.assumptions.some(x=>typeof x==='string'&&x.trim())?[index]:[])
 if(!indexes.length)return existing
 const evidenceIndexes=[...new Set(indexes.flatMap(i=>{
  const refs=finding.conclusions[i].evidenceIndexes
  return Array.isArray(refs)?refs.filter(r=>Number.isSafeInteger(r)&&r>=0&&evidence[r]?.kind==='content'&&
    typeof evidence[r].quote==='string'&&evidence[r].quote.trim()):[]
 }))].slice(0,12)
 return [...existing,{target:'finding.status',original:'conditional',evidenceIndexes,conclusionIndexes:indexes,
  reason:'section-status-has-conditional-conclusions',
  reviewInstruction:'空待核清单不等于所有推断无条件。研究卡状态覆盖全部结论，不能仅凭部分事实有引文或待核清单为空就要求升为无条件。分别核对登记事实与带前提的各条结论；若有不当假设、引文不足或误导实施判断，定位具体结论并照常退回。不预设审核结论，不删条件，不改证据。'}]
}
