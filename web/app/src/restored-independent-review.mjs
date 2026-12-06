import {isDeepStrictEqual} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {extractArchivedResearchCard} from './archived-research-envelope.mjs'
import {strictReviewEnvelope} from './exact-review-envelope.mjs'

const taskKey=v=>typeof v==='string'&&/^outline-(?:0[1-9]|1[01])-[1-9]\d*$/u.test(v)
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const id=v=>typeof v==='string'&&v.length>0
const noModel=v=>v&&!v.actualRoute&&!v.parent&&!v.calls&&!v.attemptId

// Select either the saved zero-call research job itself or one audited,
 // zero-call sibling-review checkpoint that copied its task unchanged.
export const restoredIndependentReviewSql=`
SELECT j.id AS "checkpointJobId",r.resume_from AS "resumeFrom",r.continuation_id AS continuation,j.payload,r.policy_revision AS "policyRevision",
 j.policy_snapshot AS "policySnapshot",r.project_id AS "projectId",t.task_id AS "taskId",t.revision,t.candidate_id AS "candidateId",
 t.state,t.review_id AS "reviewId",t.research_count AS "researchCount",t.review_count AS "reviewCount",
 a.job_id AS "recoveredJobId",a.result AS candidate,a.receipt,
 original.payload#>'{sectionRecovery,archivedResearchEnvelope}' AS "archiveGrant",
 j.payload#>'{sectionRecovery,archivedReviewEnvelope}' AS "bridgeGrant",
 j.payload#>'{sectionRecovery,savedTechnicalReview}' AS "technicalBridgeGrant",
 (SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',x.task_id,'role',x.role,'state',x.state,'candidateHash',x.receipt->>'candidateHash','receipt',x.receipt)),'[]'::jsonb)
    FROM pd_section_agent_attempts x WHERE x.job_id=j.id) AS "checkpointAttempts",
 EXISTS(SELECT 1 FROM job_reservations q WHERE q.job_id=j.id AND q.status<>'released') AS "competingReservation"
FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3
JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.revision=t.revision
JOIN jobs original ON original.id=a.job_id AND original.project_id=j.project_id
JOIN pd_section_agent_tasks ot ON ot.job_id=original.id AND ot.task_id=t.task_id
 AND ot.candidate_id=t.candidate_id AND ot.revision=t.revision AND ot.state=t.state AND ot.research_count=t.research_count
 AND ot.review_count=t.review_count AND ot.spec=t.spec AND ot.dependencies=t.dependencies
 AND ot.review_id IS NOT DISTINCT FROM t.review_id AND ot.feedback=t.feedback AND ot.feedback_hashes=t.feedback_hashes
WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial'
 AND r.status='partial' AND r.continuation_id IS NOT DISTINCT FROM $4::uuid
 AND t.state='awaiting_review' AND t.review_id IS NULL AND t.research_count=3 AND t.review_count=2
 AND t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
 AND a.job_id IN (j.id,r.resume_from) AND a.role='research' AND a.state='saved'
 AND a.receipt->>'scope'='archived-research-envelope-replay' AND a.result#>>'{finding,taskId}'=t.task_id
 LIMIT 2`

export function verifyRestoredReviewSelection(row,{projectId,checkpointJobId,taskId,continuation=null}){
 if(!row||!taskKey(taskId)||row.projectId!==projectId||row.checkpointJobId!==checkpointJobId||row.taskId!==taskId||
  row.continuation!==continuation||row.state!=='awaiting_review'||row.reviewId!==null||row.researchCount!==3||row.reviewCount!==2||
  !Number.isSafeInteger(row.revision)||!id(row.candidateId)||!id(row.recoveredJobId)||row.policyRevision!==row.policySnapshot?.revision||
  row.competingReservation||!Array.isArray(row.checkpointAttempts)||row.checkpointAttempts.length!==1)return null
 const a=row.archiveGrant,n=row.receipt,p=n?.proof,c=row.candidate
 if(!a||!noModel(n)||n.scope!=='archived-research-envelope-replay'||n.role!=='research'||
  !c||c.finding?.taskId!==taskId||!sha(c.candidateHash)||a.taskId!==taskId||a.revision!==row.revision||
  p?.role!=='research'||p.projectId!==projectId||p.policyRevision!==row.policyRevision||p.attemptId!==a.attemptId||
  p.sessionId!=='section-research-'+a.attemptId||!isDeepStrictEqual(p,a.proof)||
  n.sourceAttemptId!==a.attemptId||n.sourceJobId!==a.jobId||n.envelopeHash!==a.envelopeHash||
  ![p.promptHash,p.responseHash,p.transcriptHash,n.envelopeHash].every(sha)||
  typeof n.sourcePrompt!=='string'||typeof n.sourceResponse!=='string'||
  digest(n.sourcePrompt)!==p.promptHash||digest(n.sourceResponse)!==p.responseHash)return null
 const {candidateHash,...body}=c
 if(digest(body)!==candidateHash)return null
 const object=extractArchivedResearchCard(n.sourceResponse,taskId)
 if(!object||object.start!==a.start||object.end!==a.end||object.start!==n.start||object.end!==n.end||digest(object.text)!==n.envelopeHash)return null
 const x=row.checkpointAttempts[0]
 if(checkpointJobId===row.recoveredJobId){
  if(x.taskId!==taskId||x.role!=='research'||x.state!=='saved'||!isDeepStrictEqual(x.receipt,n))return null
 }else{
  const b=row.bridgeGrant??row.technicalBridgeGrant,r=x.receipt,technical=!!row.technicalBridgeGrant
  if(row.resumeFrom!==row.recoveredJobId||!b||!!row.bridgeGrant===technical||
   (technical&&(b.scope!=='saved-technical-review'||b.currentJobId!==row.recoveredJobId||r?.savedTechnicalReview!==true||r.sourceJobId!==b.sourceJobId))||b.taskId===taskId||x.taskId!==b.taskId||x.role!=='review'||x.state!=='saved'||
   !noModel(r)||r.scope!=='section-review-replay'||r.role!=='review'||r.candidateHash!==b.candidateHash||
   r.sourceAttemptId!==(b.originalAttemptId??b.attemptId??b.sourceAttemptId)||r.proof?.role!=='review'||
   r.proof.projectId!==projectId||r.proof.policyRevision!==row.policyRevision||
   r.proof.promptHash!==b.promptHash||r.proof.responseHash!==b.responseHash||r.proof.transcriptHash!==b.transcriptHash)return null
 }
 return {checkpointJobId,recoveredJobId:row.recoveredJobId,taskId,revision:row.revision,projectId,candidateId:row.candidateId,candidateHash,
  policyRevision:row.policyRevision,sourceAttemptId:n.sourceAttemptId,sourceEnvelopeHash:n.envelopeHash,
  sourceResponseHash:p.responseHash,sourceTranscriptHash:p.transcriptHash,researchCount:3,reviewCount:2,remainingIndependentReviews:1}
}

// Caller requires explicit authorization/admin and serializes the checkpoint
// claim; re-read with expected continuation at claim/commit after the link is set.
export async function readRestoredIndependentReview(db,projectId,checkpointJobId,taskId,continuation=null){
 if(!taskKey(taskId))return null
 const {rows}=await db.query(restoredIndependentReviewSql,[projectId,checkpointJobId,taskId,continuation])
 if(rows.length!==1)return null
 const row=rows[0],binding=verifyRestoredReviewSelection(row,{projectId,checkpointJobId,taskId,continuation})
 if(!binding||!await checkArchivedResearchLineage(db,projectId,checkpointJobId,row.recoveredJobId,continuation))return null
 return {id:checkpointJobId,payload:row.payload,revision:row.policyRevision,policySnapshot:row.policySnapshot,restoredIndependentReview:binding}
}

// Validate one logical paid review response returned by the existing live
// native call. Never demand a second archive replay or turn reconstruction.
export function validateFreshRestoredReview({grant,claim,candidate,execution,response,prompt,materialReads=[],webReads=[],review}){
 if(!grant||claim?.role!=='review'||claim.taskId!==grant.taskId||claim.candidateId!==grant.candidateId||
  claim.revision!==grant.revision||claim.researchCount!==3||claim.reviewCount!==3||claim.replayOnly||
  candidate?.candidateHash!==grant.candidateHash||candidate.finding?.taskId!==grant.taskId||typeof review!=='function'||
  execution?.scope!=='section-agent'||execution.role!=='review'||execution.outcome!=='completed'||
  execution.attemptId!==claim.attemptId||execution.sessionId!=='section-review-'+claim.attemptId||
  execution.requestedPolicyRevision!==grant.policyRevision||!execution.actualRoute?.provider||!execution.actualRoute?.model||
  !Array.isArray(execution.parent?.requests)||!execution.parent.requests.length||!Array.isArray(execution.calls)||!execution.calls.length||
  execution.calculations?.length||execution.webFetches?.length||materialReads.length||webReads.length||typeof prompt!=='string'||!prompt.length)return null
 const raw=strictReviewEnvelope(response,grant.taskId,grant.candidateHash)
 if(!raw)return null
 let outcome
 try{outcome=review(raw)}catch{return null}
 if(!['pass','revise','blocked'].includes(outcome?.decision)||!Array.isArray(outcome.issues))return null
 return {outcome,trace:{taskId:grant.taskId,candidateId:grant.candidateId,candidateHash:grant.candidateHash,
  attemptId:claim.attemptId,promptHash:digest(prompt),responseHash:digest(response),
  logicalReviewAttempts:1,parentRequestCount:execution.parent.requests.length,nativeCallCount:execution.calls.length}}
}
