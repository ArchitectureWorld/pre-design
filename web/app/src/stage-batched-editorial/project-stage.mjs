import {exactConditionalTextProjection} from './qualitative-textual-projection.mjs'
import {runEditorialBatches,scopedBatchLimitMessage} from './run-batches.mjs'
const fail=()=>Object.assign(new Error('阶段稿的修订边界或证据已变化；未保存改稿。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
export {scopedBatchLimitMessage}
const key=x=>JSON.stringify([x.target,x.field,x.category,x.statement,x.instruction])
const sameSet=(x,y)=>x.length===y.length&&JSON.stringify(x.map(key).sort())===JSON.stringify(y.map(key).sort())
export async function repairProjectStage({original,makePlan,check,revise,resolveRows,evidence,signal,clientReframe}){
 const originalIssues=await check(original)
 if(!Array.isArray(originalIssues)||!originalIssues.length||originalIssues.length>32)throw fail()
 const plan=makePlan(original,originalIssues)
 if(plan.ids.length<=6&&originalIssues.length<=16)throw fail()
 const visual=originalIssues.filter(x=>x.category==='page-visual'),repaired=new Set(),doc=plan.source
 if(visual.length>6)throw fail()
 for(const x of visual){
  const match=String(x.target).match(/^(outline-\d{2}-\d+)-item-([1-9]\d*)$/u)
  if(!match||x.field!=='定性图件'||repaired.has(x.target))throw fail()
  const [,block,n]=match,i=Number(n)-1,row=doc.blocks.find(b=>b.id===block),page=row?.items?.[i]
  if(!page||!Array.isArray(page.evidenceIndexes)||!page.evidenceIndexes.length)throw fail()
  const {refs,conclusions}=resolveRows(page.researchRefs)
  if(!Array.isArray(conclusions)||conclusions.some(c=>!c?.evidenceIndexes?.length))throw fail()
  const indexes=[...new Set(conclusions.flatMap(c=>c.evidenceIndexes))]
  if(!indexes.length||indexes.some(j=>!Number.isInteger(j)||!evidence[j]?.quote||evidence[j]?.url||
    ['official_public','official_policy','internal_note'].includes(evidence[j].kind)))throw fail()
  const bound=[...new Set([...page.evidenceIndexes,...indexes])]
  if(bound.length>80)throw fail()
  const reason=String(x.instruction??'').split(' 根据已审结论修正图件选择或对应结构；')[0]
  const fixed=exactConditionalTextProjection({...page,researchRefs:refs,evidenceIndexes:bound},conclusions,{code:'WORKFLOW_INVALID',message:reason})
  if(!fixed)throw fail()
  row.items[i]=fixed;repaired.add(x.target)
 }
 const projected=JSON.stringify(doc), remaining=await check(projected)
 if(!Array.isArray(remaining)||remaining.some(x=>!['汇报用语','调研安排'].includes(x.category))||
    !sameSet(remaining.filter(x=>!repaired.has(x.target)),originalIssues.filter(x=>!repaired.has(x.target))))throw fail()
 if(clientReframe)return clientReframe({projected,remaining})
 if(!remaining.length)return {response:projected,modelCalls:0,eventCount:0}
 return runEditorialBatches({original:projected,makePlan,check,revise,signal,previouslyEligible:true})
}
