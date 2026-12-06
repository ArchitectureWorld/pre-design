import {decisionIssues} from './report-decision-gate.mjs'
import {isDeepStrictEqual} from 'node:util'

const risk=/第?[一二三四五六七八九十0-9]+期|已(?:安排|列入|明确|确定|批准|排期)|正式启动|正式开工|[12][0-9]{3}年\s*[0-9]{1,2}月|[12][0-9]{3}[-/.][0-9]{1,2}[-/.][0-9]{1,2}/u
const tentative=/待(?:核|摸底|调查|确认)|暂(?:缓|未定)|未(?:确认|明确|安排)|备选|拟|可讨论/u
const issueFor=(row,c)=>({target:c.pageId,field:'整册分期决策',category:'report-structure',
 instruction:'给「'+row.object+'」已列入方案的动作注明分期；尚未安排则标为保留。'})
const signature=({target,field,category,instruction})=>JSON.stringify([target,field,category,instruction])
const knownPhase=z=>z==null
function copyFields(x){
 return [x.title,...(x.paragraphs??[]),...(x.points??[]),...(x.textBlocks??[]).map(r=>r.text),
   ...(x.table?.rows??[]).flat(),...(x.timeline?.events??[]).flatMap(e=>[e.label,e.description]),...(x.diagram?.nodes??[]).map(n=>n.label)]
   .filter(z=>typeof z==='string').join('\n')
}

// Only idempotent editing of an archived proposal, never a schedule assignment.
// The caller must use the actual final native gate feedback, then validate the complete result again.
export function repairUnscheduledArchiveDecisions(response,pending){
 if(typeof response!=='string'||response.length>2_000_000||!Array.isArray(pending)||!pending.length||pending.length>12)return
 let payload
 try{payload=JSON.parse(response.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''))}catch{return}
 const ledger=payload?.editorial?.decisionLedger
 if(!Array.isArray(payload?.blocks)||!Array.isArray(ledger)||!ledger.length)return
 const pages=new Map()
 const blocks=payload.blocks.map(b=>({...b,items:(b.items??[]).map((item,i)=>{
  const id=b.id+'-item-'+(i+1)
  if(b.publication!=='notes-only'&&!b.illustrative&&item.pageRole!=='transition')pages.set(id,item)
  return {...item,id}
 })}))
 let before
 try{before=decisionIssues(ledger,blocks)}catch{return}
 const pendingKeys=pending.map(signature).sort()
 if(new Set(pendingKeys).size!==pending.length||!isDeepStrictEqual(before.map(signature).sort(),pendingKeys))return
 const wanted=new Set(pendingKeys),edits=[]
 for(const [ri,row] of ledger.entries()){
  for(const [ci,c] of row.claims.entries()){
   const key=signature(issueFor(row,c))
   if(!wanted.has(key))continue
   const item=pages.get(c.pageId)
   if(!item||c.step!=='survey'||c.when!=='proposed'||c.phase!==null||
      !row.claims.some(z=>z.step==='reserve'&&z.when==='deferred'&&z.phase===null)||
      row.claims.some(z=>!knownPhase(z.phase)||['build','fund','operate','trial'].includes(z.step)&&z.when==='proposed'))return
   const context=copyFields(item)
   if(!tentative.test(context)||risk.test(context))return
   wanted.delete(key)
   edits.push([ri,ci])
  }
 }
 if(wanted.size||edits.length!==pending.length)return
 const next=structuredClone(payload)
 for(const [ri,ci] of edits)next.editorial.decisionLedger[ri].claims[ci].when='deferred'
 if(decisionIssues(next.editorial.decisionLedger,blocks).length)return
 return {count:edits.length,response:JSON.stringify(next)}
}
