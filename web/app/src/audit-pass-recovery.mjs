import {isDeepStrictEqual as same} from 'node:util'
import {buildAuditScopePacket} from './audit-scope.mjs'
import {verifiedFallbackTransport} from './native-transport.mjs'
const hex=/^[a-f\d]{64}$/u
const mark='\n任务数据：'
const empty=x=>Array.isArray(x)&&!x.length
export function verifyAuditPassRecovery({row,projectId,policy,archive,evidence,digest,strictEnvelope,normalize}={}){
 try{
  const {receipt:r,failure:f,candidate:c,candidateReceipt:k,spec,attemptId,state}=row
  const g=row.payload.sectionRecovery.scopedSourceRevision,p=archive.proof
  if(row.jobStatus!=='partial'||row.runStatus!=='partial'||row.sectionState!=='blocked'||row.blockReason!=='uncertain'||
    row.role!=='review'||row.attemptState!=='uncertain'||row.attemptResult!==null||
    g.kind!=='signed-source-projection-v1'||g.variant!=='audit-context'||g.authorizedBy!==row.ownerId||g.headJobId!==row.resumeFrom||
    g.taskId!==row.taskId||spec.id!==row.taskId||g.policyRevision!==row.policyRevision||
    row.revision!==g.sourceRevision+1||row.researchCount!==g.sourceResearchCount||row.reviewCount!==g.sourceReviewCount+1||
    f.code!=='SECTION_RECEIPT_MISSING'||f.uncertain!==true||f.message!=='未核实本次独立复审的配置路由。'||
    k.sourceReviewId!==g.oldReviewId||k.sourceJobId!==g.headJobId||k.scope!=='signed-original-source-projection'||
    !hex.test(g.auditPacketHash??'')||!hex.test(g.projectionHash??'')||k.projectionHash!==g.projectionHash||k.modelRequests!==0||
    !same(r,archive.execution)||!empty(archive.materialReads)||!empty(archive.webReads))return null
  const usage=verifiedFallbackTransport({receipt:r,policy,attemptId,proof:p})
  if(!usage||p.projectId!==projectId||![p.promptHash,p.responseHash,p.transcriptHash].every(h=>hex.test(h??''))||
    p.promptHash!==f.promptHash||p.responseHash!==f.responseHash||p.promptHash!==digest(archive.prompt)||
    p.responseHash!==digest(archive.response))return null
  const {candidateHash,...body}=c
  if(candidateHash!==digest(body)||candidateHash!==k.candidateHash||candidateHash!==g.correctedCandidateHash||candidateHash!==g.oldCandidateHash)return null
  const context=buildAuditScopePacket({candidate:c,task:spec})
  const at=archive.prompt.lastIndexOf(mark)
  if(at<0||!context||digest(context)!==g.auditPacketHash)return null
  const packet=JSON.parse(archive.prompt.slice(at+mark.length))
  if(packet.task?.id!==row.taskId||packet.candidateHash!==candidateHash||!same(packet.finding,c.finding)||
    !empty(packet.feedback)||!same(packet.auditScopeReference,context.auditScopeReference)||
    !same(packet.evidence,evidence.map(({snapshot,...v},index)=>({index,...v}))))return null
  const raw=strictEnvelope(archive.response,row.taskId,candidateHash)
  if(!raw||raw!==archive.response.trim()||JSON.parse(raw).decision!=='pass')return null
  const verdict=normalize(raw)
  if(verdict?.decision!=='pass'||verdict.modelDecision!=='pass'||verdict.platformGate||!empty(verdict.issues)||!empty(verdict.modelIssues))return null
  return {verdict,modelRequests:0,nativeRequests:usage.providerRequests,nativeCalls:usage.providerCalls,verifiedRetries:usage.verifiedRetries,
   sourceAttemptId:attemptId,sourceJobId:row.id,candidateHash,projectionHash:g.projectionHash,
   transcriptHash:p.transcriptHash,promptHash:p.promptHash,responseHash:p.responseHash}
 }catch{return null}
}
