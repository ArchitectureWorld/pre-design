// W01/W02/Q03: checks the current public report, never alters the project's decisions.
const phaseName=/^(?:第)?(?:[1-9]\d?|[一二三四五六七八九]|[一二三四五六七八九]?十[一二三四五六七八九]?)期$/u
const normalize=s=>s.normalize('NFKC').replace(/\s+/gu,'')
const publicItems=blocks=>blocks.filter(b=>b.publication!=='notes-only'&&!b.illustrative)
 .flatMap(b=>(b.items??[]).filter(i=>i.pageRole!=='transition').map(item=>({chapter:b.chapterId,item})))
const copy=item=>[item.title,...item.paragraphs??[],...item.points??[],...(item.table?.rows??[]).flat(),...(item.timeline?.events??[]).flatMap(e=>[e.label,e.description]),...(item.diagram?.nodes??[]).map(n=>n.label)].filter(Boolean).map(normalize)
const statuses=new Set(['proposed','conditional','deferred'])
const digit=k=>'一二三四五六七八九'.indexOf(k)+1
function phase(value){
 if(!value)return null
 const label=value.replace(/^第|期$/gu,'')
 if(/^\d+$/u.test(label))return Number(label)
 const [tens,ones]=label.split('十')
 return ones===undefined?digit(tens):10*(digit(tens)||1)+digit(ones)
}
export function decisionIssues(ledger,blocks){
 const pages=publicItems(blocks)
 const pageById=new Map(pages.map(({item})=>[item.id,item]))
 const issues=[]
 const add=(target,instruction)=>{
  if(!issues.some(q=>q.target===target&&q.instruction===instruction))
   issues.push({target,field:'整册分期决策',category:'report-structure',instruction})
 }
 const groups=new Map()
 for(const row of ledger??[]){
  const object=normalize(row.object)
  for(const claim of row.claims){
   const {pageId,step,when}=claim
   const item=pageById.get(pageId)
   if(!item){add('标题','分期决策表引用了不存在的公开页 '+pageId+'，改用对应节的实际页序。');continue}
   if(!copy(item).some(part=>part.includes(object)))add(pageId,'分期决策表中的对象「'+row.object+'」未见于该页：使用原称对应的页，不补造原文。')
   if(!statuses.has(when))continue
   if(when==='conditional'&&!(claim.condition??row.condition)?.trim())add(pageId,'给「'+row.object+'」写清尚未满足的启动条件。')
   if(claim.phase&&!phaseName.test(claim.phase))add(pageId,'分期决策只用一期、二期等明确编号，未定填 null。')
   if(when==='proposed'&&!claim.phase)add(pageId,'给「'+row.object+'」已列入方案的动作注明分期；尚未安排则标为保留。')
   if(when==='deferred'&&claim.phase)add(pageId,'「'+row.object+'」的保留项不能同时列入确定分期。')
   const key=object+'|'+step
   if(!groups.has(key))groups.set(key,[])
   groups.get(key).push({...claim,phase:phase(claim.phase),object:row.object,condition:claim.condition??row.condition})
  }
 }
 for(const claims of groups.values()){
  const first=claims[0], proposed=claims.filter(c=>c.when==='proposed')
  const distinctPhases=new Set(claims.filter(c=>c.phase).map(c=>c.phase))
  const conditions=new Set(claims.filter(c=>c.when==='conditional'&&c.condition).map(c=>normalize(c.condition)))
  const statusConflict=proposed.length>0&&claims.some(c=>c.when!=='proposed')
  if(distinctPhases.size>1||statusConflict||conditions.size>1)for(const c of claims)
   add(c.pageId,'统一「'+first.object+'」同一动作的分期、采用状态与前置条件：'+claims.map(x=>x.pageId).filter((x,i,a)=>a.indexOf(x)===i).join('、')+'。只预留、方案设计、实际建设、开放运营分开记。')

 }
 return issues
}
