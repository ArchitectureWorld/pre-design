const metrics='校核洪水位|设计洪水位|校核潮位|设计潮位|设计水位'
const mark='(以下|以上)'
const place='(?:的)?(?:空间|范围|场地|地块|区域|岸段|地区)?'
const meaning='(?:受[^。；;，、]{0,12}约束|属于[^。；;，、]{1,20}|(?:划入|纳入|禁止)[^。；;，、]{1,20}|(?:为|是)[^。；;，、]{1,18}(?:边界|范围))'
const pattern=()=>new RegExp('('+metrics+')\\s*(\\d+(?:\\.\\d+)?)\\s*[m米]\\s*'+mark+place+meaning,'gu')
const metric=()=>new RegExp('('+metrics+')\\s*(\\d+(?:\\.\\d+)?)\\s*[m米]','gu')
const hypothet=/若|如果|假定|假设|情景|是否|尚待|不等于|无法确认|不得视为/u
const normalized=s=>s.replace(/[０-９]/gu,c=>String(c.charCodeAt(0)-0xff10)).replace(/．/gu,'.')
const role=m=>m[1]+'|'+m[2]
function pins(text){
 const s=normalized(text)
 return [...s.matchAll(pattern())].map(m=>({...m,original:text.slice(m.index,m.index+m[0].length),role:role(m),side:m[3]})).filter(m=>{
  // A qualified question or scenario isn't an asserted boundary.
  const prefix=s.slice(0,m.index).split(/[。；;，、]/u).at(-1)
  return !hypothet.test(prefix)&&!hypothet.test(m[0])
 })
}
function readRoles(evidence,indexes){
 const rows=[]
 for(const i of indexes){
  const source=evidence[i]
  if(!Number.isSafeInteger(i)||i<0||source?.kind!=='content'||typeof source.quote!=='string')continue
  const text=normalized(source.quote).replace(/\s+/gu,'')
  rows.push({i,text,values:new Set([...text.matchAll(metric())].map(role))})
 }
 return rows
}
const keyKinds=new Set(['fact','proposal','inference'])
// A level has units, not geometry. This is a reviewer hint, not flood mapping.
export function thresholdRoleHints(finding,evidence){
 if(!Array.isArray(evidence)||!Array.isArray(finding?.conclusions))return []
 const cited=new Set(finding.conclusions.filter(c=>keyKinds.has(c?.kind)).flatMap(c=>c.evidenceIndexes??[]))
 const fields=[{target:'finding.answer',text:finding.answer,indexes:cited}]
 for(const [i,c] of finding.conclusions.entries())if(keyKinds.has(c?.kind)&&Array.isArray(c.evidenceIndexes))
  fields.push({target:'finding.conclusions['+i+']',text:c.text,indexes:new Set(c.evidenceIndexes)})
 const results=[],seen=new Set()
 for(const {target,text,indexes} of fields){
  if(typeof text!=='string'||!indexes.size)continue
  const mentions=pins(text)
  if(!mentions.length)continue
  const sources=readRoles(evidence,indexes)
  for(const h of mentions){
   const values=sources.filter(s=>s.values.has(h.role))
   if(!values.length||sources.some(s=>s.text.includes(normalized(h.original).replace(/\s+/gu,''))))continue
   const k=target+'|'+h.original
   if(seen.has(k))continue
   seen.add(k)
   results.push({target,original:h.original,evidenceIndexes:values.slice(0,4).map(s=>s.i),reason:'threshold-geography-needs-source'})
   if(results.length>=8)return results
  }
 }
 return results
}
