import {isDeepStrictEqual as eq} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'
import {sectionReviewEvidence,sectionReviewEcho,sectionReview} from './section-agents.mjs'
import {projectConditionalCitation,conditionalCitationMode} from './conditional-reviewed-citation.mjs'

export const conditionalCitationKind='conditional-exact-citation'
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)

async function source(db,projectId,headId,taskId,successorId=null){
 const {rows}=await db.query(`
 SELECT h.job_id AS "headId",h.resume_from AS "parentId",h.continuation_id AS successor,j.payload,j.policy_snapshot AS policy,
  t.task_id AS "taskId",t.spec,t.dependencies,t.feedback,t.revision,t.research_count AS "researchCount",t.review_count AS "reviewCount",
  a.id AS "candidateId",a.receipt AS "researchReceipt",a.result AS candidate,
  r.id AS "reviewAttemptId",r.receipt AS "reviewReceipt",r.result AS review
 FROM pd_section_agent_runs h JOIN jobs j ON j.id=h.job_id AND j.project_id=h.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=h.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=h.job_id AND a.task_id=t.task_id AND a.revision=t.revision
  AND a.role='research' AND a.state='saved'
 JOIN pd_section_agent_attempts r ON r.id=t.review_id AND r.job_id=h.job_id AND r.task_id=t.task_id AND r.revision=t.revision
  AND r.role='review' AND r.state='saved'
 WHERE h.project_id=$1 AND h.job_id=$2 AND h.status='partial' AND j.kind='workflow' AND j.status='partial'
  AND (h.continuation_id IS NULL OR h.continuation_id=$4::uuid)
  AND h.job_id=(SELECT job_id FROM pd_section_agent_runs WHERE project_id=$1 AND job_id IS DISTINCT FROM $4::uuid ORDER BY sequence_id DESC LIMIT 1)
  AND t.state='blocked' AND t.block_reason='review' AND t.revision=0 AND t.research_count=2 AND t.review_count=1
  AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL
  AND (SELECT count(*) FROM pd_section_agent_attempts u WHERE u.job_id=h.job_id)=2
  AND a.finished_at<=r.started_at AND r.finished_at IS NOT NULL
 `,[projectId,headId,taskId,successorId])
 if(rows.length!==1)return null
 const [row]=rows,g=row.payload?.sectionRecovery?.conditionalOptions
 if(!isOriginalMaterialsLane(row.payload)||row.payload.researchContinuationVersion!==1||
    row.payload.retryConditionalOptionsV2!==true||g?.protocol!=='v2'||g.retry?.expectedResearchCount!==1||
    g.taskId!==taskId||g.sourceHead!==row.parentId||!g.authorizedBy||
    !eq(g.openEdges,row.dependencies)||g.originalSpecHash!==digest(row.spec)||
    !eq(row.feedback,row.review?.issues)||
    !await checkArchivedResearchLineage(db,projectId,headId,row.parentId,row.successor))return null
 const native=(r,id,role)=>r?.scope==='section-agent'&&r.role===role&&r.attemptId===id&&
  r.sessionId==='section-'+role+'-'+id&&r.requestedPolicyRevision===row.policy?.revision&&
  r.outcome==='completed'&&r.turnOutcome==='completed'&&r.actualRoute?.provider&&r.actualRoute?.model&&
  r.parent?.requests?.length>0&&r.calls?.length>0&&!r.webFetches?.length&&!r.calculations?.length
 if(!native(row.researchReceipt,row.candidateId,'research')||!native(row.reviewReceipt,row.reviewAttemptId,'review'))return null
 const {rows:deps}=await db.query(`
 SELECT t.task_id AS "taskId",coalesce(v.result->'adoptedCandidate',a.result) AS candidate
 FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
 JOIN pd_section_agent_attempts v ON v.id=t.review_id
 WHERE t.job_id=$1 AND t.task_id=ANY($2::text[]) AND t.state='approved' AND v.result->>'decision'='pass'
 ORDER BY array_position($2::text[],t.task_id)`,[headId,row.dependencies])
 if(deps.length!==row.dependencies.length||deps.some(({candidate,taskId})=>{
  const {candidateHash,...c}=candidate??{}
  return candidateHash!==digest(c)||c.finding?.taskId!==taskId
 }))return null
 const evidence=sectionReviewEvidence(row.candidate,deps)
 const projected=projectConditionalCitation({candidate:row.candidate,review:row.review,reviewEvidence:evidence,materialIds:g.materialIds,digest})
 return projected?{row,g,deps,evidence,projected}:null
}

function result(frame,archiveHash){
 const {row,g,projected}=frame
 const {value,...citationProof}=projected
 const binding={mode:'source-only-audited-gap-sync-v1',projectionKind:conditionalCitationKind,
  taskId:row.taskId,sourceCandidateId:row.candidateId,sourceCandidateHash:row.candidate.candidateHash,reviewAttemptId:row.reviewAttemptId,
  sourceRevision:row.revision,sourceResearchCount:row.researchCount,sourceReviewCount:row.reviewCount,
  correctedCandidateHash:value.candidateHash,normalizedReviewHash:digest(row.review),reviewArchiveHash:archiveHash,
  evidenceReceiptHash:digest([row.researchReceipt,row.reviewReceipt]),priorGrantHash:digest(g),
  proposalHash:digest(citationProof),materialIds:g.materialIds}
 return {binding,value,id:row.headId,payload:row.payload,revision:row.policy.revision,policySnapshot:row.policy}
}

export async function verifyConditionalCitation({db,workers,project,headId,taskId}){
 const frame=await source(db,project.id,headId,taskId)
 if(!frame)return null
 const {row,deps,evidence}=frame
 try{
  const archive=await workers.replaySectionAttempt(project,{role:'review',attemptId:row.reviewAttemptId,sessionId:row.reviewReceipt.sessionId,
   policyRevision:row.policy.revision,policySnapshot:row.policy,expectedExecution:row.reviewReceipt})
  const {proof}=archive
  if(!sha(proof?.transcriptHash)||proof.projectId!==project.id||proof.attemptId!==row.reviewAttemptId||
     proof.sessionId!==row.reviewReceipt.sessionId||proof.role!=='review'||proof.policyRevision!==row.policy.revision||
     digest(archive.prompt)!==proof.promptHash||digest(archive.response)!==proof.responseHash||archive.webReads?.length)return null
  const prompt=JSON.parse(archive.prompt.trimEnd().split('\n任务数据：').at(-1))
  if(prompt.task?.id!==taskId||prompt.candidateHash!==row.candidate.candidateHash||
     !eq(prompt.finding,row.candidate.finding)||!eq(prompt.evidence,evidence.map((entry,index)=>({index,...entry}))))return null
  const review=sectionReview(archive.response,row.spec,row.candidate,evidence,
   sectionReviewEcho(row.candidate,deps,prompt.feedback??[],row.payload.researchContinuationVersion))
  return eq(review,row.review)?result(frame,proof.transcriptHash):null
 }catch{return null}
}

export async function lockedConditionalCitation(db,projectId,headId,taskId,successorId,grant){
 if(!grant?.authorizedBy||grant.projectionKind!==conditionalCitationKind||
    !sha(grant.reviewArchiveHash)||grant.mode!=='source-only-audited-gap-sync-v1')return null
 const {rows:[{payload}={}] }=await db.query(`
 SELECT payload FROM jobs WHERE id=$1 AND project_id=$2 AND kind='workflow' AND status='running'
 AND payload->>'repairConditionalCitation'='true' AND payload->>'recoverSectionRunJobId'=$3
 `,[successorId,projectId,headId])
 if(!isOriginalMaterialsLane(payload)||!eq(payload.sectionRecovery?.authorizedReviewRevision,grant))return null
 const frame=await source(db,projectId,headId,taskId,successorId)
 if(!frame)return null
 const rebuilt=result(frame,grant.reviewArchiveHash),{authorizedBy,...sealed}=grant
 return eq(sealed,rebuilt.binding)?rebuilt:null
}
