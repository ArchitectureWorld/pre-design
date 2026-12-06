const classes = new Set(['user_statement','user_requirement','user_preference','user_decision'])
const hash = /^[a-f0-9]{64}$/u

// Separate archive record IDs do not make an identical source span ambiguous.
// Only collapse rows when every source/provenance field consumed downstream agrees.
export function uniqueRegistrationSource(records, sourceId, {quote,startLine,endLine}) {
  if (!Array.isArray(records) || typeof quote!=='string' || !quote.trim() ||
      !Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) ||
      startLine<1 || endLine<startLine) return null
  const matching=records.filter(r=>r?.status==='active'&&typeof r.recordId==='string'&&r.recordId.trim()&&classes.has(r.informationClass)&&
    r.evidence?.sourceId===sourceId&&r.evidence.sourceKind==='metadata'&&r.evidence.quote===quote&&
    r.evidence.startLine===startLine&&r.evidence.endLine===endLine)
  if(!matching.length||matching.some(r=>!hash.test(r.evidence.sourceHash??'')))return null
  const first=matching[0]
  if(matching.some(r=>r.informationClass!==first.informationClass||r.evidence.sourceHash!==first.evidence.sourceHash))return null
  return matching.reduce((a,b)=>b.recordId<a.recordId?b:a)
}

export function registrationLocatorCandidates(records,sourceId) {
  const distinct=new Map()
  for(const r of records??[]) {
    const e=r?.evidence
    if(r?.status!=='active'||typeof r.recordId!=='string'||!r.recordId.trim()||!classes.has(r.informationClass)||e?.sourceId!==sourceId||e.sourceKind!=='metadata'||
      typeof e.quote!=='string'||!e.quote.trim()||!Number.isSafeInteger(e.startLine)||!Number.isSafeInteger(e.endLine)||e.startLine<1||e.endLine<e.startLine)continue
    const location=e.startLine+':'+e.endLine
    const variants=distinct.get(location)??new Map()
    variants.set(e.quote,e)
    distinct.set(location,variants)
  }
  return [...distinct.values()].flatMap(variants=>{
    if(variants.size!==1)return []
    const [e]=variants.values()
    return uniqueRegistrationSource(records,sourceId,e)?[e]:[]
  })
}
