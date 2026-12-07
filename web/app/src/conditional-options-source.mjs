import {isDeepStrictEqual as eq} from 'node:util'
import {digest} from './dossier/contract.mjs'
import {checkArchivedResearchLineage} from './archived-research-lineage.mjs'
import {isOriginalMaterialsLane} from './inline-citation-authority.mjs'
import {oneConditionalResearchRetry} from './conditional-options-retry-proof.mjs'
import {planConditionalOriginalOptions} from './conditional-option-frontier.mjs'

export async function readConditionalOptionsSource(db,projectId,headId,taskId,successorId=null){
 return readOptionHead(db,projectId,headId,taskId,successorId,false)
}
async function readOptionHead(db,projectId,headId,taskId,successorId,historical){
 const {rows:[envelope]}=await db.query(`
 WITH RECURSIVE l(id,parent,seen) AS (
  SELECT r.job_id,r.resume_from,ARRAY[r.job_id] FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
  WHERE r.project_id=$1 AND r.job_id=$2 AND r.status='partial' AND j.status='partial' AND j.kind='workflow'
    AND (r.continuation_id IS NULL OR r.continuation_id=$3::uuid)
    AND ($4::boolean OR r.job_id=(SELECT job_id FROM pd_section_agent_runs WHERE project_id=$1 AND job_id IS DISTINCT FROM $3::uuid ORDER BY sequence_id DESC LIMIT 1))
  UNION ALL SELECT p.job_id,p.resume_from,l.seen||p.job_id FROM pd_section_agent_runs p JOIN l ON l.parent=p.job_id
  WHERE p.project_id=$1 AND p.continuation_id=l.id AND NOT p.job_id=ANY(l.seen) AND cardinality(l.seen)<32
 ), manifest AS (
 SELECT t.task_id AS "taskId",t.state,t.block_reason AS reason,t.revision,t.research_count AS "researchCount",t.review_count AS "reviewCount",
  t.candidate_id AS "candidateId",t.review_id AS "reviewId",t.dependencies,t.spec,t.feedback,
  (cardinality(t.feedback_hashes)<>0 OR t.repair_attempt_id IS NOT NULL OR t.repair_reply_attempt_id IS NOT NULL OR t.scope_review_attempt_id IS NOT NULL
  OR t.final_grounding_replay_attempt_id IS NOT NULL OR t.authorized_review_revision IS NOT NULL OR t.authorized_revision_replay_attempt_id IS NOT NULL
  OR t.review_replay_attempt_id IS NOT NULL) AS "hasRepairMarker",
  coalesce(va.result->'adoptedCandidate',ca.result) AS candidate,coalesce(va.result->'adoptedCandidate',ca.result)->>'candidateHash' AS "candidateHash",
  coalesce(va.result->>'decision'='pass' AND va.role='review' AND va.state='saved' AND va.task_id=t.task_id AND va.revision=t.revision
  AND va.job_id IN (SELECT id FROM l) AND ca.job_id IN (SELECT id FROM l)
  AND ca.role='research' AND ca.state='saved' AND ca.task_id=t.task_id AND ca.revision=t.revision,false) AS "signedApproval"
 FROM pd_section_agent_tasks t LEFT JOIN pd_section_agent_attempts ca ON ca.id=t.candidate_id
 LEFT JOIN pd_section_agent_attempts va ON va.id=t.review_id
 WHERE t.job_id=$2 AND EXISTS(SELECT 1 FROM l WHERE parent IS NULL))
 SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS revision,r.continuation_id AS successor,
 (SELECT id FROM l WHERE parent IS NULL) AS origin,
 (SELECT jsonb_agg(to_jsonb(m) ORDER BY m."taskId") FROM manifest m) AS manifest,
 (SELECT jsonb_agg(DISTINCT a.task_id ORDER BY a.task_id) FROM pd_section_agent_attempts a JOIN l ON a.job_id=l.id) AS attempted
 FROM jobs j JOIN pd_section_agent_runs r ON j.id=r.job_id AND j.project_id=r.project_id
 WHERE j.project_id=$1 AND j.id=$2 AND EXISTS(SELECT 1 FROM l WHERE id=$2)
 `,[projectId,headId,successorId,historical])
 if(!envelope?.origin||!Array.isArray(envelope.manifest)||!isOriginalMaterialsLane(envelope.payload)||
  envelope.payload.researchContinuationVersion!==1||
  !await checkArchivedResearchLineage(db,projectId,headId,envelope.origin,envelope.successor))return null
 const validated=envelope.manifest.map(({candidate,...row})=>{
  const {candidateHash,...card}=candidate??{}
  return {...row,signedApproval:row.signedApproval&&candidateHash===digest(card)&&card.finding?.taskId===row.taskId}
 })
 const draft=planConditionalOriginalOptions({rows:validated,taskId,priorAttemptTaskIds:envelope.attempted??[],
  verifiedCurrentOutline:true,sourceOnly:true})
 if(!draft)return null
 // Keep original order for stable evidence numbering; only the two exact
 // unresolved context edges can be withheld, not any required results.
 const target=validated.find(t=>t.taskId===taskId),openEdges=target.dependencies.filter(id=>!draft.unresolved.includes(id))
 const {manifest,attempted,successor,...source}=envelope
 const proof={...draft,openEdges,sourceHead:headId,baselineHash:digest(validated),originalSpecHash:digest(target.spec),
  originalDependencyHash:digest(target.dependencies),contextDigest:digest(validated.filter(x=>openEdges.includes(x.taskId)))}
 return {...source,conditionalOptions:proof}
}

// This endpoint binds one v2 research to the original grant and the sole
// terminal v1 attempt. It never chooses an older head as the new parent.
export async function readConditionalOptionsRetry(db,projectId,headId,taskId,successorId=null){
 const {rows:[head]}=await db.query(`
 SELECT cur.payload,cur.policy_snapshot AS "policySnapshot",r.policy_revision AS revision,
   r.resume_from AS parent,r.continuation_id AS successor
 FROM pd_section_agent_runs r JOIN jobs cur ON cur.id=r.job_id AND cur.project_id=r.project_id
 JOIN pd_section_agent_runs prior ON prior.job_id=r.resume_from AND prior.project_id=r.project_id AND prior.continuation_id=r.job_id
 WHERE r.project_id=$1 AND r.job_id=$2 AND r.status='partial' AND cur.status='partial' AND cur.kind='workflow'
 AND (r.continuation_id IS NULL OR r.continuation_id=$3::uuid)
 AND r.job_id=(SELECT job_id FROM pd_section_agent_runs WHERE project_id=$1 AND job_id IS DISTINCT FROM $3::uuid ORDER BY sequence_id DESC LIMIT 1)
 `,[projectId,headId,successorId])
 const grant=head?.payload?.sectionRecovery?.conditionalOptions
 if(!grant||grant.protocol||grant.retry||grant.taskId!==taskId||grant.sourceHead!==head.parent||
    head.payload.conditionalOptionsTask!==taskId||head.payload.recoverSectionRunJobId!==head.parent||
    !isOriginalMaterialsLane(head.payload)||!await checkArchivedResearchLineage(db,projectId,headId,head.parent,head.successor))return null
 const original=await readOptionHead(db,projectId,head.parent,taskId,headId,true)
 if(!original)return null
 const {rows:taskRows}=await db.query(`
 SELECT t.job_id AS "jobId",t.task_id AS "taskId",t.block_reason AS reason,t.research_count AS "researchCount",
 t.review_count AS "reviewCount",t.revision,t.state,t.dependencies,t.candidate_id AS "candidateId",t.review_id AS "reviewId",
 to_jsonb(t)-'job_id'-'created_at'-'updated_at'-'state'-'block_reason'-'research_count'-'review_count'-'revision'-'dependencies'-'candidate_id'-'review_id'
 AS "immutableFields" FROM pd_section_agent_tasks t WHERE t.job_id=ANY($1::uuid[])`,[[head.parent,headId]])
 const {rows:attempts}=await db.query(`SELECT id,job_id AS "jobId",task_id AS "taskId",role,state,revision,result,receipt,failure
 FROM pd_section_agent_attempts WHERE job_id=$1 ORDER BY id LIMIT 2`,[headId])
 const group=id=>taskRows.filter(row=>row.jobId===id).map(({jobId,...row})=>row)
 const retry=oneConditionalResearchRetry({taskId,headId,previousHeadId:head.parent,oldGrant:grant,
  proof:original.conditionalOptions,before:group(head.parent),after:group(headId),attempts})
 if(!retry)return null
 return {id:headId,payload:head.payload,revision:head.revision,policySnapshot:head.policySnapshot,
  conditionalOptions:{...original.conditionalOptions,sourceHead:headId,retry}}
}

export async function lockedConditionalOptions(db,projectId,headId,jobId,grant){
 if(!grant?.authorizedBy||grant.sourceHead!==headId)return null
 const {rows:[live]}=await db.query(`
 SELECT payload FROM jobs WHERE id=$1 AND project_id=$2 AND kind='workflow' AND status='running'
 AND payload->>'recoverSectionRunJobId'=$3 AND payload->>'conditionalOptionsTask'=$4`,[jobId,projectId,headId,grant.taskId])
 if(!eq(live?.payload?.sectionRecovery?.conditionalOptions,grant)||!isOriginalMaterialsLane(live.payload))return null
 if((live.payload.retryConditionalOptionsV2===true)!==!!grant.retry||grant.protocol!==undefined&&grant.protocol!=='v2'||grant.retry&&grant.protocol!=='v2')return null
 const read=grant.retry?readConditionalOptionsRetry:readConditionalOptionsSource
 const source=await read(db,projectId,headId,grant.taskId,jobId),{authorizedBy,protocol,...wanted}=grant
 return eq(source?.conditionalOptions,wanted)?source:null
}
