import {isDeepStrictEqual} from 'node:util'
import {publicEvidenceRetryGrant,authenticatePublicEvidenceFailure,diagnosePublicEvidenceFailure} from './public-evidence-native-retry.mjs'
import {verifiedPolicySources,verifiedPublicSources} from './policy-evidence.mjs'
import {decodeSectionResearchResponse} from './section-response.mjs'
import {digest} from './dossier/contract.mjs'
import {restoredSectionInputHash,checkArchivedResearchLineage} from './archived-research-lineage.mjs'

export const publicEvidenceRetrySnapshotSql=`
WITH RECURSIVE
 predecessors AS (
  SELECT i.id,i.status,g.id AS has_section,
   (i.status='failed' AND i.finished_at IS NOT NULL AND g.id IS NULL AND r.job_id IS NULL
    AND i.execution_metadata#>>'{parent,status}'='not_recorded'
    AND coalesce(i.execution_metadata->'executions','[]'::jsonb)='[]'::jsonb
    AND coalesce(i.execution_metadata->'usage','null'::jsonb) IN ('null'::jsonb,'[]'::jsonb)
    AND coalesce(i.execution_metadata->'images','[]'::jsonb)='[]'::jsonb
    AND coalesce(i.execution_metadata->'search','[]'::jsonb)='[]'::jsonb
   ) AS never_dispatched
  FROM jobs i LEFT JOIN pd_section_agent_runs r ON r.job_id=i.id AND r.project_id=i.project_id
   LEFT JOIN LATERAL (SELECT a.id FROM pd_section_agent_attempts a WHERE a.job_id=i.id LIMIT 1) g ON true
  WHERE i.project_id=$1 AND i.kind='workflow' AND i.id IS DISTINCT FROM $5::uuid
   AND i.payload#>>'{sectionRecovery,publicEvidenceRetry,jobId}'=$2::uuid::text
   AND i.payload#>>'{sectionRecovery,publicEvidenceRetry,taskId}'=$3
 ), head AS (
  SELECT r.*,j.payload,j.policy_snapshot AS policy,j.status AS job_status,
    d.payload->>'snapshotHash' AS dossier_hash,d.payload->'state' AS dossier_state
  FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   JOIN pd_dossier_tasks d ON d.job_id=j.id AND d.project_id=r.project_id
  WHERE r.project_id=$1 AND r.job_id=$2 AND j.kind='workflow' AND j.status='partial'
   AND r.status='partial' AND r.continuation_id IS NOT DISTINCT FROM $6::uuid
   AND (SELECT count(*) FROM predecessors)<=1
   AND NOT EXISTS(SELECT 1 FROM predecessors p WHERE p.never_dispatched IS DISTINCT FROM true)
   AND (SELECT id FROM jobs WHERE project_id=$1 AND kind='workflow' ORDER BY created_at DESC,id DESC LIMIT 1)=
    coalesce($5::uuid,(SELECT id FROM predecessors ORDER BY id LIMIT 1),j.id)
   AND NOT EXISTS(SELECT 1 FROM jobs x WHERE x.project_id=$1 AND x.kind='workflow' AND x.status IN ('queued','running','cancelling') AND x.id IS DISTINCT FROM $5::uuid)
   AND j.policy_snapshot->>'revision'=r.policy_revision::text
   AND j.payload->>'sectionAgents'='true' AND j.payload->>'researchMatrix'='true' AND j.payload->>'deepReport'='true'
   AND d.payload->>'snapshotHash' ~ '^[a-f0-9]{64}$'
 ), chain AS (
  SELECT h.job_id,h.resume_from,0 depth,ARRAY[h.job_id] path FROM head h
  UNION ALL
  SELECT p.job_id,p.resume_from,c.depth+1,c.path||p.job_id
  FROM chain c JOIN pd_section_agent_runs p ON p.job_id=c.resume_from AND p.continuation_id=c.job_id
  JOIN head h ON p.project_id=h.project_id AND p.owner_id=h.owner_id AND p.outline_version=h.outline_version
     AND p.plan_hash=h.plan_hash AND p.policy_revision=h.policy_revision
  WHERE c.depth<32 AND NOT p.job_id=ANY(c.path)
 ), chosen AS (
  SELECT t.* FROM pd_section_agent_tasks t JOIN head h ON h.job_id=t.job_id
  WHERE t.task_id=$3 AND t.state='blocked' AND t.block_reason='research_failed' AND t.research_count=1 AND t.review_count=0
   AND t.revision=0 AND t.candidate_id IS NULL AND t.review_id IS NULL
   AND cardinality(t.feedback)=0 AND cardinality(t.feedback_hashes)=0
   AND t.repair_attempt_id IS NULL AND t.repair_reply_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL
   AND t.final_grounding_replay_attempt_id IS NULL AND t.authorized_review_revision IS NULL
   AND t.authorized_revision_replay_attempt_id IS NULL AND t.review_replay_attempt_id IS NULL
 ), attempted AS (
  SELECT a.* FROM chosen t JOIN pd_section_agent_attempts a ON a.job_id=t.job_id AND a.task_id=t.task_id AND a.revision=t.revision
   JOIN head h ON h.job_id=a.job_id
  WHERE ($4::uuid IS NULL OR a.id=$4) AND a.role='research' AND a.state='failed' AND a.result IS NULL AND a.finished_at IS NOT NULL
   AND a.failure->>'code'='WORKFLOW_POLICY_INVALID' AND a.failure->>'message'='官方引用与实际读取的原文不匹配。'
   AND a.failure->'uncertain'='false'::jsonb
   AND a.receipt->>'outcome'='completed' AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research'
   AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'sessionId'='section-research-'||a.id::text
   AND a.receipt->>'requestedPolicyRevision'=h.policy_revision::text AND NOT (a.receipt?'formatRetry')
   AND a.receipt#>'{parent,requests,0}' IS NOT NULL AND a.receipt#>'{calls,0}' IS NOT NULL
   AND a.receipt#>'{webFetches,0}' IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other JOIN chain c ON c.job_id=other.job_id
    WHERE other.task_id=t.task_id AND other.id<>a.id)
 ), deps AS (
  SELECT d.task_id,ord,coalesce(v.result->'adoptedCandidate',a.result) candidate
  FROM chosen t CROSS JOIN LATERAL unnest(t.dependencies) WITH ORDINALITY k(id,ord)
    JOIN pd_section_agent_tasks d ON d.job_id=t.job_id AND d.task_id=k.id AND d.state='approved'
    JOIN pd_section_agent_attempts a ON a.id=d.candidate_id AND a.task_id=d.task_id AND a.revision=d.revision AND a.role='research' AND a.state='saved'
    JOIN chain ca ON ca.job_id=a.job_id
    JOIN pd_section_agent_attempts v ON v.id=d.review_id AND v.task_id=d.task_id AND v.revision=d.revision AND v.role='review' AND v.state='saved'
    JOIN chain cv ON cv.job_id=v.job_id
  WHERE v.result->>'decision'='pass' AND (coalesce(v.result->'adoptedCandidate',a.result)->>'candidateHash') ~ '^[a-f0-9]{64}$'
 )
 SELECT h.job_id AS "jobId",h.project_id AS "projectId",h.owner_id AS "ownerId",h.job_status AS "jobState",
    h.status AS "runState",h.continuation_id AS "continuationId",h.outline_version AS "outlineVersion",
    h.policy_revision AS "policyRevision",h.input_hash AS "inputHash",h.plan_hash AS "planHash",
    h.dossier_hash AS "dossierHash",h.dossier_state AS "dossierState",h.payload,h.policy,
    t.task_id AS "taskId",t.spec,t.dependencies,t.state,t.block_reason AS "blockReason",t.revision,
    t.research_count AS "researchCount",t.review_count AS "reviewCount",t.candidate_id AS "candidateId",t.review_id AS "reviewId",
    a.id AS "attemptId",a.role,a.state AS "attemptState",a.receipt,a.failure,a.result,
    (SELECT job_id FROM chain WHERE resume_from IS NULL) AS "originJobId",
    (SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',task_id,'state','approved','savedReviewDecision','pass','candidate',candidate)
      ORDER BY ord),'[]'::jsonb) FROM deps) AS "approvedDependencies"
 FROM head h JOIN chosen t ON t.job_id=h.job_id JOIN attempted a ON a.job_id=h.job_id AND a.task_id=t.task_id
 WHERE EXISTS(SELECT 1 FROM chain WHERE resume_from IS NULL)
   AND cardinality(t.dependencies)=(SELECT count(*) FROM deps)
   AND cardinality(t.dependencies)=(SELECT count(DISTINCT task_id) FROM deps)`

export async function readPublicEvidenceRetrySnapshot(db,{projectId,jobId,taskId,attemptId=null,child=null,continuation=null}){
 const {rows}=await db.query(publicEvidenceRetrySnapshotSql,[projectId,jobId,taskId,attemptId,child,continuation])
 if(rows.length!==1)return null
 const r=rows[0]
 if(!await checkArchivedResearchLineage(db,projectId,jobId,r.originJobId,continuation))return null
 if(restoredSectionInputHash({payload:r.payload,policy:r.policy,dossier:{snapshotHash:r.dossierHash,state:r.dossierState}})!==r.inputHash)return null
 const {ownerId,jobState,runState,continuationId,outlineVersion,policyRevision,inputHash,planHash,dossierHash}=r
 const head={latest:true,jobId,projectId,ownerId,jobState,runState,continuationId,outlineVersion,policyRevision,inputHash,planHash,dossierHash,
  instructionHash:digest(r.payload.text??'')}
 return {head,task:{jobId,taskId,spec:r.spec,dependencies:r.dependencies,state:r.state,blockReason:r.blockReason,revision:r.revision,
  researchCount:r.researchCount,reviewCount:r.reviewCount,candidateId:r.candidateId,reviewId:r.reviewId},
  attempt:{id:r.attemptId,jobId,taskId,revision:r.revision,role:r.role,state:r.attemptState,latestForTask:true,totalTaskAttempts:1,
   receipt:r.receipt,failure:r.failure,result:r.result},approvedDependencies:r.approvedDependencies,payload:r.payload,policySnapshot:r.policy}
}


export async function lockedPublicEvidenceRetry(db,projectId,jobId,grant,child,linked=true){
 if(typeof grant?.authorizedBy!=='string'||!grant.authorizedBy||grant.projectId!==projectId||grant.jobId!==jobId)return null
 const frame=await readPublicEvidenceRetrySnapshot(db,{projectId,jobId,taskId:grant.taskId,attemptId:grant.sourceAttemptId,
  child,continuation:linked?child:null})
 if(!frame)return null
 const h=frame.head
 if(!['projectId','ownerId','jobId','planHash','inputHash','dossierHash','instructionHash','outlineVersion','policyRevision'].every(k=>h[k]===grant[k])||
  frame.task.revision!==grant.revision||grant.researchCountBefore!==1||grant.reviewCountBefore!==0||
  ![grant.transcriptHash,grant.promptHash,grant.responseHash].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)))return null
 return frame
}

export async function provePublicEvidenceRetry(db,workers,project,headId,taskId){
 if(typeof taskId!=='string'||!/^outline-(?:0[1-9]|1[01])-[1-9][0-9]*$/u.test(taskId)||typeof workers?.replaySectionAttempt!=='function')return null
 const f=await readPublicEvidenceRetrySnapshot(db,{projectId:project.id,jobId:headId,taskId})
 if(!f)return null
 const replay=options=>workers.replaySectionAttempt(project,options)
 let verified,doc,packet
 try{
  const raw=await replay({attemptId:f.attempt.id,role:'research',sessionId:f.attempt.receipt.sessionId,policyRevision:f.head.policyRevision,
   policySnapshot:f.policySnapshot,expectedExecution:f.attempt.receipt})
  const marker='\n任务数据：',loc=raw.prompt.lastIndexOf(marker)
  if(loc<0)return null
  packet=JSON.parse(raw.prompt.slice(loc+marker.length))
  if(!isDeepStrictEqual(packet.task,f.task.spec)||packet.brief!==(f.payload.text??'')||
   !Array.isArray(packet.evidence)||!Array.isArray(packet.approvedDependencies)||
   packet.previousCandidate||packet.feedback?.length)return null
  verified=await authenticatePublicEvidenceFailure({...f,replay:async()=>raw,inputPacket:packet})
  if(!verified)return null
  doc=decodeSectionResearchResponse(verified.response)
 }catch{return null}
 // The worker independently reconstructs the entire current packet and checks
 // it against the native signed source before any paid request.
 const diagnostics=diagnosePublicEvidenceFailure({archive:verified,candidate:doc,firstPublicEvidenceIndex:packet.evidence.length+doc.materials.length,
  verifyOne(category,item,reads){
   try{return (category==='policySources'?verifiedPolicySources:verifiedPublicSources)([item],reads).length===1}catch{return false}
  }})
 if(!diagnostics?.some(x=>x.conclusionIndexes?.length))return null
 const grant=publicEvidenceRetryGrant({...f,archive:verified,context:f.head})
 return grant?{id:headId,payload:f.payload,revision:f.head.policyRevision,policySnapshot:f.policySnapshot,publicEvidenceRetry:grant}:null
}
