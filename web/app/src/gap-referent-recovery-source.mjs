import {isDeepStrictEqual as eq} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'
import {readGapReferentLineage} from './gap-referent-lineage-read.mjs'
import {verifyGapReferentArchive} from './gap-referent-archive.mjs'
import {omitUnboundGapReferent} from './gap-referent-projection.mjs'
export const gapReferentKind='unbound-referent'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
export const gapEvidenceLabels=candidate=>(candidate?.evidence??[]).flatMap(v=>
  [v?.title,v?.name,v?.label,v?.sourceName,v?.fileName,v?.filename].filter(x=>typeof x==='string'))

async function frozen(db,{projectId,headId,taskId,successorId,verifyPrior=false}){
 const lineage=await readGapReferentLineage(db,{projectId,headId,taskId,successorId,verifyPrior})
 if(!lineage)return null
 const {rows}=await db.query(`
 SELECT latest.payload, latest.policy_snapshot AS policy, original.payload AS "originalPayload",
   t.spec,t.feedback,t.revision,a.result AS candidate,v.result AS review,a.receipt AS "researchReceipt",v.receipt AS "reviewReceipt"
 FROM jobs latest JOIN jobs original ON original.id=$4 AND original.project_id=latest.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=original.id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.id=$5 AND a.job_id=original.id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='research' AND a.state='saved'
 JOIN pd_section_agent_attempts v ON v.id=$6 AND v.job_id=original.id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
 WHERE latest.id=$2 AND latest.project_id=$1 AND latest.status='partial' AND original.policy_snapshot=latest.policy_snapshot
 AND t.candidate_id=a.id AND t.review_id=v.id AND a.finished_at<=v.started_at AND v.finished_at IS NOT NULL
 `,[projectId,headId,taskId,lineage.ancestorId,lineage.candidateId,lineage.reviewId])
 if(rows.length!==1)return null
 const r=rows[0],{candidateHash,...card}=r.candidate??{}
 if(!isOriginalMaterialsLane(r.payload)||!isOriginalMaterialsLane(r.originalPayload)||
    r.payload.researchContinuationVersion!==1||r.originalPayload.researchContinuationVersion!==1||
    r.revision!==2||digest(card)!==candidateHash||card.finding?.taskId!==taskId||!eq(r.feedback,r.review?.issues))return null
 const edit=omitUnboundGapReferent(r.candidate,r.review,gapEvidenceLabels(r.candidate))
 if(!edit)return null
 const next={...card,finding:edit.finding}
 const values={sourceCandidateHash:candidateHash,normalizedReviewHash:digest(r.review),correctedCandidateHash:digest(next),
  lineageHash:digest(lineage),evidenceReceiptHash:digest([r.researchReceipt,r.reviewReceipt])}
 return {r,lineage,values,value:{...next,candidateHash:values.correctedCandidateHash}}
}

function result(f,source,mode){
 const {r,lineage,values,value}=f
 const binding={mode,projectionKind:gapReferentKind,taskId:lineage.taskId,reviewAttemptId:lineage.reviewId,
  sourceCandidateId:lineage.candidateId,sourceRevision:r.revision,sourceResearchCount:3,sourceReviewCount:3,
  ...values,researchArchiveHash:source.researchArchiveHash,reviewArchiveHash:source.reviewArchiveHash}
 return {binding,value,id:lineage.headId,payload:r.payload,revision:r.policy.revision,policySnapshot:r.policy}
}

async function verifyFrozenProjection({db,workers,project,headId,taskId,mode,normalizeReview,priorSuccessor}){
 const f=await frozen(db,{projectId:project.id,headId,taskId,
   ...(priorSuccessor?{successorId:priorSuccessor,verifyPrior:true}:{})})
 if(!f||typeof workers?.replaySectionAttempt!=='function')return null
 const {r,lineage}=f
 const replay=(role,attemptId,receipt)=>workers.replaySectionAttempt(project,{
  role,attemptId,sessionId:receipt?.sessionId,policyRevision:r.policy.revision,policySnapshot:r.policy,expectedExecution:receipt,
 })
 let archive
 try{
  const [researchArchive,reviewArchive]=await Promise.all([replay('research',lineage.candidateId,r.researchReceipt),replay('review',lineage.reviewId,r.reviewReceipt)])
  archive=verifyGapReferentArchive({lineage,projectId:project.id,policyRevision:r.policy.revision,policy:r.policy,candidate:r.candidate,review:r.review,
   task:r.spec,feedback:r.feedback,researchArchive,reviewArchive,researchReceipt:r.researchReceipt,reviewReceipt:r.reviewReceipt,digest,
   normalizeReview:(raw,input)=>normalizeReview(raw,input,r)})
 }catch{return null}
 if(!archive||!eq(archive.value,f.value))return null
 return result(f,archive,mode)
}

export const proveGapReferentRecovery=options=>verifyFrozenProjection({...options,priorSuccessor:undefined})

// This verifies what a saved successor already did. Do NOT call this as a
// replacement for current-head admission or allow a historical job to resume.
export function verifyPastGapReferentProjection(options,successorId){
 if(!successorId)return null
 return verifyFrozenProjection({...options,priorSuccessor:successorId})
}

export async function bindPastGapReferentProjection(db,{projectId,headId,taskId,successorId,grant}){
 if(!successorId||grant?.projectionKind!==gapReferentKind||!grant.authorizedBy||
   !hash(grant.researchArchiveHash)||!hash(grant.reviewArchiveHash))return null
 const f=await frozen(db,{projectId,headId,taskId,successorId,verifyPrior:true})
 if(!f)return null
 const bound=result(f,grant,grant.mode),{authorizedBy,...sealed}=grant
 return eq(bound.binding,sealed)?bound:null
}

// At claim and save, recompute against the very same stored candidate/receipts,
// whose identifiers and digests were sealed by the authenticated enqueuer.
export async function lockedGapReferentRecovery(db,projectId,headId,taskId,successorId,grant){
 if(!grant||grant.projectionKind!==gapReferentKind||!grant.authorizedBy||
   !hash(grant.researchArchiveHash)||!hash(grant.reviewArchiveHash))return null
 const {rows:[caller]}=await db.query(`
 SELECT payload FROM jobs WHERE id=$1 AND project_id=$2 AND kind='workflow' AND status='running'
 AND payload->>'repairGapConsistency'='true' AND payload->>'recoverSectionRunJobId'=$3`,[successorId,projectId,headId])
 if(!eq(caller?.payload?.sectionRecovery?.authorizedReviewRevision,grant))return null
 const f=await frozen(db,{projectId,headId,taskId,successorId})
 if(!f)return null
 const candidate=result(f,grant,grant.mode),{authorizedBy,...sealed}=grant
 return eq(candidate.binding,sealed)?candidate:null
}
