const fail=()=>Object.assign(new Error('修订中的时点、出处或位置关系超出已审依据。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const tokens=text=>text.normalize('NFKC').match(/[-+−]?\d+(?:\.\d+)*/gu)??[]
const ownerPage=/PDF物理第\s*([1-9][0-9]{0,3})\s*页/u
const inlinePage=/(?:物理\s*)?(?:第\s*([1-9][0-9]{0,3})\s*页|页\s*([1-9][0-9]{0,3}))/gu
const id=v=>typeof v==='string'&&v.length>0&&!/https?:\/\//iu.test(v)
export function projectCitationSlot({original,rewritten,evidence,indexes}){
 if(typeof original!=='string'||typeof rewritten!=='string'||!Array.isArray(indexes)||!indexes.length||!Array.isArray(evidence))throw fail()
 const matches=[...original.matchAll(inlinePage)]
 if(matches.length!==1||[...rewritten.matchAll(inlinePage)].length)throw fail()
 const [m]=matches,page=m[1]??m[2]
 const sources=[...new Set(indexes)].filter(i=>Number.isInteger(i)&&i>=0&&evidence[i]?.kind==='content'&&
  id(evidence[i].materialId)&&id(evidence[i].quote)&&ownerPage.exec(evidence[i].locator??'')?.[1]===page)
 if(!sources.length)throw fail()
 const projected=original.slice(0,m.index)+original.slice(m.index+m[0].length)
 if(JSON.stringify(tokens(projected))!==JSON.stringify(tokens(rewritten)))throw fail()
 // The original and page references are kept in an internal note. This is not
 // permission to omit mention of the narrow evidence scope or change qualifiers.
 return {referenceIndexes:sources,internalNote:'引用定位（仅内部）：'+m[0]+'；关联已审索引 '+sources.join('、')+'；原有表述：'+original}
}
const captionOnly=/(?:^|[。；])[^。；]{0,120}(?:文字标签|图例文字|图例标签)/u
const riskyDirect=/(?:周边|两侧|沿岸|沿河|村域|库区|片区).{0,8}(?:分布|覆盖|横跨)|(?:图例|图件|库区|项目).{0,15}(?:确认|证明|提示)[^。；]{0,16}(?:实际分布|空间关系|涉及|占用|落入|覆盖)/u
const negation=/未(?:证实|确认|验证|查明|核实)|不(?:能|代表|证明|作为)|无法|不等于|尚(?:无|未)|未知|不明确|仅为文字/u
export function assertLabelOnlyScope({approved,visible}){
 if(!Array.isArray(approved)||!Array.isArray(visible)||visible.some(x=>typeof x!=='string'))throw fail()
 if(!approved.some(x=>captionOnly.test(x?.text??'')))return
 const clauses=visible.join('。').split(/[。；！？\n]/u).filter(Boolean)
 if(clauses.some(cl=>riskyDirect.test(cl)&&!negation.test(cl)))throw fail()
 // Deliberately not a general factual verifier. Any quantitative/location
 // assertion still needs independently approved material and the standard gate.
}
