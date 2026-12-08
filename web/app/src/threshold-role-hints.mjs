const metrics='校核洪水位|设计洪水位|校核潮位|设计潮位|设计水位'
const mark='(以下|以上)'
const place='(?:的)?(?:空间|范围|场地|地块|区域|岸段|地区)?'
const meaning='(?:受[^。；;，、]{0,12}约束|属于[^。；;，、]{1,20}|(?:划入|纳入|禁止)[^。；;，、]{1,20}|(?:为|是)[^。；;，、]{1,18}(?:边界|范围))'
const pattern=()=>new RegExp('('+metrics+')\\s*(\\d+(?:\\.\\d+)?)\\s*[m米]\\s*'+mark+place+meaning,'gu')
const reference=()=>new RegExp('('+metrics+'|(?:该|上述|所述|这一)(?:高程|标高|水位|潮位))\s*'+mark+place+meaning,'gu')
const metric=()=>new RegExp('('+metrics+')\\s*(\\d+(?:\\.\\d+)?)\\s*[m米]','gu')

// Match an asserted use of a derived footprint, not mention of a possible study.
const derivedFootprint=()=>new RegExp('('+metrics+')\\s*(\\d+(?:\\.\\d+)?)\\s*[m米]\\s*(?:[（(][^）)\\n]{1,24}[）)])?\\s*(?:(?:所)?(?:对应|确定|形成|划定|圈定|推定|覆盖)的?)?\\s*(?:可能|潜在|预测|推定)?(?:淹没|漫溢|洪水影响|影响)(?:的)?(?:范围|边界|区|带)\\s*(?:构成|属于|是|为|按|纳入|划入|作为)[^。；;，、\\n：:]{1,36}','gu')
const hypothet=/若|如果|假定|假设|情景|是否|尚待|不等于|无法确认|不得视为/u
const normalized=s=>s.replace(/[０-９]/gu,c=>String(c.charCodeAt(0)-0xff10)).replace(/．/gu,'.')
const role=m=>m[1]+'|'+m[2]
function pins(text){
 const s=normalized(text), mentions=[]
 const notAssertion=(m)=>{
  const prefix=s.slice(0,m.index).split(/[。；;，、]/u).at(-1)
  return hypothet.test(prefix)||hypothet.test(m[0])
 }
 for(const m of s.matchAll(pattern()))if(!notAssertion(m))mentions.push({original:text.slice(m.index,m.index+m[0].length),roles:[role(m)],reference:false})
 for(const m of s.matchAll(derivedFootprint())){
  if(!notAssertion(m)&&!/(?:尚无|待核|待确认|未确认|未划定|需核|不应|不等于|不能|不作为)/u.test(m[0]))
   mentions.push({original:text.slice(m.index,m.index+m[0].length),roles:[role(m)]})
 }
 for(const m of s.matchAll(reference())){
  if(notAssertion(m))continue
  const before=s.slice(0,m.index).split(/[。；;\n]/u).at(-1).slice(-145)
  const history=[...before.matchAll(metric())]
  const label=new RegExp('^(?:'+metrics+')$','u').test(m[1])?m[1]:null
  const prior=label?history.filter(h=>h[1]===label).slice(-1):history.slice(-3)
  if(prior.length)mentions.push({original:text.slice(m.index,m.index+m[0].length),roles:[...new Set(prior.map(role))],reference:true})
 }
 return mentions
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
   const values=sources.filter(s=>h.roles.some(r=>s.values.has(r)))
   const phrase=normalized(h.original).replace(/\s+/gu,'')
   const directlySupported=h.reference?values.some(s=>s.text.split(/[。；;\n]/u).some(clause=>clause.includes(phrase)&&
    [...clause.matchAll(metric())].some(m=>h.roles.includes(role(m))))):sources.some(s=>s.text.includes(phrase))
   if(!values.length||directlySupported)continue
   const k=target+'|'+h.original
   if(seen.has(k))continue
   seen.add(k)
   results.push({target,original:h.original,evidenceIndexes:values.slice(0,4).map(s=>s.i),reason:'threshold-geography-needs-source'})
   if(results.length>=8)return results
  }
 }
 return results
}
