import {nextEditorialBatch} from './batches.mjs'
import {makeCopySlots,applyCopySlots} from './scoped-copy.mjs'
export const scopedBatchLimitMessage='剩余问题超出一次局部收尾的范围。'
const fail=()=>Object.assign(new Error('分批文案返修未通过原检查；保留旧稿。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const issueKey=x=>JSON.stringify([x.target,x.field,x.category,x.statement])
const multiset=values=>{
 const out=new Map()
 for(const item of values){const key=issueKey(item);out.set(key,(out.get(key)??0)+1)}
 return out
}
const fits=(actual,expected)=>actual.size===expected.size&&[...actual].every(([k,n])=>expected.get(k)===n)
export async function runEditorialBatches({original,makePlan,check,revise,signal,previouslyEligible=false}){
 let response=original,issues=await check(response),modelCalls=0,eventCount=0
 if(!Array.isArray(issues)||!issues.length||issues.length>32||issues.some(x=>!['汇报用语','调研安排'].includes(x?.category)))throw fail()
 const initial=makePlan(response,issues)
 if(!previouslyEligible&&initial.ids.length<=6&&issues.length<=16)throw fail()
 // Reject every unsupported address before reserving any model work.
 makeCopySlots(response,issues)
 for(let i=0;i<3&&issues.length;i++){
  signal?.throwIfAborted()
  const {selected,deferred}=nextEditorialBatch(makePlan(response,issues))
  const plan=makeCopySlots(response,selected)
  if(plan.slots.length>16)throw fail()
  const output=await revise(plan.slots.map(({id,value,field,mirror})=>({id,text:value,field,chapterLead:!!mirror})),{signal,copyPlan:plan})
  if(output?.webReads?.length)throw fail()
  const updated=applyCopySlots(plan,output?.response)
  const remaining=await check(updated)
  if(!Array.isArray(remaining)||!fits(multiset(remaining),multiset(deferred)))throw fail()
  response=updated;issues=remaining
  modelCalls+=1;eventCount+=output?.eventCount??0
 }
 if(issues.length)throw fail()
 return {response,modelCalls,eventCount}
}
