import {createHash} from 'node:crypto'
const archiveHash=raw=>createHash('sha256').update(raw).digest('hex')
const fields=['candidateHash','decision','issues','taskId']
const memberIdentity=/"(?:taskId|candidateHash)"\s*:/u
const competingReviewField=/"(?:candidateHash|decision|issues)"\s*:/u
const taskIdMember=/"taskId"\s*:\s*([^\r\n]*)/gu
const normalizeKeyEscapes=text=>text.replace(/\\u00([0-7][0-9a-f])/giu,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
const token=/"(?:[^"\\]|\\[\s\S])*"|[{}:[\],]/gu
function hasDuplicateMembers(raw){
 const tokens=raw.match(token),scopes=[]
 for(let i=0;i<tokens.length;i++){
  const value=tokens[i]
  if(value==='{')scopes.push(new Set())
  else if(value==='[')scopes.push(null)
  else if(value==='}'||value===']')scopes.pop()
  else if(value.startsWith('"')&&tokens[i+1]===':'){
   const scope=scopes.at(-1),key=JSON.parse(value)
   if(!scope||scope.has(key))return true
   scope.add(key)
  }
 }
 return false
}
// A fresh reviewer may format its one complete object over several lines.
export function strictReviewEnvelope(text,expectedTaskId,expectedCandidateHash){
 if(typeof text!=='string'||text.length>256*1024)return
 const raw=text.trim()
 if(!raw.startsWith('{')||!raw.endsWith('}'))return
 try{
  const value=JSON.parse(raw)
  if(Object.keys(value).sort().join(',')!==fields.join(',')||hasDuplicateMembers(raw)||
     value.taskId!==expectedTaskId||value.candidateHash!==expectedCandidateHash)return
  return raw
 }catch{return}
}

// Accept the untouched original, only when its extra field is non-operative commentary and the decision is explicitly revise.
export function exactTechnicalReviseWithNote(text,expectedTaskId,expectedCandidateHash){
 if(typeof text!=='string'||text.length>256*1024)return
 const raw=text.trim()
 if(!raw.startsWith('{')||!raw.endsWith('}'))return
 try{
  const v=JSON.parse(raw)
  if(!v||Array.isArray(v)||v.taskId!==expectedTaskId||v.candidateHash!==expectedCandidateHash||v.decision!=='revise'||
     !Array.isArray(v.issues)||!v.issues.length||v.issues.length>64||hasDuplicateMembers(raw))return
  const extras=Object.keys(v).filter(k=>!fields.includes(k))
  if(extras.length!==1||!['summary','internal_note'].includes(extras[0])||typeof v[extras[0]]!=='string'||
     !v[extras[0]].trim()||v[extras[0]].length>1200||competingReview(v[extras[0]],expectedTaskId))return
  return raw
 }catch{return}
}

export const SAVED_CONFLICTING_REVISE='saved-conflicting-issues-revise-v1'
export const SAVED_SCOPED_STRICT_REVISE='saved-scoped-strict-revise-v1'
export function savedReviewEnvelope(text,taskId,grant){return grant.variant===SAVED_CONFLICTING_REVISE?exactTechnicalReviseWithNote(text,taskId,grant.candidateHash):strictReviewEnvelope(text,taskId,grant.candidateHash)}
export function savedReviewDecision(value,grant){return ![SAVED_CONFLICTING_REVISE,SAVED_SCOPED_STRICT_REVISE].includes(grant.variant)||(value?.decision==='revise'&&value.modelDecision==='revise'&&!value.platformGate&&value.issues?.length>0)}

// An authenticated narrative can quote unfinished, unbound taskId-only
// schema examples. A binding or substantive review field outside the unique
// original object is ambiguous, including when spread over several lines.
function competingReview(residue,expectedTaskId){
 const text=normalizeKeyEscapes(residue)
 if(competingReviewField.test(text))return true
 for(const m of text.matchAll(taskIdMember)){
  const rest=m[1].trimStart()
  if(rest.includes(expectedTaskId))return true
  const value=/^"(?:[^"\\]|\\[\s\S])*"/u.exec(rest)?.[0]
  if(value){
   try{if(JSON.parse(value)===expectedTaskId)return true}catch{return true}
  }
 }
 return false
}

// Not prose-to-JSON repair: return an untouched original standalone slice.
// The caller must authenticate the original response and run sectionReview.
export function exactArchivedReviewEnvelope(text,expectedTaskId,expectedCandidateHash){
 if(typeof text!=='string'||text.length>256*1024||typeof expectedTaskId!=='string'||!expectedTaskId||typeof expectedCandidateHash!=='string')return
 const rows=text.split(/\r?\n/u),eligible=[]
 for(const [index,row] of rows.entries()){
  const raw=row.trim()
  if(!raw.startsWith('{')||!raw.endsWith('}')||!memberIdentity.test(normalizeKeyEscapes(raw)))continue
  try{
   const value=JSON.parse(raw)
   if(Object.keys(value).sort().join(',')===fields.join(','))eligible.push({index,raw,value})
  }catch{ /* The residue scan still rejects bound or substantive fragments. */ }
 }
 if(eligible.length!==1)return
 const [{index,raw,value}]=eligible
 if(value.taskId!==expectedTaskId||value.candidateHash!==expectedCandidateHash||hasDuplicateMembers(raw))return
 const before=rows.slice(0,index).join('\n').trimEnd(),after=rows.slice(index+1).join('\n').trimStart()
 if(before.endsWith('[')||before.endsWith('{')||before.endsWith(',')||after.startsWith(']')||after.startsWith('}')||after.startsWith(',')||
   competingReview(before+'\n'+after,expectedTaskId))return
 return raw
}

// The normal gate keeps ownership of the schema and all semantic decisions.
// The caller's boolean is true only after validating the archived full-reply
// digest against BOTH the immutable attempt failure and authenticated proof.
export function reviewAuthenticatedArchive(raw,taskId,candidateHash,{verifiedFullReply=false,review}){
 try{return review(raw)}catch(error){
  if(!verifiedFullReply||error?.code!=='SECTION_INVALID'||error.message!=='逐节模型须返回完整 JSON。')throw error
  const exact=exactArchivedReviewEnvelope(raw,taskId,candidateHash)
  if(!exact||exact===raw.trim())throw error
  return review(exact)
 }
}

// Formatting-only extraction for an already authenticated immutable archive.
// The caller must check both raw hashes and the recorded technical failure first.
// Deliberately restricted to a non-approval: no new pass or evidence, no aliases.
export function recoverRepeatedReviseEnvelope(text,expectedTaskId,expectedCandidateHash) {
 if(typeof text!=='string'||Buffer.byteLength(text)>240000)return
 const raw=text.trim()
 let review
 try{review=JSON.parse(raw)}catch{return}
 if(!review||Array.isArray(review)||Object.keys(review).sort().join(',')!==fields.join(',')||
    review.taskId!==expectedTaskId||review.candidateHash!==expectedCandidateHash||review.decision!=='revise'||
    !Array.isArray(review.issues)||review.issues.length===0)return
 const tokens=[...raw.matchAll(token)],scopes=[]
 let remove
 for(let i=0;i<tokens.length;i++){
  const [item]=tokens[i]
  if(item==='{')scopes.push(new Map())
  else if(item==='[')scopes.push(null)
  else if(item==='}'||item===']')scopes.pop()
  else if(item.startsWith('"')&&tokens[i+1]?.[0]===':'){
   const scope=scopes.at(-1),key=JSON.parse(item),current=[tokens[i],tokens[i+2],tokens[i+3]]
   if(!scope)return
   if(!scope.has(key)){scope.set(key,current);continue}
   const [first,value,after]=scope.get(key)
   if(remove||scopes.length!==1||key!=='decision'||first[0]!=='"decision"'||item!=='"decision"'||
      value?.[0]!=='"revise"'||current[1]?.[0]!=='"revise"'||after?.[0]!==',')return
   let end=after.index+1
   while(/\s/u.test(raw[end]??''))end++
   remove=[first.index,end]
  }
 }
 if(!remove)return
 const edited=raw.slice(0,remove[0])+raw.slice(remove[1])
 return strictReviewEnvelope(edited,expectedTaskId,expectedCandidateHash)
}

function isSourceOnlyReviewRecovery(payload){
 return payload?.projectSourceOnly===true&&payload.sectionResearchOnly===true&&payload.policyResearch===false&&
  !payload.generatePresentation&&!payload.publicResearch&&!payload.automaticPublicResearch&&!payload.publicEvidence
}

// Defense in depth: both the runner and the transactional store call this on
// the original archive bytes, in addition to their own lineage checks.
export function recoverSourceOnlyReviewArchive({raw,taskId,candidateHash,proof,failure,currentPayload,sourcePayload}){
 if(!isSourceOnlyReviewRecovery(currentPayload)||!isSourceOnlyReviewRecovery(sourcePayload)||
    failure?.code!=='SECTION_INVALID'||failure.message!=='逐节模型须返回完整 JSON。'||failure.uncertain!==false||
    ![proof?.promptHash,proof?.responseHash,proof?.transcriptHash].every(v=>/^[a-f0-9]{64}$/u.test(v??''))||
    failure.promptHash!==proof.promptHash||failure.responseHash!==proof.responseHash||typeof raw!=='string'||
    archiveHash(raw)!==proof.responseHash)return
 const body=recoverRepeatedReviseEnvelope(raw,taskId,candidateHash)
 if(body)return {body,normalization:{kind:'identical-revise-decision-v1',bodyHash:archiveHash(body)}}
}

