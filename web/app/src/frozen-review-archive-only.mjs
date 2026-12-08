import {isDeepStrictEqual as same} from 'node:util'
import {nativeArchivedReviewMatches} from './frozen-literal-review-source.mjs'
const hex=/^[0-9a-f]{64}$/u
const marker='\n任务数据：'
const empty=x=>Array.isArray(x)&&!x.length
export function verifyArchiveOnlyCorrection({state,attempt,grant,projectId,policySnapshot,archive,spec,candidate,evidence,digest,strictEnvelope,normalize,checkConflict}){
 try{
  const {receipt,failure}=attempt,proof=archive.proof
  if(state.status!=='partial'||state.sectionState!=='blocked'||state.blockReason!=='uncertain'||
     state.taskId!==grant.taskId||spec?.id!==grant.taskId||state.revision!==grant.revision||
     state.researchCount!==grant.researchCount||state.reviewCount!==grant.reviewCount+1||
     attempt.role!=='review'||attempt.state!=='uncertain'||failure?.code!=='SECTION_RECEIPT_MISSING'||failure.uncertain!==true||
     receipt.requestedPolicyRevision!==grant.policyRevision||receipt.turnOutcome!=='completed'||
     !nativeArchivedReviewMatches(receipt,attempt.id)||!same(receipt,archive.execution))return null
  const requests=receipt.parent.requests, calls=receipt.calls, route=receipt.actualRoute
  // Exactly one configured primary→fallback chain in one native turn.
  const vision=policySnapshot?.routes?.vision,primary=vision?.primary,fallback=vision?.fallbacks?.[0]
  const targetMatches=(a,b)=>!!b?.provider&&!!b?.model&&a?.provider===b.provider&&a?.model===b.model
  if(policySnapshot?.revision!==grant.policyRevision||receipt.requestedRole!=='vision'||
     !targetMatches(receipt.requestedRoute,primary)||!targetMatches(route,fallback)||targetMatches(primary,fallback))return null
  if(!Array.isArray(calls)||requests.length!==2||calls.length!==2||!route?.model||!route?.provider||
     ![...requests,...calls].every(x=>x.sessionId===receipt.sessionId&&Number.isSafeInteger(x.seq))||
     !requests.every((q,i)=>targetMatches(q,[primary,fallback][i])&&targetMatches(calls[i],q))||
     !(requests[0].seq<calls[0].seq&&calls[0].seq<requests[1].seq&&requests[1].seq<calls[1].seq)||
     !empty(archive.materialReads)||!empty(archive.webReads))return null
  if(proof.projectId!==projectId||proof.role!=='review'||proof.policyRevision!==grant.policyRevision||
     proof.attemptId!==attempt.id||proof.sessionId!==receipt.sessionId||
     ![proof.promptHash,proof.responseHash,proof.transcriptHash].every(x=>hex.test(x??''))||
     digest(archive.prompt)!==proof.promptHash||digest(archive.response)!==proof.responseHash||
     failure.promptHash!==proof.promptHash||failure.responseHash!==proof.responseHash)return null
  const {candidateHash,...body}=candidate
  if(candidateHash!==grant.candidateHash||candidateHash!==digest(body)||candidate.finding.taskId!==grant.taskId)return null
  const at=archive.prompt.lastIndexOf(marker)
  if(at<0)return null
  const packet=JSON.parse(archive.prompt.slice(at+marker.length))
  if(packet.task?.id!==grant.taskId||packet.candidateHash!==candidateHash||!same(packet.finding,candidate.finding)||
     !same(packet.evidence,evidence.map(({snapshot,...entry},index)=>({index,...entry}))))return null
  const raw=strictEnvelope(archive.response,grant.taskId,candidateHash)
  if(!raw||raw!==archive.response.trim()||JSON.parse(raw).decision!=='revise')return null
  const verdict=normalize(raw)
  if(verdict?.decision!=='revise'||verdict.modelDecision!=='revise'||verdict.platformGate||
     !Array.isArray(verdict.issues)||!verdict.issues.length||!same(verdict.issues,verdict.modelIssues)||
     checkConflict(candidate,verdict,evidence))return null
  return {technicalCorrectionOnly:true,verdict,sourceJobId:attempt.jobId,sourceAttemptId:attempt.id,candidateHash,
   transcriptHash:proof.transcriptHash,promptHash:proof.promptHash,responseHash:proof.responseHash,
   nativeRequests:requests.length,nativeCalls:calls.length}
 }catch{return null}
}
