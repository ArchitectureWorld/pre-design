import {createHash} from 'node:crypto'
import {applyCopySlots} from './scoped-copy.mjs'
import {publicCopyIssue} from '../workflow-public-copy.mjs'
const fail=()=>Object.assign(new Error('归档校订回执未能按原问题逐项复用。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const sha=s=>createHash('sha256').update(s).digest('hex')
export function splitBoundCopyArchive(plan,oldTurn,originalPrompt){
 if(typeof originalPrompt!=='string'||!originalPrompt||oldTurn?.promptHash!==sha(originalPrompt)||!Array.isArray(oldTurn.webReads)||
    oldTurn.webReads.length||typeof oldTurn.response!=='string'||oldTurn.response.length>12000)throw fail()
 let v
 try{v=JSON.parse(oldTurn.response.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''))}catch{throw fail()}
 if(!v||Object.keys(v).length!==1||!Array.isArray(v.edits)||v.edits.length!==plan.slots.length)throw fail()
 const byId=new Map(v.edits.map(x=>[x?.id,x]))
 if(byId.size!==plan.slots.length)throw fail()
 const accepted=[], residual=[]
 for(const slot of plan.slots){
  const edit=byId.get(slot.id)
  if(!edit||Object.keys(edit).length!==2||typeof edit.text!=='string')throw fail()
  try{applyCopySlots({doc:plan.doc,slots:[slot]},JSON.stringify({edits:[edit]}));accepted.push(edit)}
  catch(error){
   if(error?.code!=='SOURCE_ONLY_EDITORIAL')throw error
   const category=publicCopyIssue(edit.text,{strict:true})?.category
   residual.push({id:slot.id,field:slot.field,original:slot.value,failedCandidate:edit.text,
    problem:category??'范围、数值或格式不符',mustRemove:[...new Set(slot.value.match(/原件|现场航拍|现状航拍|场景概念/gu)??[])],
    chapterLead:!!slot.mirror})
  }
 }
 if(!accepted.length||!residual.length||residual.length>6)throw fail()
 // The return value is a candidate, never a publishable result. It needs a
 // successful full-validator check after new residual text is combined.
 return {accepted,residual}
}
export function residualCopyPrompt(residual,{max=6}={}){
 if(!Array.isArray(residual)||!residual.length||![6,16].includes(max)||residual.length>max)throw fail()
 return '只重写以下被原审核退回的文字，每条使用原 ID。明确禁用“原件、现状航拍、场景概念”；不要改成同义的来源盘点、任务要求、制作方式或工作清单。写项目对象、已知事实、实际限制、可行方向及触发前提。若原句同时写历史记录与当前未知，用两句分别陈述历史事实和当前仍未知的约束，避免“不能据此推定”和“后续需查”的制作口吻；不要删掉限制。表头写列的真实含义，不得原样返回退回词。严格保留原数值、单位、日期、对象与强弱措辞；不凭空增加事实，不把历史记录写成当前实测。只输出 JSON {"edits":[{"id":"text-1","text":"修订内容"}]}，不带其它键。待修位置：'+JSON.stringify(residual)
}
export function mergeResidualCopy(accepted,residual,raw){
 let out
 try{out=JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''))}catch{throw fail()}
 if(!out||Object.keys(out).length!==1||!Array.isArray(out.edits)||out.edits.length!==residual.length)throw fail()
 const allowed=new Set(residual.map(x=>x.id))
 for(const e of out.edits){
  if(!e||Object.keys(e).length!==2||!allowed.delete(e.id)||typeof e.text!=='string')throw fail()
 }
 if(allowed.size)throw fail()
 return JSON.stringify({edits:[...accepted,...out.edits]})
}
