import {isDeepStrictEqual as same} from 'node:util'
import {configuredVisionTransport} from './configured-review-transport.mjs'
const hex=/^[a-f0-9]{64}$/u
const marker='\n任务数据：'
const empty=x=>Array.isArray(x)&&!x.length

// Must be fed only server-loaded state and output of the strict native replay,
// never a request body containing guesses about the identity of an archive.
export function verifyScopedReviewRecovery({state,grant,attempt,archive,policy,projectId,candidate,candidateReceipt,evidence,digest,strictEnvelope,normalize,checkConflict}={}){
 try{
  const {receipt,failure,id}=attempt,{proof,prompt,response}=archive
  const documented=grant.variant==='documented-list',expected=documented?'pass':'revise'
  if(state.jobStatus!=='partial'||state.runStatus!=='partial'||state.state!=='blocked'||state.blockReason!=='review_failed'||
    grant.kind!=='signed-source-projection-v1'||state.jobId!==attempt.jobId||state.taskId!==grant.taskId||
    state.revision!==grant.sourceRevision+1||state.revision!==attempt.revision||state.researchCount!==grant.sourceResearchCount||
    state.reviewCount!==grant.sourceReviewCount+1||attempt.role!=='review'||attempt.state!=='failed'||attempt.result!==null||
    failure?.code!=='SECTION_REPLAY_UNAVAILABLE'||failure.uncertain!==false||
    failure.message!=='原模型请求、实际调用或回合边界与平台留存收执不一致。')return null
  const {candidateHash,...body}=candidate
  if(!hex.test(candidateHash)||!hex.test(grant.projectionHash)||candidateHash!==digest(body)||candidateHash!==grant.correctedCandidateHash||
    candidate.finding.taskId!==grant.taskId||candidateReceipt.scope!=='signed-original-source-projection'||
    candidateReceipt.candidateHash!==candidateHash||candidateReceipt.projectionHash!==grant.projectionHash||candidateReceipt.modelRequests!==0)return null
  const transport=configuredVisionTransport({receipt,attemptId:id,policy})
  if(!transport||grant.policyRevision!==policy.revision||!same(receipt,archive.execution)||
    !empty(archive.materialReads)||!empty(archive.webReads)||receipt.calculations?.length||receipt.webFetches?.length)return null
  if(proof.projectId!==projectId||proof.role!=='review'||proof.policyRevision!==grant.policyRevision||
    proof.attemptId!==id||proof.sessionId!==receipt.sessionId||
    ![proof.promptHash,proof.responseHash,proof.transcriptHash].every(h=>hex.test(h??''))||
    proof.promptHash!==digest(prompt)||proof.responseHash!==digest(response)||
    proof.promptHash!==failure.promptHash||proof.responseHash!==failure.responseHash)return null
  const at=prompt.lastIndexOf(marker)
  if(at<0)return null
  const p=JSON.parse(prompt.slice(at+marker.length))
  if(p.task?.id!==grant.taskId||p.candidateHash!==candidateHash||!same(p.finding,candidate.finding)||!empty(p.feedback)||
    !same(p.evidence,evidence.map(({snapshot,...e},i)=>({index:i,...e}))))return null
  const raw=strictEnvelope(response,grant.taskId,candidateHash)
  if(!raw||raw!==response.trim()||JSON.parse(raw).decision!==expected)return null
  const verdict=normalize(raw)
  if(verdict?.decision!==expected||verdict.modelDecision!==expected||verdict.platformGate||
    (documented?(!empty(verdict.issues)||!empty(verdict.modelIssues)):
      (!Array.isArray(verdict.issues)||!verdict.issues.length||!same(verdict.issues,verdict.modelIssues)||
       checkConflict(candidate,verdict,evidence))))return null
  return {verdict,modelRequests:0,nativeRequests:transport.providerRequests,nativeCalls:transport.providerCalls,
    sourceAttemptId:id,sourceJobId:state.jobId,candidateHash,projectionHash:grant.projectionHash,
    transcriptHash:proof.transcriptHash,promptHash:proof.promptHash,responseHash:proof.responseHash}
 }catch{return null}
}
