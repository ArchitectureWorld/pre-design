import {createHash} from 'node:crypto'
import {nextEditorialBatch} from './batches.mjs'
import {makeCopySlots,applyCopySlots} from './scoped-copy.mjs'
import {splitBoundCopyArchive,residualCopyPrompt} from './residual.mjs'
import {inventoryReframePlan,applyInventoryReframe,buildInventoryReframePrompt} from './inventory-reframe.mjs'
const fail=()=>Object.assign(new Error('资料清单页修订无法与原归档逐项对应；未保存。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const hash=s=>createHash('sha256').update(s).digest('hex')
function readEdits(reply,prompt,allowed){
 if(reply?.promptHash!==hash(prompt)||!Array.isArray(reply.webReads)||reply.webReads.length)throw fail()
 const body=read(reply.response)
 if(Object.keys(body).length!==1||!Array.isArray(body.edits)||body.edits.length!==allowed.length)throw fail()
 const ids=new Set(allowed)
 for(const x of body.edits)if(!x||Object.keys(x).length!==2||!ids.delete(x.id)||typeof x.text!=='string')throw fail()
 return body.edits
}
function read(s){
 if(typeof s!=='string'||!s||s.length>12000)throw fail()
 let value;try{value=JSON.parse(s.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''))}catch{throw fail()}
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail();return value
}
const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
const key=i=>[i.target,i.field,i.category,i.statement]
export async function reframeArchivedClientPage({projected,remaining,first,second,firstPrompt,makePlan,check,resolveRows,run,signal}){
 signal?.throwIfAborted()
 const {selected,deferred}=nextEditorialBatch(makePlan(projected,remaining))
 if(deferred.length!==1||deferred[0].field!=='页结论'||deferred[0].category!=='调研安排')throw fail()
 const plan=makeCopySlots(projected,selected)
 const wire=plan.slots.map(({id,value,field,mirror})=>({id,text:value,field,chapterLead:!!mirror}))
 const a=splitBoundCopyArchive(plan,first,firstPrompt(wire))
 const secondEdits=readEdits(second,residualCopyPrompt(a.residual),a.residual.map(r=>r.id))
 const retained=[...a.accepted],ids=new Set(a.accepted.map(x=>x.id)),rejected=[]
 for(const edit of secondEdits){
  const slot=plan.slots.find(s=>s.id===edit.id)
  if(!slot||ids.has(edit.id))throw fail()
  try{applyCopySlots({doc:plan.doc,slots:[slot]},JSON.stringify({edits:[edit]}));retained.push(edit);ids.add(edit.id)}
  catch(e){if(e?.code!=='SOURCE_ONLY_EDITORIAL')throw e;rejected.push(slot)}
 }
 const missing=rejected[0]
 if(rejected.length!==1||missing.field!=='表格内容'||!same(missing.address.slice(-3),['table','columns',0]))throw fail()
 const sourceTarget=plan.doc.blocks[missing.address[1]]?.id+'-item-'+(missing.address[3]+1)
 const issue=selected.find(x=>x.target===sourceTarget&&x.field==='表格内容'&&x.statement===missing.value)
 if(!issue||deferred[0].target===sourceTarget)throw fail()
 const withCopy=applyCopySlots({doc:plan.doc,slots:plan.slots.filter(s=>ids.has(s.id))},JSON.stringify({edits:retained}))
 const outstanding=await check(withCopy)
 if(!Array.isArray(outstanding)||outstanding.length!==2||![issue,deferred[0]].every(x=>outstanding.some(y=>same(key(x),key(y)))))throw fail()
 const reframe=inventoryReframePlan(JSON.parse(withCopy),issue,refs=>resolveRows(refs).conclusions)
 const conditionPlan=makeCopySlots(withCopy,deferred)
 if(conditionPlan.slots.length!==1||conditionPlan.slots[0].mirror)throw fail()
 const todo=conditionPlan.slots[0]
 const prompt='同一次有界校订，只输出一个对象：{"page":{"title":"标题","paragraphs":["第一段","第二段"]},"condition":{"id":"text-1","text":"修订正文"}}。保留数值、单位、历史口径、真实限制和条件，不使用制作过程措辞，内容缺失不自行补造。\n'+
  buildInventoryReframePrompt(reframe).split('只返回对象')[0]+'条件正文须区分已知和仍未核定，不能把可能性写为现状，不删原限制，不写“不能据此”或“后续需查”。\n'+
  '任务内容：'+JSON.stringify({page:reframe.page,approved:reframe.facts,condition:{id:todo.id,original:todo.value}})
 signal?.throwIfAborted()
 const answer=await run(prompt)
 if(answer?.webReads?.length)throw fail()
 const result=read(answer?.response)
 if(Object.keys(result).length!==2||!result.page||!result.condition)throw fail()
 // Update both scoped targets in memory. The final result must still pass the exact original validator.
 const withCondition=JSON.parse(applyCopySlots(conditionPlan,JSON.stringify({edits:[result.condition]})))
 const final=JSON.stringify(applyInventoryReframe({...reframe,doc:withCondition},result.page))
 const after=await check(final)
 if(!Array.isArray(after)||after.length)throw fail()
 return {response:final,modelCalls:1,eventCount:answer.eventCount??0}
}
