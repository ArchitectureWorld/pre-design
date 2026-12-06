import {createHash} from 'node:crypto'
import {isDeepStrictEqual as eq} from 'node:util'
const hash=s=>createHash('sha256').update(s).digest('hex')
const sha=s=>typeof s==='string'&&/^[0-9a-f]{64}$/u.test(s)
const route=(a,b)=>typeof a?.provider==='string'&&typeof a?.model==='string'&&a.provider===b?.provider&&a.model===b?.model
const runtime=(policy,ref)=>{
 const matches=policy.models?.filter(m=>route(m,ref))
 return matches?.length===1&&matches[0].runtimeProvider?{provider:matches[0].runtimeProvider,model:matches[0].model}:null
}
export function malformedHashReply(response,taskId){
 if(typeof response!=='string'||Buffer.byteLength(response)>384)return false
 const raw=response.trim()
 try{
  const r=JSON.parse(raw)
  return JSON.stringify(r)===raw&&Object.keys(r).join(',')==='taskId,candidateHash,decision,issues'&&
   r.taskId===taskId&&typeof r.candidateHash==='string'&&/^[a-f0-9]{1,96}$/u.test(r.candidateHash)&&!sha(r.candidateHash)&&
   r.decision==='pass'&&Array.isArray(r.issues)&&r.issues.length===0
 }catch{return false}
}
function readTask(prompt){
 const marker='\n任务数据：',i=prompt.lastIndexOf(marker);if(i<0)return
 try{return JSON.parse(prompt.slice(i+marker.length))}catch{}
}
// This function is exclusively for inside the native archive verifier after
// verified decompression and exact receipt reconciliation. Never accept an API
// client's event projection or proof. No result from this helper is an approval.
export function strictFallbackProof({archive:a,native:n,oldPolicy:old,currentPolicy:current,projectId,attemptId,taskId,candidateHash}={}){
 const p=a?.proof,r=a?.execution,v=old?.routes?.vision
 if(!p||!r||!n||!eq(old,current)||!v||old.revision!==p.policyRevision||!sha(candidateHash)||
   p.attemptId!==attemptId||p.projectId!==projectId||p.role!=='review'||p.sessionId!=='section-review-'+attemptId||
   !sha(p.transcriptHash)||p.transcriptHash!==n.transcriptHash||typeof a.prompt!=='string'||typeof a.response!=='string'||
   p.promptHash!==hash(a.prompt)||p.responseHash!==hash(a.response)||
   r.attemptId!==attemptId||r.sessionId!==p.sessionId||r.role!=='review'||r.scope!=='section-agent'||
   r.outcome!=='completed'||r.turnOutcome!=='completed'||r.requestedRole!=='vision'||r.requestedPolicyRevision!==old.revision||
   !route(r.requestedRoute,v.primary)||r.parent?.status!=='recorded'||
   r.parent?.requests?.length!==2||r.calls?.length!==2)return
 const frozen=readTask(a.prompt)
 if(frozen?.task?.id!==taskId||frozen.candidateHash!==candidateHash)return
 const [q1,q2]=r.parent.requests,[c1,c2]=r.calls
 const primary=runtime(old,v.primary),fallbacks=v.fallbacks?.map(ref=>runtime(old,ref)).filter(ref=>route(ref,q2))??[]
 if(!primary||fallbacks.length!==1||route(primary,fallbacks[0])||!route(q1,primary)||!route(c1,primary)||
  !route(c2,fallbacks[0])||!route(r.actualRoute,fallbacks[0])||![q1.seq,q2.seq,c1.seq,c2.seq].every(Number.isSafeInteger))return
 const events=n.events
 if(!Array.isArray(events)||events.length!==11||
  !events.every((e,i)=>e.seq===q1.seq+i)||q1.seq+3!==c1.seq||q1.seq+5!==q2.seq||q2.seq+2!==c2.seq||
  r.turn?.start?.seq>=q1.seq||r.turn?.end?.seq!==events[10].seq)return
 const pattern=['request/header','request/context','session/title','section/model-call','assistant/attempt',
   'request/header','request/context','section/model-call','assistant/message','step/end','turn/end']
 if(events[0].data?.reason?.kind!==undefined||events[0].data?.reason!=='initial'||events[5].data?.reason!=='change'||events[2].data?.source?.kind!=='fallback'||events.some((e,i)=>e.type!==pattern[i])||!route(events[1].data,primary)||
  !route(events[3].data,primary)||!route(events[6].data,fallbacks[0])||!route(events[7].data,fallbacks[0]))return
 const [{data:failed},{data:final},{data:step},{data:end}]=[events[4],events[8],events[9],events[10]]
 const [usage,finish]=failed?.stream??[]
 if(failed?.stream?.length!==2||usage?.type!=='chunk'||usage.chunk?.type!=='usage'||
  finish?.type!=='chunk'||finish.chunk?.type!=='finish'||finish.chunk.reason?.kind!=='error'||
  !finish.chunk.reason.failure||failed.turn!==r.turn.start.turn||failed.turn!==final?.turn||
  failed.step!==final.step||step?.turn!==final.turn||step.step!==final.step||end?.turn!==final.turn||
  end.reason?.kind!=='completed'||r.turn.end.turn!==end.turn||final.message?.role!=='assistant')return
 const blocks=final.message.content
 if(!Array.isArray(blocks)||blocks.at(-1)?.type!=='text'||
  blocks.some(b=>!['reasoning','text'].includes(b?.type)||typeof b.text!=='string')||
  blocks.filter(b=>b.type==='text').map(b=>b.text).join('')!==a.response)return
 // Experimental, exact sealed S16 only. No historical verdict is returned.
 const sealedHashFailure=process.env.PREDESIGN_S16_FROZEN_HASH_REVIEW==='s16-v4-dc2c4383'&&
  projectId==='540d6dfe-e4e0-43ba-9eca-61bce24b8e90'&&taskId==='outline-01-1'&&
  attemptId==='dc2c4383-fdba-407c-97ce-f92df13c4a4e'&&old.revision===162&&
  p.transcriptHash==='8baa69c57a4fca781eca0c969d3023d7d035d4c4f6ecbadd5c7036340c8f8dd8'&&
  p.promptHash==='a8dcfd5ac41b687241ac3812b203ddd6f7b3d6acd524a21dec8acb269c049008'&&
  p.responseHash==='cf261db511c357306849ed41a0f4b231dae70bde520de25bb2309dd0274d9ece'&&
  malformedHashReply(a.response,taskId)
 const sealedContinuation=process.env.PREDESIGN_S16_CONTINUATION_065==='s16-v4-15afb6ae'&&
  projectId==='540d6dfe-e4e0-43ba-9eca-61bce24b8e90'&&taskId==='outline-06-5'&&
  attemptId==='15afb6ae-33db-46af-ab99-861518a61177'&&old.revision===162&&
  candidateHash==='d878e2cb2ba39fe10900f568169ee8d88c39223cf7edfe00988b922220698d44'&&
  p.transcriptHash==='94562b9db54fc2fd977bf97b797c0e6859bf1b34c4e8ed15db242a989b02c9bc'&&
  p.promptHash==='152ec98c1d7729d8b9ef58d7b2b1fffc7aaea574f35478de4780f7bae30496b7'&&
  p.responseHash==='3cff3c48ae6886a8a4f420c3ad5a28c237fe3abd2668e8fc245415d1df55b1f3'&&
  malformedHashReply(a.response,taskId)&&JSON.parse(a.response).candidateHash.length===63
 if(sealedContinuation)return Object.freeze({scope:'verified-s16-065-continuation-invalid-hash',projectId,attemptId,taskId,candidateHash,policyRevision:p.policyRevision,
  transcriptHash:p.transcriptHash,promptHash:p.promptHash,responseHash:p.responseHash,
  requestSeqs:[q1.seq,q2.seq],callSeqs:[c1.seq,c2.seq]})
 if(sealedHashFailure)return Object.freeze({scope:'verified-primary-no-output-fallback-s16-invalid-hash',projectId,attemptId,taskId,candidateHash,policyRevision:p.policyRevision,
  transcriptHash:p.transcriptHash,promptHash:p.promptHash,responseHash:p.responseHash,
  requestSeqs:[q1.seq,q2.seq],callSeqs:[c1.seq,c2.seq]})
 // Explicitly narrow observed response class: exactly one opening brace and zero
 // closing braces, no JSON-looking fences/array/verdict keys or candidate hash.
 const raw=a.response.trim()
 if(Buffer.byteLength(raw)>4096||raw.length<2||!/^\p{L}/u.test(raw)||raw.split('{').length!==2||raw.includes('}')||
   raw.includes('[')||raw.includes('```')||/\\|[a-f0-9]{64}/iu.test(raw)||
   /\b(?:decision|candidatehash|taskid|limited_pass|refus\w*|blocked)\b/iu.test(raw))return
 return Object.freeze({scope:'verified-primary-no-output-fallback-malformed',projectId,attemptId,taskId,candidateHash,policyRevision:p.policyRevision,
  transcriptHash:p.transcriptHash,promptHash:p.promptHash,responseHash:p.responseHash,
  requestSeqs:[q1.seq,q2.seq],callSeqs:[c1.seq,c2.seq]})
}
