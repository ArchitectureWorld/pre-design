import {isDeepStrictEqual as eq} from 'node:util'
import {readGapReferentLineage} from './gap-referent-lineage-read.mjs'
import {digest} from './dossier/contract.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'

// The timeout selector is deliberately distinct from cancellation. It walks
// ONLY the signed same-section checkpoint and refuses any intervening
// attempt on this candidate, any changed inputs, or any used retry.
export async function inheritedDeadlineReviewSource(db,projectId,headId,attemptId,successorId=null){
 const {rows:rows0}=await db.query(`
 SELECT a.job_id AS "originId",a.task_id AS "taskId"
 FROM pd_section_agent_attempts a JOIN jobs j ON j.id=a.job_id AND j.project_id=$1 AND j.kind='workflow'
 WHERE a.id=$2 AND a.role='review' AND a.state='uncertain'`,[projectId,attemptId])
 if(rows0.length!==1||rows0[0].originId===headId)return null
 const {originId,taskId}=rows0[0]
 const lineage=await readGapReferentLineage(db,{projectId,headId,taskId,successorId,deadline:true})
 if(!lineage||lineage.ancestorId!==originId)return null
 const {rows}=await db.query(`
 SELECT head.payload,head.policy_snapshot AS "policySnapshot",root.payload AS "rootPayload",
 t.spec,t.review_count AS "reviewCount",a.id AS "attemptId",a.receipt AS "reviewReceipt",a.failure,
 c.id AS "candidateId",c.result AS candidate,c.receipt AS "researchReceipt",a.started_at,c.finished_at
 FROM jobs head JOIN jobs root ON root.id=$3 AND root.project_id=head.project_id AND root.policy_snapshot=head.policy_snapshot
 JOIN pd_section_agent_tasks t ON t.job_id=root.id AND t.task_id=$5 AND t.candidate_id=$6
 JOIN pd_section_agent_attempts a ON a.id=$4 AND a.job_id=root.id AND a.task_id=t.task_id AND a.revision=t.revision
 JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.job_id=root.id AND c.task_id=t.task_id AND c.revision=t.revision
 WHERE head.id=$2 AND head.project_id=$1 AND head.status='partial' AND head.kind='workflow'
 AND a.role='review' AND a.state='uncertain' AND a.result IS NULL AND a.finished_at IS NOT NULL
 AND a.failure->>'code'='SECTION_REVIEW_DEADLINE' AND a.failure->>'uncertain'='true'
 AND c.role='research' AND c.state='saved' AND c.finished_at<=a.started_at
 AND NOT EXISTS(SELECT 1 FROM jobs newer WHERE newer.project_id=head.project_id AND newer.id IS DISTINCT FROM $7::uuid
    AND (newer.payload->>'retryAbortedReviewAttempt'=a.id::text OR newer.payload#>>'{sectionRecovery,stoppedReview,attemptId}'=a.id::text))
 `,[projectId,headId,originId,attemptId,taskId,lineage.candidateId,successorId])
 if(rows.length!==1)return null
 const row=rows[0],{candidateHash,...card}=row.candidate??{},revision=row.policySnapshot?.revision
 const verified=(receipt,role,id)=>receipt?.scope==='section-agent'&&receipt.role===role&&receipt.attemptId===id&&
  receipt.sessionId==='section-'+role+'-'+id&&receipt.requestedPolicyRevision===revision
 if(!isOriginalMaterialsLane(row.payload)||!isOriginalMaterialsLane(row.rootPayload)||row.payload.researchContinuationVersion!==1||
   row.rootPayload.researchContinuationVersion!==1||!eq(row.spec.id,taskId)||card.finding?.taskId!==taskId||digest(card)!==candidateHash||
   !verified(row.researchReceipt,'research',row.candidateId)||row.researchReceipt.outcome!=='completed'||
   !verified(row.reviewReceipt,'review',row.attemptId)||row.reviewReceipt.outcome!=='uncertain')return null
 return {id:headId,payload:row.payload,policySnapshot:row.policySnapshot,revision,taskId,attemptId,candidateHash,
   candidateId:row.candidateId,reviewCount:row.reviewCount,originId,inheritanceHash:digest(lineage)}
}
