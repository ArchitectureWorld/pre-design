import {isDeepStrictEqual} from 'node:util'

const normalize=s=>s.normalize('NFKC').replace(/\s+/gu,'')
const sameText=(a,b)=>typeof a==='string'&&typeof b==='string'&&normalize(a)===normalize(b)
const unique=(s,label)=>s.indexOf(label)>=0&&s.indexOf(label)===s.lastIndexOf(label)
const scopeTerms=line=>normalize(line).replace(/^(?:确认|核实|判定|认定|查明|测算|查证)(?:任何|全部|具体)?/u,'')
 .split(/(?:以及|与|和|及|或|、)/u).filter(v=>v.length>=2)
const guardedExample=/^[（(](?:含|包括|例如|如)[^（）()。；;!?！？\r\n]{8,85}[）)]$/u

// No new facts or scope changes: this is one proposed omission, not approval.
// The host must independently prove the original review receipt and candidate,
// then re-hash and re-review the resulting candidate under the same policy.
export function omitUnsupportedDeferredExample(candidate,review,task){
 const f=candidate?.finding,a=f?.answer,detail=review?.issueDetails?.[0],quote=detail?.original
 if(!f||f.taskId!==task?.id||typeof a!=='string'||a.length>18000||candidate.calculations?.length||
    review?.decision!=='revise'||review?.modelDecision!=='revise'||review.platformGate||
    !Array.isArray(review.issues)||review.issues.length!==1||!isDeepStrictEqual(review.modelIssues,review.issues)||
    !Array.isArray(review.issueDetails)||review.issueDetails.length!==1||detail?.target!=='finding.answer'||
    typeof detail.problem!=='string'||typeof quote!=='string'||!guardedExample.test(quote)||!unique(a,quote)||
    detail.evidenceIndexes?.length||!/(?:删除|去除)(?:该|这一)?(?:括注|括号内(?:的)?举例|括号举例)/u.test(detail.problem)||
    !/(?:不改变|保留|不影响).{0,14}(?:暂缓|范围外|不做)/u.test(detail.problem)||
    !/(?:无直接原文|未获原文支持|没有直接原文|缺少直接依据)/u.test(detail.problem))return null
 // Never remove qualification, authority language, measurements, citations,
 // time, a sentence boundary or a number. Only an unsupported enumerative aside.
 if(/[0-9]|(?:不得|不应|不作为|不等同|未经|以.{1,28}为准|条件|假设|原文|来源|第.{0,3}页|引文|已证|已确认|未核|未确认)/u.test(quote))return null
 const start=a.indexOf(quote),end=start+quote.length
 const clauseStart=Math.max(a.lastIndexOf('。',start),a.lastIndexOf('；',start),a.lastIndexOf('\n',start))+1
 const lead=a.slice(clauseStart,start),tail=a.slice(end)
 if(!/^[，,](?:本轮|本次)(?:按任务范围|按已确认范围)?(?:暂缓|不做|不开展|不确认)/u.test(tail)||lead.length>180)return null
 const adjacent=lead.split(/[，,](?:以及|并且|另有|同时)?/u).at(-1)
 if(!adjacent?.trim())return null
 const scopes=task.scope?.cannotDo
 if(!Array.isArray(scopes)||scopes.length>16||scopes.some(v=>typeof v!=='string'))return null
 const matched=scopes.filter(entry=>{
  const terms=scopeTerms(entry)
  return terms.length>=2&&terms.every(term=>normalize(adjacent).includes(term))
 })
 if(matched.length!==1||sameText(lead.trim(),quote))return null
 return {finding:{...f,answer:a.slice(0,start)+tail},receipt:{kind:'deferred-example-omission-v1',start,end,sourceText:quote,explicitDeferredScope:matched[0]}}
}
