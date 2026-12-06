import {isDeepStrictEqual} from 'node:util';
import {strictReviewEnvelope} from './exact-review-envelope.mjs';
export const IDENTITY_REVISE_ONLY='identical-identity-revise-only-v1';
export function recoverIdenticalIdentityRevise(raw,task,hash,strict){
 if(typeof raw!=="string"||raw.length>240000||typeof task!=="string"||!task||typeof hash!=="string"||!/^[a-f0-9]{64}$/u.test(hash)||typeof strict!=="function")return;
 const s=raw.trim();
 if(!s.startsWith("{")||!s.endsWith("}"))return;
 let v;try{v=JSON.parse(s)}catch{return}
 if(!v||v.taskId!==task||v.candidateHash!==hash||v.decision!=="revise"||!Array.isArray(v.issues)||!v.issues.length||
    Object.keys(v).sort().join(",")!=="candidateHash,decision,issues,taskId")return;
 const tokens=[...s.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}:[\],]/gu)],roles=new Map(), allowed={taskId:task,candidateHash:hash};
 let depth=0, duplicate=null;
 for(let i=0;i<tokens.length;i++){
  const token=tokens[i][0];
  if(token==="{"||token==="["){depth++;continue}
  if(token==="}"||token==="]"){depth--;continue}
  if(depth!==1||!token.startsWith('"')||tokens[i+1]?.[0]!==":")continue;
  const key=JSON.parse(token);
  if(!Object.hasOwn(allowed,key))continue;
  if(token!==JSON.stringify(key)||tokens[i+2]?.[0]!==JSON.stringify(allowed[key]))return;
  if(roles.has(key)){
   if(duplicate||tokens[i-1]?.[0]!==","||![",","}"].includes(tokens[i+3]?.[0]))return;
   duplicate=[tokens[i-1].index,tokens[i+2].index+tokens[i+2][0].length];
  }
  roles.set(key,1);
 }
 if(!duplicate)return;
 const out=s.slice(0,duplicate[0])+s.slice(duplicate[1]);
 return strict(out,task,hash);
}
export function signedIdentityArchive({raw,scope,source,verified,strict,normalize,hash}){
 const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/u.test(v);
 if(!scope||!source||!verified||!strict||!normalize||!hash||
    scope.mode!=="identical-identity-revise-only-v1"||scope.taskId!==source.taskId||
    scope.candidateHash!==source.candidateHash||scope.projectId!==source.projectId||
    scope.attemptId!==source.attemptId||scope.jobId!==source.jobId||
    source.failure?.code!=="SECTION_INVALID"||source.failure?.message!=="逐节模型须返回完整 JSON。"||source.failure?.uncertain!==false||
    verified.role!=="review"||verified.projectId!==scope.projectId||verified.attemptId!==scope.attemptId||
    verified.sessionId!==source.sessionId||verified.policyRevision!==source.policyRevision||
    ![verified.promptHash,verified.responseHash,verified.transcriptHash].every(hex)||
    verified.promptHash!==source.failure.promptHash||verified.responseHash!==source.failure.responseHash||typeof raw!=="string"||hash(raw)!==verified.responseHash)return;
 const body=normalize(raw,scope.taskId,scope.candidateHash,strict);
 if(!body)return;
 const normalized=JSON.parse(body);
 if(normalized.decision!=="revise"||!Array.isArray(normalized.issues)||!normalized.issues.length)return;
 return {body,normalization:{mode:scope.mode,normalizedHash:hash(body),sourceHash:verified.responseHash,transcriptHash:verified.transcriptHash}};
}
export async function readDirectIdentityReview(db,projectId,jobId,taskId,continuationId=null){
 if(typeof taskId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/u.test(taskId))return;
 const {rows}=await db.query(`
 SELECT j.payload,j.policy_snapshot AS "policySnapshot",r.policy_revision AS "policyRevision",r.outline_version AS "outlineVersion",
    a.id AS "attemptId",a.receipt,a.failure,t.candidate_id AS "candidateId",b.result AS "candidateData",
    t.revision,t.dependencies,t.spec,t.feedback,t.research_count AS "researchCount",t.review_count AS "reviewCount"
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND j.project_id=r.project_id
 JOIN projects p ON p.id=r.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts a ON a.job_id=r.job_id AND a.task_id=t.task_id AND a.revision=t.revision AND a.role='review'
 JOIN pd_section_agent_attempts b ON b.id=t.candidate_id AND b.job_id=r.job_id AND b.task_id=t.task_id AND b.revision=t.revision
 JOIN LATERAL(SELECT version,input_hash,confirmed_at FROM outline_versions WHERE project_id=r.project_id ORDER BY version DESC LIMIT 1) o ON true
 WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status='partial' AND r.status='partial'
   AND p.owner_id=r.owner_id AND p.archived_at IS NULL AND r.resume_from IS NULL AND r.continuation_id IS NOT DISTINCT FROM $4::uuid
   AND o.version=r.outline_version AND o.confirmed_at IS NOT NULL AND o.input_hash=j.payload->>'outlineInputHash'
   AND p.state#>>'{project,currentRevision}'=j.payload->>'baseRevision'
   AND j.payload->>'sectionAgents'='true' AND j.payload->>'generatePresentation'='true'
   AND jsonb_typeof(j.payload->'researchPlan')='object' AND j.payload->>'sectionContractHash' ~ '^[a-f0-9]{64}$'
   AND (j.policy_snapshot->>'revision')::int=r.policy_revision
   AND t.state='blocked' AND t.block_reason='review_failed' AND t.research_count BETWEEN 1 AND 3 AND t.review_count=1
   AND t.review_id IS NULL AND t.review_replay_attempt_id IS NULL AND t.scope_review_attempt_id IS NULL AND t.authorized_review_revision IS NULL
   AND b.role='research' AND b.state='saved' AND b.result->>'candidateHash' ~ '^[a-f0-9]{64}$'
   AND a.state='failed' AND a.result IS NULL AND a.finished_at IS NOT NULL
   AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'uncertain'='false'
   AND a.failure->>'message'='逐节模型须返回完整 JSON。'
   AND a.receipt->>'scope'='section-agent' AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'role'='review'
   AND a.receipt->>'sessionId'='section-review-'||a.id::text AND a.receipt->>'outcome'='completed'
   AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text AND a.receipt#>'{calls,0}' IS NOT NULL AND a.receipt#>'{parent,requests,0}' IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts q WHERE q.job_id=a.job_id AND q.task_id=a.task_id AND q.role='review' AND q.id<>a.id)
 `,[projectId,jobId,taskId,continuationId]);
 if(rows.length!==1)return;
 const r=rows[0];
 const bound={mode:IDENTITY_REVISE_ONLY,taskId,projectId,jobId,attemptId:r.attemptId,candidateHash:r.candidateData.candidateHash};
 const grant={...bound,currentJobId:jobId,originalJobId:jobId,originalAttemptId:r.attemptId,candidateId:r.candidateId,
  promptHash:r.failure.promptHash,responseHash:r.failure.responseHash};
 const source={...r,...bound,sessionId:r.receipt.sessionId};
 const task={spec:r.spec,dependencies:r.dependencies,feedback:r.feedback,revision:r.revision,researchCount:r.researchCount,reviewCount:r.reviewCount};
 return {bound,grant,source,task,original:{jobId,task,candidate:{data:r.candidateData},attempt:{receipt:r.receipt,failure:r.failure}}};
}
export async function proveDirectIdentityReview(db,workers,project,jobId,taskId,{digest,validateReview}){
 const frozen=await readDirectIdentityReview(db,project.id,jobId,taskId);
 if(!frozen)return;
 const s=frozen.source;
 try{
  const saved=await workers.replaySectionAttempt(project,{attemptId:s.attemptId,role:'review',sessionId:s.sessionId,policyRevision:s.policyRevision,
      policySnapshot:s.policySnapshot,expectedExecution:s.receipt});
  if(!isDeepStrictEqual(saved.execution,s.receipt)||digest(saved.prompt)!==s.failure.promptHash)return;
  const clean=signedIdentityArchive({raw:saved.response,scope:frozen.bound,source:s,verified:saved.proof,
    hash:digest,normalize:recoverIdenticalIdentityRevise,strict:strictReviewEnvelope});
  if(!clean)return;
  const result=await validateReview(clean.body,frozen.original);
  if(result?.decision!=='revise'||result.modelDecision!=='revise'||result.platformGate||!result.issues?.length)return;
  return {id:jobId,revision:s.policyRevision,payload:s.payload,policySnapshot:s.policySnapshot,
    archivedReviewEnvelope:{...frozen.grant,reviewedEnvelopeHash:digest(clean.body),transcriptHash:saved.proof.transcriptHash}};
 }catch{return;}
}

export function recheckDirectIdentityBody({grant,raw,proof,failure,sessionId,policyRevision,digest}){
 if(grant?.mode!==IDENTITY_REVISE_ONLY||grant.jobId!==grant.currentJobId||grant.jobId!==grant.originalJobId||
    grant.attemptId!==grant.originalAttemptId||proof?.promptHash!==grant.promptHash||
    proof?.responseHash!==grant.responseHash||proof?.transcriptHash!==grant.transcriptHash)return;
 const rec=signedIdentityArchive({raw,scope:grant,source:{...grant,failure,sessionId,policyRevision},
  verified:proof,strict:strictReviewEnvelope,normalize:recoverIdenticalIdentityRevise,hash:digest});
 return rec&&digest(rec.body)===grant.reviewedEnvelopeHash?rec.body:undefined;
}

