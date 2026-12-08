import {isDeepStrictEqual as same} from 'node:util'
const separators=/[。！？!?\r\n]+|[.](?=\s|$)/gu
const units='(?:平方公里|平方千米|平方米|立方米|公里|千米|公顷|毫米|厘米|万亩|千亩|万元|亿元|亿元|万吨|人次|km²|km³|km2|km3|m²|m³|kg|mm|cm|km|％|%|亩|米|吨|元|年|月|天|日|户|村|处|人|倍)'
const number=new RegExp('[+＋−－-]?(?:[0-9０-９]+(?:[,.，．][0-9０-９]+)*(?:[eE][+−-]?[0-9]+)?)(?:[ \\t]*'+units+')?','gu')
const fixedQty=s=>[...s.matchAll(number)].map(x=>x[0].normalize('NFKC').replace(/[ \t]/gu,''))
export function groupSignedAnswerIssues(answer,issues,evidence){
 if(typeof answer!=='string'||!Array.isArray(issues)||!issues.length||issues.length>10||!Array.isArray(evidence))return null
 const edges=[...answer.matchAll(separators)], groups=new Map(), used=new Set()
 for(const issue of issues){
  const {original,target,evidenceIndexes,problem}=issue??{}
  if(target!=='finding.answer'||typeof original!=='string'||!original||original.length>640||
     typeof problem!=='string'||!problem||!Array.isArray(evidenceIndexes)||!evidenceIndexes.length||
     new Set(evidenceIndexes).size!==evidenceIndexes.length||
     !evidenceIndexes.every(i=>Number.isSafeInteger(i)&&i>=0&&evidence[i]?.kind==='content'&&evidence[i]?.quote))return null
  const start=answer.indexOf(original)
  if(start<0||start!==answer.lastIndexOf(original)||used.has(original))return null
  used.add(original)
  const left=edges.findLast(m=>m.index+m[0].length<=start)
  const right=edges.find(m=>m.index>=start)
  const end=right?.index??answer.length
  let begin=left?left.index+left[0].length:0
  while(begin<end&&/\s/u.test(answer[begin]))begin++
  if(start<begin||start>=end||end-begin>640||start+original.length>end+(right?.[0].length??0))return null
  const g=groups.get(begin)??{start:begin,end,source:answer.slice(begin,end),issues:[],evidenceIndexes:[]}
  g.issues.push({original,evidenceIndexes:[...evidenceIndexes],problem})
  g.evidenceIndexes=[...new Set([...g.evidenceIndexes,...evidenceIndexes])].sort((x,y)=>x-y)
  groups.set(begin,g)
 }
 return [...groups.values()].sort((x,y)=>x.start-y.start)
}
export function applyGroupedAnswerEdits(answer,groups,edits){
 if(typeof answer!=='string'||!Array.isArray(groups)||!groups.length||!Array.isArray(edits)||edits.length!==groups.length)return null
 const indexed=new Map(edits.map(e=>[e?.index,e]))
 let end=0,out=''
 if(indexed.size!==groups.length)return null
 for(const [i,g] of groups.entries()){
  const edit=indexed.get(i),text=edit?.text
  if(!Number.isSafeInteger(g?.start)||!Number.isSafeInteger(g?.end)||g.start<end||g.end<=g.start||
     answer.slice(g.start,g.end)!==g.source||!edit||Object.keys(edit).length!==2||typeof text!=='string'||
     !text||text!==text.trim()||text===g.source||text.length>640||[...text.matchAll(separators)].length||
     !same(fixedQty(text),fixedQty(g.source)))return null
  out+=answer.slice(end,g.start)+text
  end=g.end
 }
 return out+answer.slice(end)
}

// This verifies an upstream-authorized internal grant against the exact saved
// candidate and review. It must never accept a grant from a public request.
// A candidate revision is not an approval; it still needs independent review.
export function applyAuthorizedCoupledRevision({candidate,verdict,packet,grant,digest}={}){
 if(!candidate||!verdict||!packet||!grant||typeof digest!=='function'||
    Object.keys(packet).sort().join(',')!=='edits,inference'||
    verdict.decision!=='revise'||verdict.modelDecision!=='revise'||verdict.platformGate||
    !Array.isArray(verdict.issues)||!Array.isArray(verdict.issueDetails)||
    verdict.issues.length!==verdict.issueDetails.length||!same(verdict.issues,verdict.modelIssues))return null
 const {candidateHash,...body}=candidate
 if(!/^[a-f\d]{64}$/u.test(candidateHash??'')||digest(body)!==candidateHash||
    verdict.candidateHash!==candidateHash||grant.candidateHash!==candidateHash||
    !body.finding?.taskId||grant.taskId!==body.finding.taskId||grant.verdictHash!==digest(verdict)||
    grant.packetHash!==digest(packet)||!Array.isArray(body.finding.conclusions))return null
 const {inferenceIndex,relatedIssueIndexes}=grant
 if(!Number.isSafeInteger(inferenceIndex)||inferenceIndex<0||
    !Array.isArray(relatedIssueIndexes)||!relatedIssueIndexes.length||
    new Set(relatedIssueIndexes).size!==relatedIssueIndexes.length)return null
 const slot=body.finding.conclusions[inferenceIndex]
 const groups=groupSignedAnswerIssues(body.finding.answer,verdict.issueDetails,body.evidence)
 if(!groups||slot?.kind!=='inference'||typeof slot.text!=='string'||
    !Array.isArray(slot.evidenceIndexes)||digest(slot)!==grant.inferenceBeforeHash||
    !relatedIssueIndexes.every(i=>Number.isSafeInteger(i)&&i>=0&&
      verdict.issueDetails[i]?.evidenceIndexes?.some(n=>slot.evidenceIndexes.includes(n))))return null
 const {inference}=packet
 if(typeof inference!=='string'||!inference||inference!==inference.trim()||
    inference===slot.text||inference.length>640||/[\r\n]/u.test(inference)||
    !same(fixedQty(inference),fixedQty(slot.text)))return null
 const answer=applyGroupedAnswerEdits(body.finding.answer,groups,packet.edits)
 if(!answer)return null
 const revised=structuredClone(body)
 revised.finding.answer=answer
 revised.finding.conclusions[inferenceIndex].text=inference
 return {...revised,candidateHash:digest(revised)}
}

// The caller must first verify the original native transcript, route, who owns
// the job/candidate and how this grant was authorized. This adapter re-binds its
// normalized shape (which intentionally does not keep candidateHash) locally.
export function applyAuthorizedCoupledRevisionFromArchive({candidate,verdict,verifiedEnvelope,packet,grant,digest}={}){
 if(!candidate||!verdict||!packet||!grant||typeof digest!=='function'||
    typeof verifiedEnvelope!=='string'||verifiedEnvelope.length>16_000||verifiedEnvelope!==verifiedEnvelope.trim()||
    Object.keys(packet).sort().join(',')!=='edits,inference,methodAssumption'||
    digest(verifiedEnvelope)!==grant.reviewEnvelopeHash||digest(verdict)!==grant.verdictHash||
    digest(packet)!==grant.packetHash)return null
 let native
 try{native=JSON.parse(verifiedEnvelope)}catch{return null}
 if(!native||Object.keys(native).sort().join(',')!=='candidateHash,decision,issues,taskId'||
    native.taskId!==candidate.finding?.taskId||native.candidateHash!==candidate.candidateHash||
    native.decision!=='revise'||!same(native.issues,verdict.issueDetails))return null
 const {methodAssumption,...coupled}=packet
 const slot=candidate.finding?.conclusions?.[grant.inferenceIndex]
 if(typeof methodAssumption!=='string'||methodAssumption!==methodAssumption.trim()||methodAssumption.length>240||
    !/^拟.{1,105}(?:调查|访谈|抽样|核验)/u.test(methodAssumption)||
    !/待核验|尚未验证|有待调查|并非实际需求/u.test(methodAssumption)||
    /已获批|已证实|已确认|经实测|确定为|无需核实/u.test(methodAssumption)||
    fixedQty(methodAssumption).length||/[\n\r]/u.test(methodAssumption)||
    !Array.isArray(slot?.assumptions)||slot.assumptions.length>=8||slot.assumptions.includes(methodAssumption))return null
 const boundVerdict={...verdict,candidateHash:native.candidateHash}
 const out=applyAuthorizedCoupledRevision({candidate,verdict:boundVerdict,packet:coupled,
  grant:{...grant,verdictHash:digest(boundVerdict),packetHash:digest(coupled)},digest})
 if(!out)return null
 const {candidateHash,...body}=out
 body.finding.conclusions[grant.inferenceIndex].assumptions.push(methodAssumption)
 return {...body,candidateHash:digest(body)}
}
