import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
const digest=text=>createHash('sha256').update(text).digest('hex')
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value)

const continuation=Object.freeze({
 project:'540d6dfe-e4e0-43ba-9eca-61bce24b8e90',head:'0762b5ff-c6b8-4005-8207-01edb264c8e6',
 root:'feffe4f4-1b79-4723-9d6e-4922ac6735da',task:'outline-06-5',firstReview:'aedb1671-3eec-464d-a84e-31a8ceb3be43',
 attempt:'15afb6ae-33db-46af-ab99-861518a61177',candidate:'d878e2cb2ba39fe10900f568169ee8d88c39223cf7edfe00988b922220698d44',
 dossier:'7a0115f6a5bb8b42a05eaecba366f171237d8379de228ed02ce3ee45c58a2ae3',
 transcript:'94562b9db54fc2fd977bf97b797c0e6859bf1b34c4e8ed15db242a989b02c9bc'
})
function optedS16Frame(f){
 return process.env.PREDESIGN_S16_CONTINUATION_065==='s16-v4-15afb6ae'&&
  f.projectId===continuation.project&&f.id===continuation.head&&f.binding.taskId===continuation.task&&
  f.binding.candidateHash===continuation.candidate&&f.attempt.id===continuation.attempt&&
  f.outlineVersion===4&&f.policyRevision===162&&f.reviewCount===2&&f.binding.reviewCount===2
}
async function proveContinuationAncestry(db,f){
 if(!optedS16Frame(f))return
 const d=f.payload.sectionRecovery,prior=d?.frozenReview
 if(!d||Object.keys(d).sort().join(',')!=='contractHash,frozenReview,jobId'||d.jobId!==continuation.root||
  d.contractHash!==f.payload.sectionContractHash||prior?.taskId!=='outline-01-1'||prior.sourceJobId!==continuation.root||
  prior.candidateId!=='15b37021-6bf3-448c-9c92-a901e285f597'||prior.attemptId!=='dc2c4383-fdba-407c-97ce-f92df13c4a4e'||
  prior.transcriptHash!=='8baa69c57a4fca781eca0c969d3023d7d035d4c4f6ecbadd5c7036340c8f8dd8'||
  prior.authorizedBy!=='admin'||prior.candidateHash!=='ab26cc8487d17d422dc3e1ab8bd8b11b16b759c202741698b24444acd1724d67'||
  prior.promptHash!=='a8dcfd5ac41b687241ac3812b203ddd6f7b3d6acd524a21dec8acb269c049008'||prior.responseHash!=='cf261db511c357306849ed41a0f4b231dae70bde520de25bb2309dd0274d9ece'||prior.inputHash!==f.inputHash||prior.planHash!==f.planHash||
  prior.outlineVersion!==4||prior.policyRevision!==162||prior.reviewCount!==2)return
 const {rows:[r]}=await db.query(`
 SELECT prior.job_id root,head.job_id child,origin.payload->>'inputFingerprint' fingerprint,
   hd.payload->>'snapshotHash' dossier,hd.payload->>'inputHash' "dossierInput"
 FROM pd_section_agent_runs head
 JOIN pd_section_agent_runs prior ON prior.job_id=head.resume_from AND prior.continuation_id=head.job_id
 JOIN jobs fresh ON fresh.id=head.job_id AND fresh.project_id=head.project_id
 JOIN jobs origin ON origin.id=prior.job_id AND origin.project_id=head.project_id
 JOIN pd_dossier_tasks hd ON hd.job_id=head.job_id AND hd.project_id=head.project_id
 JOIN pd_dossier_tasks od ON od.job_id=prior.job_id AND od.project_id=head.project_id
 WHERE head.project_id=$1 AND head.job_id=$2 AND prior.project_id=$1 AND prior.job_id=$3 AND prior.resume_from IS NULL
   AND head.outline_version=4 AND prior.outline_version=4 AND head.policy_revision=162 AND prior.policy_revision=162
   AND head.plan_hash=prior.plan_hash AND head.input_hash=prior.input_hash AND origin.policy_snapshot=fresh.policy_snapshot
   AND NOT (origin.payload ? 'sectionRecovery') AND fresh.payload->>'inputFingerprint'=origin.payload->>'inputFingerprint'
   AND fresh.payload->'researchPlan'=origin.payload->'researchPlan' AND fresh.payload->>'text'=origin.payload->>'text'
   AND fresh.payload->>'outlineInputHash'=origin.payload->>'outlineInputHash'
   AND hd.payload->>'snapshotHash'=$4 AND hd.payload->>'snapshotHash'=od.payload->>'snapshotHash'
   AND hd.payload->>'inputHash'=od.payload->>'inputHash' AND hd.payload->>'sourceJobId'=$3::text
   AND (SELECT count(*) FROM pd_section_agent_tasks t WHERE t.job_id=head.job_id AND t.state='approved')=9
   AND (SELECT count(*) FROM pd_section_agent_tasks t WHERE t.job_id=head.job_id AND t.state='blocked' AND t.block_reason='dependency')=18
   AND EXISTS(SELECT FROM pd_section_agent_tasks target WHERE target.job_id=head.job_id AND target.task_id='outline-06-5'
     AND target.research_count=2 AND target.review_count=2 AND target.candidate_id=$7)
   AND EXISTS(SELECT 1 FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.review_id
      WHERE t.job_id=head.job_id AND t.task_id='outline-01-1' AND t.state='approved' AND a.id=$5
        AND t.candidate_id=$6 AND a.job_id=head.job_id AND a.role='review' AND a.state='saved' AND a.result->>'decision'='pass')
 `,[continuation.project,continuation.head,continuation.root,continuation.dossier,continuation.firstReview,prior.candidateId,f.candidateId])
 if(!r||r.root!==continuation.root||r.child!==continuation.head||r.fingerprint!==f.payload.inputFingerprint||!sha(r.dossierInput)||r.dossier!==continuation.dossier)return
 return digest(JSON.stringify({root:r.root,child:r.child,fingerprint:r.fingerprint,dossier:r.dossier,dossierInput:r.dossierInput,prior}))
}

// No guessed repair or parsing of prose. Only a short, completed bare response
// with no JSON material qualifies here. Other format cases retain old routes.
export function isBareInvalidReview(s){
 if(typeof s!=='string')return false
 const t=s.trim()
 return t.length>0&&Buffer.byteLength(t)<=128&&/^[\p{L}\p{N}._ \t]+$/u.test(t)&&
 !/refus|reject|denied|cannot|unable|error|blocked|policy|拒绝|不能|无法|规则/iu.test(t)
}
function classifiedArchive(f,archive){
 const r=f.attempt.receipt,p=archive.proof
 if(f.binding.ancestryHash&&(!optedS16Frame(f)||r.parent?.requests?.length!==2))return false
 if(r.parent?.requests?.length===1)return !archive.frozenFallback&&isBareInvalidReview(archive.response)
 const k=archive.frozenFallback
 return r.parent?.requests?.length===2&&r.calls?.length===2&&(f.binding.ancestryHash?(optedS16Frame(f)&&k?.scope==='verified-s16-065-continuation-invalid-hash'&&p.transcriptHash===continuation.transcript):(k?.scope==='verified-primary-no-output-fallback-malformed'||(
   k?.scope==='verified-primary-no-output-fallback-s16-invalid-hash'&&
   process.env.PREDESIGN_S16_FROZEN_HASH_REVIEW==='s16-v4-dc2c4383'&&
   f.id==='feffe4f4-1b79-4723-9d6e-4922ac6735da'&&f.projectId==='540d6dfe-e4e0-43ba-9eca-61bce24b8e90'&&
   f.attempt.id==='dc2c4383-fdba-407c-97ce-f92df13c4a4e'&&f.outlineVersion===4&&f.policyRevision===162&&f.reviewCount===2&&f.binding.reviewCount===2&&
   p.transcriptHash==='8baa69c57a4fca781eca0c969d3023d7d035d4c4f6ecbadd5c7036340c8f8dd8')))&&
 k.projectId===f.projectId&&k.attemptId===f.attempt.id&&k.taskId===f.binding.taskId&&k.candidateHash===f.binding.candidateHash&&
 k.policyRevision===f.policyRevision&&k.transcriptHash===p.transcriptHash&&k.promptHash===p.promptHash&&k.responseHash===p.responseHash&&
 isDeepStrictEqual(k.requestSeqs,r.parent.requests.map(e=>e.seq))&&isDeepStrictEqual(k.callSeqs,r.calls.map(e=>e.seq))
}
export function proveFrozenReviewArchive(f,archive){
 const a=f?.attempt,r=a?.receipt,p=archive?.proof
 if(!a||a.state!=='failed'||a.result!==null||!a.finished||a.failure?.code!=='SECTION_INVALID'||a.failure.uncertain!==false||
  r?.scope!=='section-agent'||r.outcome!=='completed'||r.role!=='review'||r.attemptId!==a.id||
  r.sessionId!=='section-review-'+a.id||r.requestedPolicyRevision!==f.policyRevision||
  !isDeepStrictEqual(r,archive?.execution)||p?.projectId!==f.projectId||p.policyRevision!==f.policyRevision||
  p.role!=='review'||p.attemptId!==a.id||p.sessionId!==r.sessionId||!sha(p.transcriptHash)||
  typeof archive.prompt!=='string'||!(typeof archive.response==='string')||
  p.promptHash!==digest(archive.prompt)||p.responseHash!==digest(archive.response)||
  p.promptHash!==a.failure.promptHash||p.responseHash!==a.failure.responseHash||!classifiedArchive(f,archive))return
 return Object.freeze({...f.binding,transcriptHash:p.transcriptHash})
}
export async function readFrozenReviewFrame(db,projectId,jobId,taskId,expectedHash,currentWorkerJobId=null){
 if(!sha(expectedHash))return
 const {rows:[f]}=await db.query(`
 WITH RECURSIVE dependent(task_id) AS (
  SELECT $3::text UNION
  SELECT t.task_id FROM pd_section_agent_tasks t JOIN dependent d ON d.task_id=ANY(t.dependencies)
  WHERE t.job_id=$2 AND t.state='blocked' AND t.block_reason='dependency'
 )
 SELECT j.id,j.payload,j.policy_snapshot AS "policySnapshot",r.project_id AS "projectId",
   r.outline_version AS "outlineVersion",r.policy_revision AS "policyRevision",r.input_hash AS "inputHash",
   r.plan_hash AS "planHash",t.candidate_id AS "candidateId",t.revision,t.review_count AS "reviewCount",
   jsonb_build_object('id',a.id,'state',a.state,'result',a.result,'finished',a.finished_at IS NOT NULL,
       'failure',a.failure,'receipt',a.receipt) AS attempt
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id
 JOIN pd_section_agent_tasks t ON t.job_id=r.job_id AND t.task_id=$3
 JOIN pd_section_agent_attempts card ON card.id=t.candidate_id AND card.job_id=r.job_id AND card.task_id=t.task_id
 JOIN LATERAL (SELECT * FROM pd_section_agent_attempts x WHERE x.job_id=r.job_id AND x.task_id=t.task_id
   AND x.revision=t.revision AND x.role='review' ORDER BY x.started_at DESC,x.id DESC LIMIT 1) a ON true
 WHERE j.id=$2 AND j.kind='workflow' AND j.project_id=$1 AND r.project_id=$1
  AND j.status IN ('partial','failed') AND r.status IN ('partial','blocked')
  AND r.continuation_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM jobs new WHERE new.project_id=$1 AND new.status IN ('queued','running','cancelling') AND new.id IS DISTINCT FROM $5::uuid)
  AND t.state='blocked' AND t.block_reason='review_failed' AND t.review_id IS NULL AND t.review_count=2
  AND card.state='saved' AND card.role='research' AND card.revision=t.revision
  AND card.result->>'candidateHash'=$4 AND card.result#>>'{finding,taskId}'=$3
  AND NOT EXISTS (SELECT 1 FROM pd_section_agent_tasks extra WHERE extra.job_id=$2 AND extra.task_id<>$3
     AND NOT (extra.state='approved' OR (extra.state='blocked' AND extra.block_reason='dependency' AND extra.task_id IN (SELECT task_id FROM dependent))))
 `,[projectId,jobId,taskId,expectedHash,currentWorkerJobId])
 if(!f||!f.payload?.sectionAgents||!f.payload.generatePresentation||!f.payload.deepReport||!f.payload.researchMatrix||
  !sha(f.inputHash)||!sha(f.planHash)||!sha(f.attempt.failure?.promptHash)||!sha(f.attempt.failure?.responseHash))return
 f.binding={sourceJobId:f.id,taskId,candidateId:f.candidateId,candidateHash:expectedHash,attemptId:f.attempt.id,
  revision:f.revision,reviewCount:f.reviewCount,promptHash:f.attempt.failure.promptHash,responseHash:f.attempt.failure.responseHash,
  inputHash:f.inputHash,planHash:f.planHash,outlineVersion:f.outlineVersion,policyRevision:f.policyRevision}
 if(f.payload.sectionRecovery&&optedS16Frame(f)){
  const ancestryHash=await proveContinuationAncestry(db,f)
  if(!ancestryHash)return
  f.binding.ancestryHash=ancestryHash
 }
 return f
}
