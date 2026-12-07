import {projectCitationSlot,assertLabelOnlyScope} from './page-evidence-seam.mjs'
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
export async function reframeArchivedClientPage({projected,remaining,first,second,firstPrompt,makePlan,check,resolveRows,run,signal,evidence,lastAttempt}){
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
 let nextPrompt=prompt,condition=conditionPlan
 if(lastAttempt){
  if(lastAttempt.promptHash!==hash(prompt)||lastAttempt.webReads?.length||!Array.isArray(evidence))throw fail()
  const rejected=read(lastAttempt.response)
  if(Object.keys(rejected).length!==2||rejected?.condition?.id!==todo.id||!rejected.page)throw fail()
  const originalPage=conditionPlan.doc.blocks[todo.address[1]]?.items?.[todo.address[3]]
  if(!originalPage||todo.address.at(-2)!=='paragraphs')throw fail()
  // Precompute the citation-only move. It is wholly candidate-local and the
  // exact original string is retained, not deleted or counted as a claim.
  const reduced=todo.value.replace(/(?:物理\s*)?(?:第\s*[1-9][0-9]{0,3}\s*页|页\s*[1-9][0-9]{0,3})/gu,'')
  const archivedCondition=rejected.condition.text
  const proof=projectCitationSlot({original:todo.value,rewritten:archivedCondition,evidence,indexes:originalPage.evidenceIndexes})
  const guarded=projectCitationSlot({original:todo.value,rewritten:reduced,evidence,indexes:originalPage.evidenceIndexes})
  if(!same(proof,guarded)||guarded.internalNote.length>1550)throw fail()
  const local=structuredClone(conditionPlan.doc),block=local.blocks[todo.address[1]]
  if(!Array.isArray(block.internalNotes)||block.internalNotes.length>=20)throw fail()
  let item=local
  for(const step of todo.address.slice(0,-1))item=item[step]
  if(item[todo.address.at(-1)]!==todo.value)throw fail()
  item[todo.address.at(-1)]=reduced
  block.internalNotes.push(guarded.internalNote)
  condition={doc:local,slots:[{...todo,value:reduced}]}
  const earlier=JSON.parse(prompt.split('任务内容：').at(-1))
  nextPrompt=prompt.split('任务内容：')[0]+
    '证据限制（前次误写过这些内容，请逐句复查）：村名或图例只代表图上出现过对应文字，不能据此确认村庄在水库周边实际分布、相互位置、界线、管控覆盖或实际相交。没有已核坐标和面域时，不要写“周边分布”“涉及这些管控要素”或“范围尚未落实”；准确表达为现阶段无法判定。历史资料的事实与当前不可确认的状态分开。文化条件只说明引述的历史段落，不能扩张为全份资料无记录。引用定位由平台写入内部，不在可见正文里抄页码或文件名；其余年份、数量和单位必须保持。不可采用旧误写正文。任务内容：'+
    JSON.stringify({...earlier,condition:{id:todo.id,original:reduced}})
 }
 const answer=await run(nextPrompt)
 if(answer?.webReads?.length)throw fail()
 const result=read(answer?.response)
 if(Object.keys(result).length!==2||!result.page||!result.condition)throw fail()
 // Update both scoped targets in memory. The final result must still pass the exact original validator.
 if(lastAttempt){
  assertLabelOnlyScope({approved:reframe.facts,visible:[result.page.title,...(result.page.paragraphs??[])]})
  if(typeof result.condition?.text!=='string'||/(?:全卷|全册|整份|现有记载(?:均)?未涉及|资料(?:一律|均)?未涉及)/u.test(result.condition.text)||
    !/(?:未(?:核实|核定|确认|明确)|尚(?:无|未)|未知)/u.test(result.condition.text))throw fail()
 }
 const withCondition=JSON.parse(applyCopySlots(condition,JSON.stringify({edits:[result.condition]})))
 const final=JSON.stringify(applyInventoryReframe({...reframe,doc:withCondition},result.page))
 const after=await check(final)
 if(!Array.isArray(after)||after.length)throw fail()
 return {response:final,modelCalls:1,eventCount:answer.eventCount??0}
}
