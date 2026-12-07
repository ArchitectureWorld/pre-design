// Partition a complete, existing editorial plan into disjoint bounded passes.
// Keeps all header-dependent work in one pass so independent chunks cannot
// independently rewrite a lead, title or decision ledger.
export function nextEditorialBatch(plan, {maxBlocks=6,maxIssues=16}={}) {
  const invalid=()=>{throw new TypeError('Editorial feedback cannot be partitioned without splitting a jointly reviewed field')}
  if(!Number.isSafeInteger(maxBlocks)||!Number.isSafeInteger(maxIssues)||maxBlocks<1||maxBlocks>6||maxIssues<1||maxIssues>16)invalid()
  const {ids,issues,headerKeys}=plan??{}
  if(!Array.isArray(ids)||!Array.isArray(issues)||!Array.isArray(headerKeys)||!issues.length||new Set(ids).size!==ids.length)invalid()
  const sites=new Map(ids.map(id=>[id,[]]))
  const global=[]
  for(const issue of issues){
    if(issue?.target==='标题'||issue?.field==='整册分期决策'){global.push(issue);continue}
    const id=typeof issue?.target==='string'&&issue.target.replace(/-item-[1-9]\d*$/u,'')
    if(!sites.has(id))invalid()
    sites.get(id).push(issue)
  }
  if([...sites.values()].some(v=>!v.length)||(global.length&&!headerKeys.length))invalid()
  const tied=new Set()
  for(const [id,items] of sites) if(items.some(x=>x.field==='汇报结构'))tied.add(id)
  if(headerKeys.length){
    if(headerKeys.some(x=>!['reportTitle','subtitle','chapterLeads','decisionLedger','editorial'].includes(x)))invalid()
    // A whole-editorial or ledger rewrite has broad coupling; do not split it.
    if(headerKeys.includes('editorial')||headerKeys.includes('decisionLedger'))for(const id of ids)tied.add(id)
  }
  const take=new Set(tied)
  let count=global.length+[...tied].reduce((n,id)=>n+sites.get(id).length,0)
  if(take.size>maxBlocks||count>maxIssues)invalid()
  const ordered=[...sites]
  for(const [id,rows] of ordered){
    if(take.has(id))continue
    if(rows.length>maxIssues)invalid()
    if(take.size===maxBlocks||count+rows.length>maxIssues)continue
    take.add(id);count+=rows.length
  }
  const selected=new Set([...global,...[...take].flatMap(id=>sites.get(id))])
  if(!selected.size)invalid()
  return {selected:issues.filter(x=>selected.has(x)),deferred:issues.filter(x=>!selected.has(x))}
}
