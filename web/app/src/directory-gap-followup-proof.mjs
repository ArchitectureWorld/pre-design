import {isDeepStrictEqual as eq} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {clarifyDirectoryGap} from './section-review-literal-check.mjs'
import {bindPastGapReferentProjection,verifyPastGapReferentProjection} from './gap-referent-recovery-source.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const mode='source-only-audited-gap-sync-v1'
export const directoryFollowupKind='directory-gap-closure'
const lane=p=>isOriginalMaterialsLane(p)&&p?.researchContinuationVersion===1

export function verifyDirectoryGapParent({projectId,taskId,row,previous}){
 if(!row||!previous||!lane(row.payload)||!lane(row.childPayload)||!lane(row.parentPayload)||
   row.projectId!==projectId||row.taskId!==taskId||row.childId===row.headId||row.parentId===row.childId||
   !eq(row.feedback,row.review?.issues)||row.revision!==3||row.researchCount!==3||row.reviewCount!==4||
   !row.childGrant?.authorizedBy||!eq(row.childGrant,row.childPayload.sectionRecovery?.authorizedReviewRevision)||
   row.childGrant.mode!==mode||row.childGrant.projectionKind!=='unbound-referent'||row.childGrant.taskId!==taskId||
   previous.id!==row.parentId||!eq(previous.value,row.candidate))return null
 const {authorizedBy,...grant}=row.childGrant,bound={...previous.binding}
 if(!eq(grant,bound))return null
 const receipt=row.candidateReceipt
 const expected={role:'research',scope:'gap-projection-editorial',reviewAttemptId:grant.reviewAttemptId,sourceCandidateHash:grant.sourceCandidateHash,
  normalizedReviewHash:grant.normalizedReviewHash,correctedCandidateHash:grant.correctedCandidateHash}
 const {candidateHash,...card}=row.candidate??{}
 if(!eq(receipt,expected)||candidateHash!==digest(card)||card.finding?.taskId!==taskId)return null
 const proposed=clarifyDirectoryGap(row.candidate,row.review)
 if(!proposed)return null
 const {finding}=card
 const next={...card,finding:{...finding,gaps:finding.gaps.map((gap,i)=>i===proposed.index?proposed.after:gap)}}
 return {proposal:proposed,next:{...next,candidateHash:digest(next)},priorGrantHash:digest(grant)}
}

// Verify the candidate that existed at the exact preceding terminal audit.
// This function has no write/admission side effects and issues no model call.
async function directoryRow(db,projectId,headId,taskId,successorId=null){
 const {rows}=await db.query(`
 SELECT j.project_id AS "projectId",j.id AS "headId",child.id AS "childId",parent.id AS "parentId",
   j.payload,child.payload AS "childPayload",parent.payload AS "parentPayload",j.policy_snapshot AS policy,
   ht.task_id AS "taskId",ht.spec,ht.feedback,ht.revision,ht.research_count AS "researchCount",ht.review_count AS "reviewCount",
   ct.authorized_review_revision AS "childGrant",a.id AS "candidateId",a.result AS candidate,a.receipt AS "candidateReceipt",
   r.id AS "reviewAttemptId",r.result AS review,r.receipt AS "reviewReceipt"
 FROM jobs j JOIN pd_section_agent_runs h ON h.job_id=j.id AND h.project_id=j.project_id
 JOIN pd_section_agent_runs m ON m.job_id=h.resume_from AND m.continuation_id=h.job_id AND m.project_id=h.project_id
 JOIN pd_section_agent_runs p ON p.job_id=m.resume_from AND p.continuation_id=m.job_id AND p.project_id=m.project_id
 JOIN jobs child ON child.id=m.job_id AND child.project_id=j.project_id AND child.policy_snapshot=j.policy_snapshot
 JOIN jobs parent ON parent.id=p.job_id AND parent.project_id=j.project_id AND parent.policy_snapshot=j.policy_snapshot
 JOIN pd_dossier_tasks hd ON hd.job_id=h.job_id AND hd.project_id=h.project_id
 JOIN pd_dossier_tasks md ON md.job_id=m.job_id AND md.project_id=m.project_id
 JOIN pd_dossier_tasks pd ON pd.job_id=p.job_id AND pd.project_id=p.project_id
 JOIN pd_section_agent_tasks ht ON ht.job_id=h.job_id AND ht.task_id=$3
 JOIN pd_section_agent_tasks ct ON ct.job_id=m.job_id AND ct.task_id=$3
 JOIN pd_section_agent_attempts a ON a.id=ht.candidate_id AND a.job_id=m.job_id AND a.task_id=$3
     AND a.revision=ht.revision AND a.role='research' AND a.state='saved'
 JOIN pd_section_agent_attempts r ON r.id=ht.review_id AND r.job_id=m.job_id AND r.task_id=$3
     AND r.revision=ht.revision AND r.role='review' AND r.state='saved'
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND child.kind='workflow' AND parent.kind='workflow'
   AND j.status='partial' AND child.status='partial' AND parent.status='partial'
   AND h.status='partial' AND m.status='partial' AND p.status='partial' AND (h.continuation_id IS NULL OR h.continuation_id=$4::uuid)
   AND h.job_id=(SELECT job_id FROM pd_section_agent_runs WHERE project_id=$1 AND job_id IS DISTINCT FROM $4::uuid ORDER BY sequence_id DESC LIMIT 1)
   AND h.sequence_id>m.sequence_id AND m.sequence_id>p.sequence_id
   AND (h.owner_id,h.outline_version,h.plan_hash,h.policy_revision)=(m.owner_id,m.outline_version,m.plan_hash,m.policy_revision)
   AND (h.owner_id,h.outline_version,h.plan_hash,h.policy_revision)=(p.owner_id,p.outline_version,p.plan_hash,p.policy_revision)
   AND hd.payload->>'snapshotHash'=md.payload->>'snapshotHash' AND hd.payload->>'snapshotHash'=pd.payload->>'snapshotHash'
   AND j.payload->>'inputFingerprint'=child.payload->>'inputFingerprint' AND j.payload->>'inputFingerprint'=parent.payload->>'inputFingerprint'
   AND j.payload->>'outlineInputHash'=child.payload->>'outlineInputHash' AND j.payload->>'outlineInputHash'=parent.payload->>'outlineInputHash'
   AND j.payload#>>'{sectionRecovery,jobId}'=m.job_id::text AND child.payload#>>'{sectionRecovery,jobId}'=p.job_id::text
   AND j.payload#>>'{sectionRecovery,contractHash}'=child.payload->>'sectionContractHash'
   AND child.payload#>>'{sectionRecovery,contractHash}'=parent.payload->>'sectionContractHash'
   AND child.payload->>'repairGapConsistency'='true'
   AND ht.state='blocked' AND ct.state='blocked' AND ht.block_reason='retry_limit' AND ct.block_reason='retry_limit'
   AND ht.authorized_review_revision IS NULL AND ht.revision=ct.revision
   AND ht.candidate_id=ct.candidate_id AND ht.review_id=ct.review_id AND ht.feedback=ct.feedback
   AND ht.research_count=ct.research_count AND ht.review_count=ct.review_count AND ht.spec=ct.spec AND ht.dependencies=ct.dependencies
   AND (SELECT count(*) FROM pd_section_agent_attempts x WHERE x.job_id=m.job_id)=2
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts x WHERE x.job_id=h.job_id AND x.task_id=$3)
   AND a.finished_at<=r.started_at AND r.finished_at IS NOT NULL
 `,[projectId,headId,taskId,successorId])
 return rows.length===1?rows[0]:null
}

function result(row,prior,projected,archiveHash){
 const binding={mode,projectionKind:directoryFollowupKind,taskId:row.taskId,reviewAttemptId:row.reviewAttemptId,
  sourceCandidateId:row.candidateId,sourceCandidateHash:row.candidate.candidateHash,sourceRevision:row.revision,
  sourceResearchCount:row.researchCount,sourceReviewCount:row.reviewCount,normalizedReviewHash:digest(row.review),
  correctedCandidateHash:projected.next.candidateHash,reviewArchiveHash:archiveHash,
  priorGrantHash:projected.priorGrantHash,priorProjectionJobId:row.childId,
  evidenceReceiptHash:digest([row.reviewReceipt,row.candidateReceipt]),proposalHash:digest(projected.proposal)}
 return {binding,id:row.headId,payload:row.payload,revision:row.policy.revision,policySnapshot:row.policy,
  value:projected.next,proposal:projected.proposal,currentHead:row.headId,childId:row.childId,parentId:prior.id,
  sourceOutcome:'revise',taskId:row.taskId,reviewArchiveHash:archiveHash}
}

export async function verifyDirectoryGapFollowup({db,workers,project,headId,taskId,normalizeReview}){
 const row=await directoryRow(db,project.id,headId,taskId)
 if(!row||typeof normalizeReview!=='function')return null
 const r=row.reviewReceipt,policyRevision=row.policy?.revision
 if(!policyRevision||r?.scope!=='section-agent'||r.attemptId!==row.reviewAttemptId||r.outcome!=='completed'||r.turnOutcome!=='completed'||
   r.role!=='review'||r.requestedPolicyRevision!==policyRevision||r.sessionId!=='section-review-'+row.reviewAttemptId||
   r.webFetches?.length||r.calculations?.length||!r.parent?.requests?.length||r.calls?.length>2)return null
 let earlier,native
 try{
  [earlier,native]=await Promise.all([
   verifyPastGapReferentProjection({db,workers,project,headId:row.parentId,taskId,mode,normalizeReview},row.childId),
   workers.replaySectionAttempt(project,{role:'review',attemptId:row.reviewAttemptId,sessionId:r.sessionId,
    policyRevision,policySnapshot:row.policy,expectedExecution:r}),
  ])
 }catch{return null}
 const projected=verifyDirectoryGapParent({projectId:project.id,taskId,row,previous:earlier})
 if(!projected||!hash(native.proof?.transcriptHash)||native.proof.projectId!==project.id||
   native.proof.attemptId!==row.reviewAttemptId||native.proof.sessionId!==r.sessionId||
   native.proof.role!=='review'||native.proof.policyRevision!==policyRevision||native.webReads?.length)return null
 try{
  const input=JSON.parse(native.prompt.trimEnd().split('\n任务数据：').at(-1))
  if(input.task?.id!==taskId||input.candidateHash!==row.candidate.candidateHash||
    !eq(input.finding,row.candidate.finding)||input.approvedDependencies?.length||
    !eq(normalizeReview(native.response,input,{...row,originalPayload:row.childPayload}),row.review))return null
 }catch{return null}
 return result(row,earlier,projected,native.proof.transcriptHash)
}

// The signed native files were checked by the enqueuer. While holding the
// project transaction bind the durable job's receipt to the unchanged prior
// chain and recompute the exact one-gap candidate; no arbitrary caller data.
export async function lockedDirectoryGapFollowup(db,projectId,headId,taskId,successorId,grant){
 if(!grant?.authorizedBy||grant.projectionKind!==directoryFollowupKind||
   !hash(grant.reviewArchiveHash)||!hash(grant.priorGrantHash)||!hash(grant.proposalHash))return null
 const {rows:[{payload}={}] }=await db.query(`
  SELECT payload FROM jobs WHERE id=$1 AND project_id=$2 AND kind='workflow' AND status='running'
    AND payload->>'repairGapConsistency'='true' AND payload->>'recoverSectionRunJobId'=$3
 `,[successorId,projectId,headId])
 if(!eq(payload?.sectionRecovery?.authorizedReviewRevision,grant))return null
 const row=await directoryRow(db,projectId,headId,taskId,successorId)
 if(!row)return null
 const prior=await bindPastGapReferentProjection(db,{projectId,headId:row.parentId,taskId,successorId:row.childId,grant:row.childGrant})
 const projected=verifyDirectoryGapParent({projectId,taskId,row,previous:prior})
 if(!projected)return null
 const bound=result(row,prior,projected,grant.reviewArchiveHash),{authorizedBy,...sealed}=grant
 return eq(sealed,bound.binding)?bound:null
}
