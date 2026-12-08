import {isDeepStrictEqual as same} from 'node:util'
import {literalWhitespaceReviewConflict} from './section-review-literal-check.mjs'
const hex=/^[0-9a-f]{64}$/u
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const sourceOnly=p=>p?.projectSourceOnly===true&&p.sectionResearchOnly===true&&p.sectionAgents===true&&
 p.researchContinuationVersion===1&&!p.generatePresentation&&!p.policyResearch&&!p.publicResearch&&!p.automaticPublicResearch&&
 !p.scopedResearch&&!p.publicEvidence?.length
const keys=['taskId','revision','candidateId','reviewId','researchCount','reviewCount','spec','dependencies','feedback','feedbackHashes']
const frameKeys=['projectId','ownerId','planHash','dossierSnapshotHash','dossierInputHash','policyRevision','outlineVersion','outlineInputHash','policySnapshot']
export function frozenLiteralReviewGrant({frames,archive,requestedTaskId,requestedCandidateHash,livePolicy,digest,sectionInputHash,priorRecovery,activeJobs}){
 if(!Array.isArray(frames)||frames.length<1||frames.length>16||typeof digest!=='function'||typeof sectionInputHash!=='function'||
    !Array.isArray(activeJobs)||activeJobs.length||priorRecovery!==false||
    !hex.test(requestedCandidateHash??'')||typeof requestedTaskId!=='string'||!requestedTaskId)return null
 const head=frames[0],origin=frames.at(-1)
 if(!head?.task||head.continuationId!==null||!same(head.policySnapshot,livePolicy)||
    !uuid.test(head.projectId??'')||!head.ownerId||!Number.isSafeInteger(head.outlineVersion)||!Number.isSafeInteger(head.policyRevision)||
    !['inputHash','planHash','dossierSnapshotHash','dossierInputHash','outlineInputHash','contractHash'].every(k=>hex.test(head[k]??''))||
    !hex.test(head.payload?.inputFingerprint??'')||new Set(frames.map(f=>f?.jobId)).size!==frames.length)return null
 for(const [i,row] of frames.entries()){
  if(!row||!uuid.test(row.jobId??'')||row.jobStatus!=='partial'||row.runStatus!=='partial'||
     !sourceOnly(row.payload)||!frameKeys.every(k=>same(row[k],head[k]))||
     !keys.every(k=>same(row.task?.[k],head.task[k]))||row.task?.state!=='blocked'||row.task?.blockReason!=='review'||
     !hex.test(row.inputHash??'')||!hex.test(row.contractHash??'')||
     row.payload.sectionContractHash!==row.contractHash||row.payload.inputFingerprint!==head.payload.inputFingerprint)return null
  try{
   if(sectionInputHash({payload:row.payload,policy_snapshot:row.policySnapshot,dossierTask:row.dossierTask},row.contractHash)!==row.inputHash)return null
  }catch{return null}
  if(i>0){
   const child=frames[i-1],bridge=child.payload.sectionRecovery
   if(child.resumeFrom!==row.jobId||row.continuationId!==child.jobId||bridge?.jobId!==row.jobId||bridge?.contractHash!==row.contractHash)return null
  }
 }
 const T=head.task,card=origin.candidate,stored=origin.review,proof=archive?.proof
 if(T.taskId!==requestedTaskId||T.researchCount<1||T.reviewCount!==2||
    !uuid.test(T.candidateId??'')||!uuid.test(T.reviewId??'')||
    card?.id!==T.candidateId||card.state!=='saved'||card.role!=='research'||card.revision!==T.revision||
    card.taskId!==T.taskId||
    stored?.id!==T.reviewId||stored.jobId!==origin.jobId||stored.state!=='saved'||stored.role!=='review'||
    stored.revision!==T.revision||stored.taskId!==T.taskId||archive?.attemptId!==stored.id||
    !same(stored.receipt,archive.execution)||archive.promptTaskId!==T.taskId||
    archive.promptCandidateHash!==requestedCandidateHash||!same(archive.normalizedDecision,stored.result)||
    !Array.isArray(archive.webReads)||archive.webReads.length||
    ![proof?.transcriptHash,proof?.promptHash,proof?.responseHash].every(v=>hex.test(v??''))||
    Object.keys(proof).some(k=>!['transcriptHash','promptHash','responseHash'].includes(k)))return null
 const {candidateHash,...value}=card.result??{}
 if(candidateHash!==requestedCandidateHash||candidateHash!==digest(value)||
    !same(archive.promptFinding,value.finding)||!Array.isArray(archive.promptEvidence)||!Array.isArray(archive.expectedEvidence)||
    archive.promptEvidence.length!==archive.expectedEvidence.length||
    !archive.promptEvidence.every((entry,i)=>{
     if(!entry||typeof entry!=='object'||Array.isArray(entry))return false
     const {index,...fields}=entry
     return index===i&&same(fields,archive.expectedEvidence[i])
    }))return null
 const conflict=literalWhitespaceReviewConflict(card.result,archive.normalizedDecision,archive.expectedEvidence)
 if(!conflict)return null
 const guard={kind:'frozen-literal-tech-review-v1',headJobId:head.jobId,sourceJobId:origin.jobId,taskId:T.taskId,
   candidateId:T.candidateId,candidateHash,oldReviewId:T.reviewId,revision:T.revision,researchCount:T.researchCount,
   reviewCount:T.reviewCount,lineageHash:digest(frames.map(f=>[f.jobId,f.inputHash,f.contractHash])),contractHash:head.contractHash,inputHash:head.inputHash,planHash:head.planHash,
   dossierSnapshotHash:head.dossierSnapshotHash,dossierInputHash:head.dossierInputHash,outlineInputHash:head.outlineInputHash,
   policyRevision:head.policyRevision,outlineVersion:head.outlineVersion,...proof,conflict}
 return guard
}
