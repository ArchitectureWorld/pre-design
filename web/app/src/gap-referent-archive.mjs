import {isDeepStrictEqual as eq} from 'node:util'
import {createHash} from 'node:crypto'
import {omitUnboundGapReferent} from './gap-referent-projection.mjs'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const sha=x=>createHash('sha256').update(x).digest('hex')
const rawText=x=>typeof x==='string'&&x.length>0&&x.length<750000

function archivedSession({archive,receipt,projectId,attemptId,role,policyRevision,policy}){
 const p=archive?.proof,s='section-'+role+'-'+attemptId
 const modelRole=role==='research'?'text':'vision', lane=policy?.routes?.[modelRole]
 if(policy?.revision!==policyRevision||!lane?.primary||!Array.isArray(lane.fallbacks)||receipt?.requestedRole!==modelRole)return false
 const same=(a,b)=>!!a?.provider&&!!a?.model&&a.provider===b?.provider&&a.model===b?.model
 const routes=[lane.primary,...lane.fallbacks],parent=receipt.parent?.requests,calls=receipt.calls
 if(!Array.isArray(parent)||!Array.isArray(calls)||!same(parent[0],lane.primary)||!same(receipt.requestedRoute,lane.primary))return false
 const indices=parent.map(c=>routes.findIndex(r=>same(c,r)))
 if(indices.some((x,i)=>x<0||i>0&&x<indices[i-1])||
    !parent.every(c=>c.sessionId===s)||!calls.every(c=>c.sessionId===s)||
    (parent.length===calls.length?!calls.every((c,i)=>same(c,parent[i])):
     !(role==='research'&&parent.length===1&&calls.length===2&&calls.every(c=>same(c,parent[0])))))return false
 return p?.role===role&&p.projectId===projectId&&p.attemptId===attemptId&&p.sessionId===s&&p.policyRevision===policyRevision&&
  rawText(archive.prompt)&&rawText(archive.response)&&sha(archive.prompt)===p.promptHash&&sha(archive.response)===p.responseHash&&
  hash(p.transcriptHash)&&Number.isSafeInteger(p.eventCount)&&p.eventCount>0&&
  Array.isArray(archive.webReads)&&archive.webReads.length===0&&
  receipt?.scope==='section-agent'&&receipt.role===role&&receipt.attemptId===attemptId&&receipt.sessionId===s&&
  receipt.requestedPolicyRevision===policyRevision&&receipt.outcome==='completed'&&receipt.turnOutcome==='completed'&&
  receipt.parent?.status==='recorded'&&Array.isArray(receipt.parent.requests)&&
  Array.isArray(receipt.calls)&&receipt.calls.length>=1&&receipt.calls.length<=2&&
  same(receipt.actualRoute,calls.at(-1))&&!receipt.webFetches?.length&&!receipt.calculations?.length
}

// Use only an archive already returned by the standard pinned native replay
// reader. This repeats independent validation with the original review input.
export function verifyGapReferentArchive({
 lineage,projectId,policyRevision,policy,candidate,review,task,feedback,researchArchive,reviewArchive,researchReceipt,reviewReceipt,
 digest,normalizeReview,
}){
 if(!lineage||task?.id!==lineage.taskId||candidate?.finding?.taskId!==task.id||!eq(review?.issues,feedback)||
    typeof digest!=='function'||typeof normalizeReview!=='function')return null
 const {candidateHash,...card}=candidate
 if(digest(card)!==candidateHash)return null
 if(!archivedSession({archive:researchArchive,receipt:researchReceipt,projectId,attemptId:lineage.candidateId,role:'research',policyRevision,policy})||
    !archivedSession({archive:reviewArchive,receipt:reviewReceipt,projectId,attemptId:lineage.reviewId,role:'review',policyRevision,policy}))return null
 let audit,study,normalized
 try{
  const payload=({prompt})=>JSON.parse(prompt.trimEnd().split('\n任务数据：').at(-1))
  audit=payload(reviewArchive);study=payload(researchArchive)
  if(audit?.task?.id!==task.id||study?.task?.id!==task.id||audit.candidateHash!==candidateHash||
     !eq(audit.finding,card.finding)||!Array.isArray(audit.evidence)||!Array.isArray(audit.approvedDependencies)||audit.approvedDependencies.length)return null
  normalized=normalizeReview(reviewArchive.response,audit)
 }catch{return null}
 if(!eq(normalized,review))return null
 const labels=[...audit.evidence,...(candidate.evidence??[])].flatMap(v=>
  [v?.title,v?.name,v?.label,v?.sourceName,v?.fileName,v?.filename].filter(x=>typeof x==='string'))
 if(!labels.length)return null
 const next=omitUnboundGapReferent(candidate,review,labels)
 if(!next)return null
 const nextCard={...card,finding:next.finding}
 return {sourceCandidateHash:candidateHash,normalizedReviewHash:digest(review),correctedCandidateHash:digest(nextCard),
  researchArchiveHash:researchArchive.proof.transcriptHash,reviewArchiveHash:reviewArchive.proof.transcriptHash,
  value:{...nextCard,candidateHash:digest(nextCard)}}
}
