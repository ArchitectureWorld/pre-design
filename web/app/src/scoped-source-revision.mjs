import {isDeepStrictEqual as same} from 'node:util'
const once=(s,x)=>typeof s==='string'&&s.indexOf(x)>=0&&s.indexOf(x)===s.lastIndexOf(x)
const plain=s=>s.normalize('NFKC').replace(/\p{White_Space}+/gu,'').replace(/[−—－]/gu,'-')
const table=/表\s*\d+(?:[.．]\d+){1,3}\s*[-—－]\s*\d+/u
const place=/([\d０-９]+(?:[.．][\d０-９]+)?)\s*(km|千米|公里)/iu
const villages=/([\d０-９]+)\s*(?:个(?:行(政)村)?|(?:个)?村)/u
const safeScope='(?:承雨|汇水|集水)(?:流域|范围|区)'
const literal=s=>s.replace(/[.*+?^$${}()|[\]\\]/gu,'\\$&')
const sized=/(?:\d|[０-９])/
const targetIndex=s=>/^finding\.conclusions\[(0|[1-9]\d{0,2})\]$/u.exec(s??'')?.[1]
export function bindScopedSourceRevision({candidate,verdict,evidence,digest}){
 if(!candidate||typeof digest!=='function'||!Array.isArray(evidence)||verdict?.decision!=='revise'||verdict.modelDecision!=='revise'||
    !same(verdict.issues,verdict.modelIssues)||!Array.isArray(verdict.issueDetails)||!verdict.issueDetails.length||
    verdict.issues.length!==verdict.issueDetails.length||verdict.platformGate)return null
 const {candidateHash,...body}=candidate
 if(digest(body)!==candidateHash)return null
 const edits=[],deferredIssues=[],targets=new Set()
 for(const issue of verdict.issueDetails){
  const {target,original,problem}=issue??{},idx=targetIndex(target),slot=idx===undefined?null:candidate.finding?.conclusions?.[Number(idx)]
  if(typeof original!=='string'||!original||original.length>160||typeof problem!=='string'||targets.has(target))return null
  targets.add(target)
  if(!slot){
   const gapIndex=/^finding\.gaps\[(0|[1-9]\d{0,2})\]$/u.exec(target??'')?.[1], gap=candidate.finding?.gaps?.[+gapIndex]
   const named=/^影响(?:方案|报告|文档)引用的(保护区(?:(?!已核实|已批准).){1,70}适用性判断)$/u.exec(original)
   if(gapIndex!==undefined&&named&&once(gap,original)&&/原文|证据|来源/u.test(problem)&&/未|缺|无/u.test(problem)&&
      /未核|未确认|无可核/u.test(gap)&&/后复核/u.test(gap)){
    edits.push({mode:'unproven-document-attribution',target,index:+gapIndex,original,replacement:'影响'+named[1],evidenceIndexes:[]})
   }else deferredIssues.push({target,reason:'unclassified'})
   continue
  }
  if(!once(slot.text,original))return null
  const bindings=slot.evidenceIndexes??[]
  const quotes=bindings.map(i=>evidence[i]).filter(e=>e?.kind==='content'&&e.quote&&(e.pages?.some(n=>Number.isSafeInteger(n)&&n>0)||Number.isSafeInteger(e.startLine)&&Number.isSafeInteger(e.endLine)&&e.startLine>0&&e.endLine>=e.startLine))
  const ref=table.exec(original)?.[0]
  if(slot.kind==='fact'&&ref&&!sized.test(original.replace(ref,''))&&quotes.length===bindings.length&&quotes.length&&
     !quotes.some(q=>plain(q.quote).includes(plain(ref)))){
   edits.push({mode:'unlisted-table-id',target,index:+idx,original,evidenceIndexes:[...bindings]})
   continue
  }
  const distance=place.exec(original),count=villages.exec(original)
  const cited=issue.evidenceIndexes??[]
  if(slot.kind==='inference'&&distance&&count&&/沿线|下游/u.test(original)&&cited.length===1&&bindings.includes(cited[0])){
   const anchor=evidence[cited[0]],source=anchor?.kind==='content'&&plain(anchor.quote??'')
   const length=plain(distance[0]),n=plain(count[1]),matchRange=new RegExp(safeScope+'[^，。；]{0,15}涉及[^，。；]{0,12}'+literal(n)+'(?:个|村)','u')
   const whole=new RegExp('(?:干流|河道)全长(?:约)?'+literal(length),'iu')
   const reach=new RegExp('自[^，。；]{1,32}水库出库[\\s\\S]{0,140}?入([\\p{Script=Han}]{1,11}(?:河|江))[，,]?全长(?:约)?'+literal(length),'iu').exec(source||'')
   if(source&&(reach||whole.test(source))&&matchRange.test(source)&&
       !/沿线(?:行政村|涉及)/u.test(source)){
    edits.push({mode:'channel-catchment-relation',target,index:+idx,original,evidenceIndexes:[cited[0]],length,n,scopeTerm:matchRange.exec(source)?.[0]?.match(new RegExp('^'+safeScope,'u'))?.[0],...(reach?{reachEnd:reach[1]}:{})})
    continue
   }
  }
  deferredIssues.push({target,reason:'source-relation-not-proven'})
 }
 return edits.length?{taskId:candidate.finding.taskId,candidateHash,edits,deferredIssues}:null
}
export function applyScopedSourceRevision({candidate,verdict,evidence,digest,plan,packet}){
 const expected=bindScopedSourceRevision({candidate,verdict,evidence,digest})
 if(!expected||!same(expected,plan)||!packet||Object.keys(packet).sort().join(',')!=='candidateHash,edits,taskId'||
    packet.taskId!==plan.taskId||packet.candidateHash!==plan.candidateHash||!Array.isArray(packet.edits)||packet.edits.length!==plan.edits.length)return null
 const by=new Map(packet.edits.map(x=>[x?.target,x]))
 if(by.size!==plan.edits.length)return null
 const {candidateHash,...body}=structuredClone(candidate)
 for(const change of plan.edits){
  const edit=by.get(change.target),text=edit?.replacement
  if(!edit||Object.keys(edit).sort().join(',')!=='replacement,target'||typeof text!=='string'||!text||text.length>140||
      text===change.original||/\r|\n|。|[?？!！]/u.test(text))return null
  if(change.mode==='unlisted-table-id'&&!/^(?:该)?方案(?:原文)?(?:中)?记载$/u.test(text))return null
  if(change.mode==='channel-catchment-relation'){
   const pieces=text.split(/[；;]/u)
   if(pieces.length!==2)return null
   const scope=new RegExp('^(?:包含|包括|含)?'+safeScope+'(?:内)?(?:涉及|覆盖)(?:的)?'+literal(change.n)+'(?:个(?:行政)?村|村)$','u')
   const span=new RegExp((change.reachEnd?'^自(?:该)?水库出库至入'+literal(change.reachEnd)+'(?:的)?河段全长':'^(?:该河)?(?:干流|河道)全长')+'(?:约)?'+literal(change.length)+'$','iu')
   if(!pieces.some(p=>scope.test(plain(p)))||!pieces.some(p=>span.test(plain(p))))return null
  }
  if(change.mode==='unproven-document-attribution'){
   if(text!==change.replacement)return null
   body.finding.gaps[change.index]=body.finding.gaps[change.index].replace(change.original,()=>text)
  }else{
   const current=body.finding.conclusions[change.index]
   current.text=current.text.replace(change.original,()=>text)
  }
 }
 return {...body,candidateHash:digest(body)}
}

export function materializeScopedSourcePacket(plan){
 if(!plan||!Array.isArray(plan.edits)||!plan.edits.length)return null
 const edits=plan.edits.map(x=>({target:x.target,replacement:x.mode==='unlisted-table-id'?'方案原文记载':
  x.mode==='unproven-document-attribution'?x.replacement:
  x.mode==='channel-catchment-relation'?'含'+x.scopeTerm+'涉及的'+x.n+'村；'+
    (x.reachEnd?'自水库出库至入'+x.reachEnd+'的河段全长':'干流全长')+x.length:null}))
 return edits.every(x=>x.replacement)?{taskId:plan.taskId,candidateHash:plan.candidateHash,edits}:null
}
