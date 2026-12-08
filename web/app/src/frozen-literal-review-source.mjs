import {isDeepStrictEqual as same} from 'node:util'
import {frozenLiteralReviewGrant} from './frozen-literal-review-grant.mjs'
const marker='\n任务数据：'
const hex=/^[0-9a-f]{64}$/u
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u
// Database projection for the admission check. The project's normal enqueue
// lock serializes the final recheck and a newly reserved job.
export async function readFrozenLiteralFrame(db,{project,headId,taskId}){
 if(!uuid.test(project?.id??'')||!project.owner_id||!uuid.test(headId??'')||typeof taskId!=='string'||!taskId)return null
 const args=[project.id,headId,taskId,project.owner_id]
 const {rows}=await db.query(`WITH RECURSIVE a(id,parent,origin,n,path) AS (
  SELECT r.job_id,r.resume_from,v.job_id,0,ARRAY[r.job_id]
  FROM pd_section_agent_runs r
  JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
  JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.task_id=t.task_id AND v.role='review' AND v.state='saved'
  WHERE r.project_id=$1 AND r.job_id=$2 AND r.owner_id=$4 AND r.status='partial' AND r.continuation_id IS NULL
  UNION ALL SELECT r.job_id,r.resume_from,a.origin,a.n+1,a.path||r.job_id
  FROM pd_section_agent_runs r JOIN a ON a.parent=r.job_id
  WHERE r.project_id=$1 AND r.owner_id=$4 AND a.id<>a.origin AND a.n<15 AND NOT r.job_id=ANY(a.path))
 SELECT a.id AS "jobId",a.parent AS "resumeFrom",r.continuation_id AS "continuationId",
  j.status AS "jobStatus",r.status AS "runStatus",r.owner_id AS "ownerId",r.project_id AS "projectId",j.payload,
  j.payload->>'outlineInputHash' AS "outlineInputHash",j.payload->>'sectionContractHash' AS "contractHash",
  r.input_hash AS "inputHash",r.plan_hash AS "planHash",r.policy_revision AS "policyRevision",
  r.outline_version AS "outlineVersion",j.policy_snapshot AS "policySnapshot",d.payload AS "dossierTask",
  d.payload->>'inputHash' AS "dossierInputHash",d.payload->>'snapshotHash' AS "dossierSnapshotHash",
  d.payload->>'sourceJobId' AS "dossierSourceJobId", cj.project_id AS "candidateProjectId",
  jsonb_build_object('taskId',t.task_id,'state',t.state,'blockReason',t.block_reason,'revision',t.revision,
   'spec',t.spec,'dependencies',t.dependencies,'candidateId',t.candidate_id,'reviewId',t.review_id,
   'feedback',t.feedback,'feedbackHashes',t.feedback_hashes,'researchCount',t.research_count,'reviewCount',t.review_count) AS task,
  jsonb_build_object('id',c.id,'taskId',c.task_id,'jobId',c.job_id,'role',c.role,'state',c.state,'revision',c.revision,'result',c.result) AS candidate,
  jsonb_build_object('id',v.id,'taskId',v.task_id,'jobId',v.job_id,'role',v.role,'state',v.state,'revision',v.revision,'result',v.result,'receipt',v.receipt) AS review
 FROM a JOIN pd_section_agent_runs r ON r.job_id=a.id
 JOIN jobs j ON j.id=a.id AND j.project_id=$1 AND j.kind='workflow'
 JOIN pd_dossier_tasks d ON d.job_id=a.id AND d.project_id=$1
 JOIN pd_section_agent_tasks t ON t.job_id=a.id AND t.task_id=$3
 JOIN pd_section_agent_attempts c ON c.id=t.candidate_id
 JOIN jobs cj ON cj.id=c.job_id AND cj.project_id=$1 AND cj.kind='workflow'
 JOIN pd_section_agent_attempts v ON v.id=t.review_id
 WHERE t.authorized_review_revision IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
 ORDER BY a.n`,args)
 const head=rows[0],origin=rows.at(-1),candidate=origin?.candidate,review=origin?.review
 // Version 1 supports root sections and the case where the inherited original
 // candidate came either from a proven frame or the pinned dossier parent.
 if(!head||origin.jobId!==review.jobId||head.ownerId!==project.owner_id||!Array.isArray(head.task.dependencies)||
    head.task.dependencies.length||!uuid.test(head.dossierSourceJobId??'')||
    !rows.every(x=>x.dossierSourceJobId===head.dossierSourceJobId&&x.candidateProjectId===project.id)||
    !(candidate.jobId===head.dossierSourceJobId||rows.some(x=>x.jobId===candidate.jobId)))return null
 const {rows:active}=await db.query("SELECT id FROM jobs WHERE project_id=$1 AND status IN ('queued','running','cancelling') LIMIT 1",[project.id])
 const {rows:prior}=await db.query(`SELECT 1 FROM jobs WHERE project_id=$1 AND kind='workflow'
   AND payload#>>'{sectionRecovery,frozenLiteralReview,oldReviewId}'=$2 LIMIT 1`,[project.id,review.id])
 if(active.length||prior.length)return null
 return {frames:rows,origin,head,review,candidate,activeJobs:active,priorRecovery:false}
}
export function nativeArchivedReviewMatches(native,attemptId){
 const requests=native?.parent?.requests
 return Boolean(native?.sessionId&&native.role==='review'&&native.scope==='section-agent'&&native.outcome==='completed'&&
  native.attemptId===attemptId&&Array.isArray(requests)&&requests.length&&
  requests.every((q,i)=>q?.sessionId===native.sessionId&&Number.isSafeInteger(q?.seq)&&(i===0||q.seq>requests[i-1].seq)))
}
export async function proveFrozenLiteralRequest({db,workers,project,selector,livePolicy,digest,sectionInputHash,
 sectionReview,sectionReviewEvidence,sectionReviewEcho}){
 const frame=await readFrozenLiteralFrame(db,{project,headId:selector.headJobId,taskId:selector.taskId})
 if(!frame||!same(frame.head.policySnapshot,livePolicy))return null
 const {review,candidate,origin}=frame,native=review.receipt
 if(!nativeArchivedReviewMatches(native,review.id)||typeof workers?.replaySectionAttempt!=='function')return null
 try{
  const archive=await workers.replaySectionAttempt(project,{role:'review',attemptId:review.id,sessionId:native.sessionId,
    policyRevision:origin.policyRevision,policySnapshot:livePolicy,expectedExecution:native})
  const proof=archive?.proof
  if(proof?.projectId!==project.id||proof.policyRevision!==origin.policyRevision||proof.role!=='review'||
     proof.attemptId!==review.id||proof.sessionId!==native.sessionId||
     ![proof.promptHash,proof.responseHash,proof.transcriptHash].every(x=>hex.test(x??''))||
     proof.promptHash!==digest(archive.prompt)||proof.responseHash!==digest(archive.response)||
     !Array.isArray(archive.materialReads)||archive.materialReads.length)return null
  const at=archive.prompt.lastIndexOf(marker)
  if(at<0)return null
  const packet=JSON.parse(archive.prompt.slice(at+marker.length)),card=candidate.result
  const evidence=sectionReviewEvidence(card,[])
  const decision=sectionReview(archive.response,origin.task.spec,card,evidence,
   sectionReviewEcho(card,[],packet.priorReviewIssues??[],origin.payload.researchContinuationVersion))
  const grant=frozenLiteralReviewGrant({frames:frame.frames,requestedTaskId:selector.taskId,
   requestedCandidateHash:selector.candidateHash,livePolicy,digest,sectionInputHash,
   priorRecovery:frame.priorRecovery,activeJobs:frame.activeJobs,
   archive:{proof:{promptHash:proof.promptHash,responseHash:proof.responseHash,transcriptHash:proof.transcriptHash},
    attemptId:review.id,execution:archive.execution,promptTaskId:packet.task?.id,promptCandidateHash:packet.candidateHash,
    promptFinding:packet.finding,promptEvidence:packet.evidence,expectedEvidence:evidence,normalizedDecision:decision,webReads:archive.webReads}})
  return grant?{grant,priorPayload:frame.head.payload,policySnapshot:frame.head.policySnapshot}:null
 }catch{return null}
}
