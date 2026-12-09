import {checkedStagePreview} from './reviewed-stage-preview.mjs';
import {bindReviewedStageInput,isFirstReviewedStageWriter} from './reviewed-stage-input.mjs';
import {checkArchivedResearchLineage} from '../archived-research-lineage.mjs';
import {proveArchiveCopyTaskInputs,proveArchiveCopySuccessor} from './archived-copy-task-inputs.mjs';
import {copyEnvelopeReceipt} from '../recovered-copy-preview.mjs';
import {proveResearchEditorialScope} from './research-editorial-scope.mjs';
import {omitRejectedCopyInstruction} from './failed-copy-dossier.mjs';
/** PostgreSQL adapter. All new tables are additive. Sources remain in existing materials/jobs. */
import {randomUUID} from 'node:crypto';
import {proveScopedWriter,scopedWriterInstructionIds} from './scoped-writing-continuation.mjs';
import {relative,isAbsolute} from 'node:path';
import {materialUploadIssue} from '../material-policy.mjs';
import {excludeInternalPreview,parsePreviewAttestations} from './preview-attestation.mjs';
const previewAttestations=parsePreviewAttestations(process.env.PREDESIGN_DOSSIER_INTERNAL_PREVIEWS);
import {DOSSIER_VERSION,clone,digest,requireThat,problem,inputFingerprint,nextSnapshot,selectRecords,assessTask,validateCandidate,sourceCoverage,validateQuery,markdown} from './contract.mjs';
const rows=async(c,sql,args=[])=>(await c.query(sql,args)).rows;
export const MIGRATION=`
CREATE TABLE IF NOT EXISTS pd_dossier_sources(
 project_id uuid NOT NULL REFERENCES projects(id),source_id text NOT NULL,source_hash text NOT NULL,
 payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(project_id,source_id,source_hash));
CREATE TABLE IF NOT EXISTS pd_dossier_interactions(
 id uuid PRIMARY KEY,project_id uuid NOT NULL REFERENCES projects(id),request_id text NOT NULL,
 fingerprint text NOT NULL,text text NOT NULL,intent text NOT NULL,actor_id text NOT NULL,
 target_record_id text,reason text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(project_id,request_id));
CREATE TABLE IF NOT EXISTS pd_dossier_versions(
 project_id uuid NOT NULL REFERENCES projects(id),revision integer NOT NULL,job_id uuid,
 input_hash text NOT NULL,snapshot_hash text NOT NULL,payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(project_id,revision),UNIQUE(project_id,job_id));
CREATE TABLE IF NOT EXISTS pd_dossier_requests(
 project_id uuid NOT NULL REFERENCES projects(id),request_id text NOT NULL,fingerprint text NOT NULL,
 response jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(project_id,request_id));
CREATE TABLE IF NOT EXISTS pd_dossier_tasks(
 id uuid PRIMARY KEY,project_id uuid NOT NULL REFERENCES projects(id),request_id text NOT NULL,
 fingerprint text NOT NULL,job_id uuid,query jsonb NOT NULL,payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(project_id,request_id),UNIQUE(project_id,job_id));
CREATE TABLE IF NOT EXISTS pd_dossier_audits(
 id uuid PRIMARY KEY,project_id uuid NOT NULL REFERENCES projects(id),job_id uuid,
 kind text NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS pd_capability_reviews(
 project_id uuid NOT NULL REFERENCES projects(id),skill_id text NOT NULL,basis_id text NOT NULL,
 revision integer NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,skill_id,basis_id,revision));
CREATE INDEX IF NOT EXISTS pd_dossier_version_latest ON pd_dossier_versions(project_id,revision DESC);
CREATE INDEX IF NOT EXISTS pd_dossier_task_project ON pd_dossier_tasks(project_id,created_at DESC);
`;
const utc=v=>v instanceof Date?v.toISOString():String(v);
function source(sourceId,kind,name,text,extra={}){return {sourceId,kind,name,text,sha256:digest(text),...extra};}
const sha256=/^[0-9a-f]{64}$/
function repeatsSectionInstruction(job,sourceJob){
 const p=job?.payload,s=sourceJob?.payload,r=p?.sectionRecovery,stopped=r?.stopped
 const resumedStop=sourceJob?.status==='cancelled'&&stopped?.reason==='aborted'&&!!stopped.authorizedBy&&
  stopped.attemptId===p.resumeStoppedAttempt&&sha256.test(stopped.transcriptHash)&&stopped.sessionId==='section-research-'+p.resumeStoppedAttempt
 const review=r?.stoppedReview,reviewAttempt=p?.retryAbortedReviewAttempt
 const resumedReview=sourceJob?.status==='cancelled'&&p?.acknowledgePriorUsageUncertain===true&&
  p?.projectSourceOnly===true&&s?.projectSourceOnly===true&&p?.sectionResearchOnly===true&&s?.sectionResearchOnly===true&&
  !p.generatePresentation&&!s.generatePresentation&&!p.publicResearch&&!s.publicResearch&&!p.policyResearch&&!s.policyResearch&&
  typeof reviewAttempt==='string'&&/^[0-9a-f-]{36}$/.test(reviewAttempt)&&review?.attemptId===reviewAttempt&&
  review.sessionId==='section-review-'+reviewAttempt&&review.outcome==='aborted_without_verdict'&&
  review.accounting==='uncertain'&&review.authorization==='none'&&typeof review.authorizedBy==='string'&&!!review.authorizedBy&&
  review.reviewCount===2&&!!review.candidateId&&sha256.test(review.candidateHash)&&sha256.test(review.archiveHash)&&sha256.test(review.promptHash)&&
  Number.isInteger(review.dispatchCount)&&review.dispatchCount>=1&&review.dispatchCount<=3&&p.recoverSectionRunJobId===sourceJob.id
 if(job?.kind!=='workflow'||sourceJob?.kind!=='workflow'||!s||!r||job.id===sourceJob.id||r.jobId!==sourceJob.id
   ||(!resumedStop&&!resumedReview&&!['failed','partial'].includes(sourceJob.status))||p.sectionAgents!==true||s.sectionAgents!==true
   ||!sha256.test(p.sectionContractHash)||!sha256.test(s.sectionContractHash)||r.contractHash!==s.sectionContractHash||!sha256.test(s.inputFingerprint)
   ||s.inputFingerprint!==p.inputFingerprint||!sha256.test(s.outlineInputHash)||s.outlineInputHash!==p.outlineInputHash
   ||!Number.isSafeInteger(s.outlineVersion)||p.outlineVersion!==s.outlineVersion||p.baseRevision!==s.baseRevision
   ||!!p.sectionResearchOnly!==!!s.sectionResearchOnly||!!p.generatePresentation!==!!s.generatePresentation
   ||p.blockId||s.blockId||p.recoverSectionRunJobId&&p.recoverSectionRunJobId!==sourceJob.id)return false
 return (p.text===undefined||typeof p.text==='string')&&(s.text===undefined||typeof s.text==='string')&&(p.text??'')===(s.text??'')
}
export function dossierHistory(history){
 const archivedReports=new Set(),byId=new Map(history.map(job=>[job.id,job]))
 return history.filter(job=>{
  const payload=job.payload
  if(omitRejectedCopyInstruction(job))return false;
  // An authorized recovery replays its original instruction. An already adopted input keeps its identity in older snapshots.
  if(payload?.sectionRecovery)return job.archived||!repeatsSectionInstruction(job,byId.get(payload.sectionRecovery.jobId))
  if(job.kind!=='workflow'||payload?.deepReport!==true||payload.blockId||!payload.outlineInputHash||typeof payload.text!=='string')return true
  const signature=JSON.stringify([payload.outlineInputHash,payload.text])
  if(job.archived){archivedReports.add(signature);return true}
  return !['interrupted','failed'].includes(job.status)||!archivedReports.has(signature)
 })
}
export async function readInputs(c,p,internalPreviews=previewAttestations){
 const [project]=await rows(c,'SELECT name,metadata FROM projects WHERE id=$1',[p.id]);
 requireThat(project,'PROJECT','项目不存在',404);
 const materials=await rows(c,'SELECT id,filename,path,sha256,bytes,image,relative_path FROM materials WHERE project_id=$1 ORDER BY id',[p.id]);
 const interactions=await rows(c,'SELECT * FROM pd_dossier_interactions WHERE project_id=$1 ORDER BY created_at,id',[p.id]);
 const history=await rows(c,`SELECT j.id,j.kind,(j.payload - 'scopedResearch' #- '{sectionRecovery,previousScopes}') AS payload,j.created_at,j.status,
  EXISTS(SELECT 1 FROM pd_dossier_sources s WHERE s.project_id=j.project_id AND s.source_id='job:'||CAST(j.id AS text)) AS archived,
  j.error
  FROM jobs j WHERE project_id=$1 AND kind IN ('chat','outline','workflow') ORDER BY created_at,id`,[p.id]);
 // Resolve the additional saved/archived state only for actual copy failures.
 // Most dossier readers do not need these workflow-specific relations.
 for(const job of history){
  if(!omitRejectedCopyInstruction({...job,saved_draft:false,frozen:true}))continue;
  const [meta]=await rows(c,`SELECT
   EXISTS(SELECT 1 FROM workflow_drafts d WHERE d.project_id=$1 AND d.job_id=$2) AS saved_draft,
   EXISTS(SELECT 1 FROM pd_dossier_tasks t WHERE t.project_id=$1 AND t.job_id=$2) AS frozen,
   EXISTS(SELECT 1 FROM pd_dossier_versions v WHERE v.project_id=$1 AND
    (v.payload->>'sources') LIKE '%"job:'||CAST($2 AS text)||'"%') AS adopted`,[p.id,job.id]);
  if(meta?.adopted!==false)continue;
  job.saved_draft=meta.saved_draft;job.frozen=meta.frozen;
 }
 const notes=await rows(c,"SELECT id,text,anchor,status,created_at,reference FROM annotations WHERE project_id=$1 AND status <> 'deleted' ORDER BY created_at,id",[p.id]);
 const metadataText=JSON.stringify({name:project.name,...project.metadata},null,2);
 const sources=[source(`metadata:${p.id}`,'metadata','创建项目时的用户填写',metadataText,{intent:'statement'})];
 for(const m of materials){
  const path=relative(p.workspace,m.path).replaceAll('\\','/');
  requireThat(path&&!isAbsolute(path)&&!path.startsWith('../')&&path.startsWith('原始资料/'),'PATH','材料路径不在当前项目内');
  sources.push({sourceId:`material:${m.id}`,kind:'material',name:m.relative_path??m.filename,path,materialId:m.id,sha256:m.sha256,bytes:m.bytes,image:m.image??null});
 }
 for(const x of interactions)sources.push(source(`interaction:${x.id}`,'interaction','用户补充信息',x.text,{intent:x.intent,actorId:x.actor_id,createdAt:utc(x.created_at),...(x.target_record_id?{correctionTarget:x.target_record_id}:{})}));
 for(const x of dossierHistory(history))if(!excludeInternalPreview(p.id,x,internalPreviews)&&!x.payload?.planningMode&&typeof x.payload?.text==='string'&&x.payload.text.trim())sources.push(source(`job:${x.id}`,'conversation',x.kind==='workflow'?'稿件修改要求':x.kind==='outline'?'章节问答':'项目对话',x.payload.text,{intent:x.kind==='workflow'?'requirement':'statement',jobId:x.id,createdAt:utc(x.created_at)}));
 for(const x of notes)sources.push(source(`annotation:${x.id}`,'annotation','用户批注',x.text,{intent:'requirement',anchor:x.anchor,createdAt:utc(x.created_at)}));
 requireThat(sources.length<=5000,'SOURCE_LIMIT','来源超过单项目本批上限5000条，请先分拆项目');
 const retryText=await textForPolicyReview(c,p.id,sources);
 const inputs={projectId:p.id,metadata:project.metadata??{},sources,retryText};inputs.inputHash=inputFingerprint(inputs);return inputs;
}
function taskInputHash(inputs,snapshot,jobId,discussionJobId,annotationIds=[],publishedWritingSource=null){
 const writingIds=publishedWritingSource?scopedWriterInstructionIds(publishedWritingSource,inputs,snapshot):[];
 if(!writingIds||publishedWritingSource&&publishedWritingSource.jobId!==discussionJobId)return null;
 if((!jobId&&!discussionJobId&&!annotationIds.length)||inputs.inputHash===snapshot?.inputHash)return inputs.inputHash;
 // Discussion-to-outline is derived work. Only unarchived task instructions may
 // be excluded; every file, user supplement and already-adopted source still counts.
 const archived=new Set((snapshot?.sources??[]).map(s=>s.sourceId));
 const ownSources=[...[jobId,discussionJobId,...writingIds].filter(Boolean).map(id=>'job:'+id),...annotationIds.map(id=>'annotation:'+id)];
 const ignore=new Set(ownSources.filter(id=>!archived.has(id)));
 const withoutOwn={...inputs,sources:inputs.sources.filter(s=>!ignore.has(s.sourceId))};
 const previousHash=inputFingerprint(withoutOwn);
 return previousHash===snapshot?.inputHash?previousHash:inputs.inputHash;
}
function storedTaskState(task,snapshot,inputs){
 const origin=task.payload
 if(origin.sourceTaskId&&snapshot?.snapshotHash!==origin.snapshotHash)return {status:'stale',reason:'恢复作业原先冻结的总档已换版',currentRevision:snapshot?.revision??0}
 return assessTask(task,snapshot,taskInputHash(inputs,snapshot,origin.sourceJobId??task.job_id,origin.discussionJobId,origin.annotationIds,origin.publishedWritingSource))
}
async function recoveryPair(c,projectId,jobId,sourceId){
 const jobs=await rows(c,'SELECT id,kind,payload,status FROM jobs WHERE project_id=$1 AND (id=$2 OR id=$3)',[projectId,jobId,sourceId])
 const current=jobs.find(j=>j.id===jobId),source=jobs.find(j=>j.id===sourceId)
 requireThat(repeatsSectionInstruction(current,source),'TASK_STALE','恢复指令、原作业或已确认的研究范围发生变化。')
 return {current,source}
}
async function head(c,pid){const [row]=await rows(c,'SELECT payload FROM pd_dossier_versions WHERE project_id=$1 ORDER BY revision DESC LIMIT 1',[pid]);return row?.payload??null;}
// Existing published artifacts may carry their completed writer's task-local instruction.
// The normal exact input comparison still applies to every other source.
async function publishedImageWriter(c,p,body,snapshot,inputs,finalizingJobId=null){
 if(body?.generatePresentation!==true||!body.sourceVisualId||!body.baseDraftId||
   !body.imageEdits?.length||!body.noteTargets?.length||!body.annotationIds?.length)return null
 const notes=body.noteTargets.flatMap(group=>group.notes??[])
 if(notes.length!==body.annotationIds.length||notes.some(n=>n.kind!=='image'||
   !body.imageEdits.some(e=>e.itemId===n.itemId&&e.mediaId===n.mediaId)))return null
 const [proof]=await rows(c,`SELECT v.id AS visual_id,d.id AS draft_id,d.outline_version,
    j.id AS writer_id,j.payload->>'text' AS writer_text,t.id AS task_id,t.payload AS frozen
   FROM workflow_visuals v JOIN workflow_drafts d ON d.project_id=v.project_id AND d.id=v.draft_id
   JOIN jobs j ON j.project_id=v.project_id AND j.id=d.job_id AND j.kind='workflow' AND j.status='completed'
   JOIN pd_dossier_tasks t ON t.project_id=v.project_id AND t.job_id=j.id
   WHERE v.project_id=$1 AND v.id=$2 AND d.id=$3
    AND v.version=(SELECT max(published.version) FROM workflow_visuals published WHERE published.project_id=v.project_id)
    AND NOT EXISTS(SELECT 1 FROM workflow_drafts candidate WHERE candidate.project_id=d.project_id AND candidate.version>d.version
     AND NOT (($4::uuid IS NOT NULL AND candidate.job_id=$4::uuid AND candidate.version=d.version+1
      AND candidate.outline_version=d.outline_version AND candidate.input_hash=d.input_hash
      AND candidate.document->>'sourceDraftId'=d.id::text
      AND candidate.document->'imageRevision'->'pageIds'=$5::jsonb
      AND EXISTS(SELECT 1 FROM jobs current_job WHERE current_job.id=$4::uuid
       AND current_job.project_id=d.project_id AND current_job.kind='workflow' AND current_job.status='running')) IS TRUE)) `,
   [p.id,body.sourceVisualId,body.baseDraftId,finalizingJobId,JSON.stringify([...new Set(body.imageEdits.map(e=>'visual-page-'+e.itemId))])])
 if(!proof||proof.visual_id!==body.sourceVisualId||proof.draft_id!==body.baseDraftId||proof.outline_version!==body.outlineVersion||
   !proof.writer_id||typeof proof.writer_text!=='string'||!proof.writer_text.trim())return null
 const frozen=proof.frozen,sourceId='job:'+proof.writer_id
 if(!frozen||frozen.sourceTaskId||frozen.sourceJobId||frozen.projectId!==p.id||frozen.taskId!==proof.task_id||
   frozen.snapshotHash!==snapshot.snapshotHash||frozen.inputHash!==snapshot.inputHash||frozen.taskInstructionSourceId!==sourceId)return null
 const recorded=frozen.pendingSources?.filter(s=>s.sourceId===sourceId)
 const live=inputs.sources.find(s=>s.sourceId===sourceId)
 if(recorded?.length!==1||recorded[0].kind!=='conversation'||recorded[0].intent!=='requirement'||
   recorded[0].jobId!==proof.writer_id||recorded[0].sha256!==digest(proof.writer_text)||
   live?.jobId!==proof.writer_id||live.kind!=='conversation'||live.intent!=='requirement'||live.text!==proof.writer_text||
   live.sha256!==recorded[0].sha256)return null
 return proof.writer_id
}
async function isPublishedImageSourceCurrent(c,p,jobId,binding,snapshot,inputs,allowOwnDraft=false){
 if(!jobId||!binding||!snapshot)return false
 const [job]=await rows(c,"SELECT payload FROM jobs WHERE project_id=$1 AND id=$2 AND kind='workflow'",[p.id,jobId])
 const body=job?.payload
 if(!body||body.baseDraftId!==binding.draftId||body.sourceVisualId!==binding.visualId)return false
 return (await publishedImageWriter(c,p,body,snapshot,inputs,allowOwnDraft?jobId:null))===binding.jobId
}
async function completedScopedWriter(c,p,request,snapshot,inputs,activeJobId,{earlier=false,seen=new Set()}={}){
 if(!request?.baseDraftId||!request?.blockId||!request?.itemId)return null;
 if(seen.has(request.baseDraftId))return null;
 seen.add(request.baseDraftId);
 const [proof]=await rows(c,`SELECT d.id AS draft_id,d.version,d.outline_version,d.input_hash,
          d.document->>'sourceDraftId' AS source_draft_id,
          d.document->>'changedBlockId' AS changed_block,
          d.document->>'changedItemId' AS changed_item,
          d.document->'research'->>'writingOnlyRevision' AS writing_only,
          d.document->'research' AS latest_research,prev.document->'research' AS previous_research,
          prev.id AS previous_id,prev.version AS previous_version,prev.outline_version AS previous_outline,
          prev.input_hash AS previous_inputs,
          j.id AS job_id,j.kind,j.status,j.payload AS writer_payload,
          t.id AS task_id,t.payload AS archived
   FROM workflow_drafts d
   JOIN workflow_drafts prev ON prev.project_id=d.project_id
    AND prev.id::text=d.document->>'sourceDraftId' AND prev.version=d.version-1
   JOIN jobs j ON j.project_id=d.project_id AND j.id=d.job_id AND j.kind='workflow' AND j.status IN ('completed','partial')
   JOIN pd_dossier_tasks t ON t.project_id=d.project_id AND t.job_id=j.id
   WHERE d.project_id=$1 AND d.id=$2 AND ($3::boolean OR d.version=(SELECT max(r.version) FROM workflow_drafts r WHERE r.project_id=d.project_id))`,[p.id,request.baseDraftId,earlier]);
 if(!proof)return null;
 let sourceInputs=inputs;
 if(activeJobId){
  const [active]=await rows(c,"SELECT id,status,kind,payload FROM jobs WHERE project_id=$1 AND id=$2",[p.id,activeJobId]);
  if(!active||!['queued','running'].includes(active.status)||active.kind!=='workflow'||
     active.payload.baseDraftId!==request.baseDraftId||active.payload.blockId!==request.blockId||
     active.payload.itemId!==request.itemId||active.payload.text!==request.text)return null;
  const curr=inputs.sources.filter(s=>s.sourceId==='job:'+activeJobId);
  if(curr.length>1||curr.some(s=>s.kind!=='conversation'||s.intent!=='requirement'||s.jobId!==activeJobId||
     s.text!==request.text||s.sha256!==digest(request.text)))return null;
  sourceInputs={...inputs,sources:inputs.sources.filter(s=>s.sourceId!=='job:'+activeJobId)};
 }
 let previousWriter=null;
 if(proof.archived?.discussionJobId){
  const earlierInputs={...sourceInputs,sources:sourceInputs.sources.filter(s=>s.sourceId!=='job:'+proof.job_id)};
  previousWriter=await completedScopedWriter(c,p,{...proof.writer_payload,baseDraftId:proof.previous_id},snapshot,earlierInputs,null,{earlier:true,seen});
  if(!previousWriter)return null;
 }
 return proveScopedWriter({projectId:p.id,request,snapshot,inputs:sourceInputs,fingerprint:inputFingerprint,previousWriter,
  latest:{id:proof.draft_id,projectId:p.id,version:proof.version,outlineVersion:proof.outline_version,inputHash:proof.input_hash,
    sourceDraftId:proof.source_draft_id,changedBlockId:proof.changed_block,changedItemId:proof.changed_item,writingOnlyRevision:proof.writing_only==='true',jobId:proof.job_id,research:proof.latest_research},
  previous:{id:proof.previous_id,projectId:p.id,version:proof.previous_version,outlineVersion:proof.previous_outline,inputHash:proof.previous_inputs,research:proof.previous_research},
  writer:{id:proof.job_id,projectId:p.id,status:proof.status,kind:proof.kind,payload:proof.writer_payload},
  task:{id:proof.task_id,projectId:p.id,jobId:proof.job_id,payload:proof.archived}});
}

async function archivedCopyContext(c,p,request,snapshot,inputs,activeJobId,allowFailedArchive=false,copyEnvelopeHeadId=null){
 if(!snapshot||request?.copyOnlyRevision!==true||!request.baseDraftId)return null
 const queryDraft=async id=>id?(await rows(c,`SELECT d.id,d.version,d.project_id AS "projectId",d.job_id AS "jobId",
  d.document,j.kind AS "jobKind",j.status AS "jobStatus",j.payload,j.result
  FROM workflow_drafts d JOIN jobs j ON j.project_id=d.project_id AND j.id=d.job_id
  WHERE d.project_id=$1 AND d.id=$2`,[p.id,id]))[0]:null
 const selected=await queryDraft(request.baseDraftId)
 if(!selected)return null
 const [head]=await rows(c,'SELECT id FROM workflow_drafts WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id])
 if(copyEnvelopeHeadId){
  if(head?.id!==copyEnvelopeHeadId||!allowFailedArchive||!activeJobId)return null
  const current=await queryDraft(head.id),[failed]=await rows(c,'SELECT id,project_id AS "projectId",kind,status,payload,error FROM jobs WHERE project_id=$1 AND id=$2',
   [p.id,activeJobId])
  if(!copyEnvelopeReceipt(p.id,current,selected,failed))return null
  const key='job:'+current.jobId
  if(snapshot.sources.some(x=>x.sourceId===key)||inputs.sources.some(x=>x.sourceId===key))return null
 }else if(head?.id!==selected.id)return null
 const retry=selected.payload?.copyOnlyRevision===true
 const latest=retry?await queryDraft(selected.document.sourceDraftId):selected
 if(latest?.payload?.archivedCarry?.mode!=='formal-focus')return null
 const prior=await queryDraft(latest.document.sourceDraftId)
 const base=await queryDraft(prior?.document.sourceDraftId)
 if(!prior||!base)return null
 const [archiveJob]=await rows(c,'SELECT id,project_id AS "projectId",kind,status,payload FROM jobs WHERE project_id=$1 AND id=$2',
  [p.id,latest.payload.archivedCarry.sourceJobId])
 if(!archiveJob)return null
 const [priorFrozen]=await rows(c,'SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,prior.jobId])
 const [archiveFrozen]=await rows(c,'SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,archiveJob.id])
 const [active]=activeJobId?await rows(c,'SELECT id,project_id AS "projectId",kind,status,payload,error FROM jobs WHERE project_id=$1 AND id=$2',[p.id,activeJobId]):[]
 if(activeJobId&&!active)return null
 if(retry){
  const [completed]=await rows(c,'SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,selected.jobId])
  return proveArchiveCopySuccessor({projectId:p.id,request,active,newer:selected,older:latest,prior,base,archiveJob,
   priorFrozen:priorFrozen?.payload,archiveFrozen:archiveFrozen?.payload,completedFrozen:completed?.payload,snapshot,inputs,allowFailedArchive})
 }
 return proveArchiveCopyTaskInputs({projectId:p.id,request,active,latest,prior,base,archiveJob,
  priorFrozen:priorFrozen?.payload,archiveFrozen:archiveFrozen?.payload,snapshot,inputs})
}

async function verifyArchivedCopyGrant(c,p,jobId,grant,snapshot,inputs,allowFailedArchive=false,copyEnvelopeHeadId=null){
 const [row]=jobId?await rows(c,'SELECT payload FROM jobs WHERE project_id=$1 AND id=$2',[p.id,jobId]):[]
 const result=row&&await archivedCopyContext(c,p,row.payload,snapshot,inputs,jobId,allowFailedArchive,copyEnvelopeHeadId)
 return !!result&&digest(result)===digest(grant)
}
async function taskDossier(c,p,job){
 const snapshot=await head(c,p.id)
 if(!snapshot)return null
 const inputs=await readInputs(c,p)
 const handoff=['outline','workflow'].includes(job.kind)?job.payload?.planningSource:null
 let discussionJobId=handoff?.dossierHash===snapshot.snapshotHash?handoff.jobId:null
 if(job.payload?.siteDesignBaseJobId){
  const [prior]=await rows(c,`SELECT t.job_id FROM pd_dossier_tasks t JOIN jobs j ON j.id=t.job_id
   WHERE t.project_id=$1 AND t.job_id=$2 AND t.payload->>'snapshotHash'=$3 AND j.kind='workflow' AND j.status='completed'`,
   [p.id,job.payload.siteDesignBaseJobId,snapshot.snapshotHash])
  if(prior)discussionJobId=prior.job_id
 }
 let annotationIds=job.payload?.noteTargets?job.payload.annotationIds??[]:[]
 if(job.kind==='workflow'&&(job.payload?.imageEdits?.length&&job.payload.sourceVisualId||job.payload?.sectionResearchOnly&&job.payload?.publishedReview?.draftId)){
  // A completed adjustment to a published picture is task-local on subsequent picture edits.
  // Its original note remains in the archive. Materials and all other new inputs still take part in the fingerprint.
  const applied=await rows(c,`SELECT a.id FROM annotations a
   JOIN jobs done ON done.project_id=a.project_id AND done.id=a.batch_id AND done.status='completed'
   JOIN workflow_visuals v ON v.project_id=a.project_id AND v.id::text=done.result->>'visualId'
   JOIN workflow_drafts d ON d.project_id=a.project_id AND d.id=v.draft_id
   JOIN jobs original ON original.project_id=a.project_id AND original.id=d.job_id
   WHERE a.project_id=$1 AND a.status='completed' AND a.reference->>'kind'='image'
    AND original.payload->'annotationIds' ? a.id::text AND original.payload ? 'imageEdits'
    AND original.payload->>'sourceVisualId'=a.reference->>'visualId'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(original.payload->'noteTargets') targets,
      jsonb_array_elements(targets->'notes') noted WHERE noted->>'text'=a.text AND noted->>'itemId'=a.reference->>'itemId'
      AND noted->>'mediaId'=a.reference->>'mediaId')`,[p.id])
  annotationIds=[...new Set([...annotationIds,...applied.map(a=>a.id)])]
 }
 let publishedImageSource=null
 if(job.kind==='workflow'&&!discussionJobId&&taskInputHash(inputs,snapshot,job.id,null,annotationIds)!==snapshot.inputHash){
  const candidate=await publishedImageWriter(c,p,job.payload,snapshot,inputs)
  if(candidate&&taskInputHash(inputs,snapshot,job.id,candidate,annotationIds)===snapshot.inputHash){
   discussionJobId=candidate
   publishedImageSource={jobId:candidate,visualId:job.payload.sourceVisualId,draftId:job.payload.baseDraftId}
  }
 }
 let publishedWritingSource=null;
 if(job.kind==='workflow'&&!discussionJobId&&taskInputHash(inputs,snapshot,job.id,null,annotationIds)!==snapshot.inputHash){
  const binding=await completedScopedWriter(c,p,job.payload,snapshot,inputs,job.id);
  if(binding&&taskInputHash(inputs,snapshot,job.id,binding.jobId,annotationIds,binding)===snapshot.inputHash){
   discussionJobId=binding.jobId;
   publishedWritingSource=binding;
  }
 }
 const normalCurrent=taskInputHash(inputs,snapshot,job.id,discussionJobId,annotationIds,publishedWritingSource)===snapshot.inputHash
 const archivedWritingSource=!normalCurrent&&!discussionJobId&&!annotationIds.length&&job.kind==='workflow'?
  await archivedCopyContext(c,p,job.payload,snapshot,inputs,job.id):null
 return {snapshot,inputs,discussionJobId,annotationIds,publishedImageSource,publishedWritingSource,archivedWritingSource,
  stale:!normalCurrent&&!archivedWritingSource}
}
async function currentFrozenWorkflow(c,p,sourceJobId,snapshot,inputs,allowResearchEditorialScope=false,verifiedStageDraft=null){
 const [source]=await rows(c,'SELECT id,payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,sourceJobId])
 if(!snapshot&&!source)return
 const archived=source?.payload
 if(archived?.sourceTaskId)await recoveryPair(c,p.id,sourceJobId,archived.recoveryOfJobId)
 requireThat(snapshot&&archived&&snapshot.snapshotHash===archived.snapshotHash,'TASK_STALE','项目总档已变化，请按当前资料重新生成汇报。')
 const currentInputs=inputs??await readInputs(c,p)
 const inputHash=data=>taskInputHash(data,snapshot,archived.sourceJobId??sourceJobId,archived.discussionJobId,archived.annotationIds,archived.publishedWritingSource)
 if(inputHash(currentInputs)===archived.inputHash)return source
 if(allowResearchEditorialScope===true){
  const carried=archived.researchEditorialScope;
  const exactInherited=carried?.researchJobId&&(archived.recoveryOfJobId===carried.researchJobId||
    await checkArchivedResearchLineage(c,p.id,sourceJobId,carried.researchJobId));
  const editorial=await proveResearchEditorialScope(c,p,exactInherited?carried.researchJobId:sourceJobId,snapshot,currentInputs,verifiedStageDraft)
  if(editorial&&(!carried||exactInherited&&digest(editorial.binding)===digest(carried))&&inputHash(editorial.projectedInputs)===archived.inputHash)
    return {...source,editorialScope:editorial.binding}
 }
 throw problem('TASK_STALE','出现新的资料或用户决定，请按当前资料重新生成汇报。')
}
// Opt-in first stage writing uses the exact latest independently reviewed
// source-only head. Do not authorize any other unmerged dossier entries.
async function reviewedStageContext(c,p,body,snapshot,inputs,verifiedStageDraft=null){
 if(!isFirstReviewedStageWriter(body))return null;
 const [headRun]=await rows(c,`SELECT r.job_id AS id FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
  JOIN projects pr ON pr.id=r.project_id AND pr.owner_id=r.owner_id
  WHERE r.project_id=$1 AND r.job_id=$2 AND r.status='partial' AND r.continuation_id IS NULL AND j.kind='workflow' AND j.status='partial'
   AND r.outline_version=$3 AND r.policy_revision::text=j.policy_snapshot->>'revision'
   AND j.payload->>'inputFingerprint'=$4 AND j.payload->>'outlineInputHash'=$5
   AND j.payload->>'sectionResearchOnly'='true' AND j.payload->>'projectSourceOnly'='true'
   AND j.payload->>'researchEditorialScope'='true' AND j.payload->>'researchContinuationVersion'='1'
   AND COALESCE(j.payload->>'publicResearch','false')='false' AND COALESCE(j.payload->>'policyResearch','false')='false'
   AND r.job_id=(SELECT src.job_id FROM pd_section_agent_runs src JOIN jobs ordered ON ordered.id=src.job_id
    WHERE src.project_id=r.project_id ORDER BY ordered.created_at DESC,ordered.id DESC LIMIT 1)
   AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks t WHERE t.job_id=r.job_id AND t.state NOT IN('approved','blocked'))
   AND EXISTS(SELECT 1 FROM pd_section_agent_tasks t WHERE t.job_id=r.job_id AND t.state='approved')
   AND EXISTS(SELECT 1 FROM pd_section_agent_tasks t WHERE t.job_id=r.job_id AND t.state='blocked')`,
  [p.id,body.approvedSourceJobId,body.outlineVersion,body.inputFingerprint,body.outlineInputHash]);
 if(!headRun)return null;
 const live=await currentFrozenWorkflow(c,p,headRun.id,snapshot,inputs,true,verifiedStageDraft);
 if(!live?.editorialScope)return null;
 const proof=await proveResearchEditorialScope(c,p,live.editorialScope.researchJobId,snapshot,inputs,verifiedStageDraft)
 if(!proof||digest(proof.binding)!==digest(live.editorialScope)||inputFingerprint(proof.projectedInputs)!==snapshot.inputHash)return null;
 const binding=bindReviewedStageInput(body,live.payload,proof.binding,proof.successor)
 if(!binding)return null;
 if(proof.successor){
  const tasks=await rows(c,"SELECT task_id AS \"taskId\" FROM pd_section_agent_tasks WHERE job_id=$1 AND state='approved'",[headRun.id]);
  const approved=new Set(tasks.map(t=>t.taskId));
  if(approved.size<=proof.approvedTaskIds.length||proof.approvedTaskIds.some(id=>!approved.has(id)))return null;
 }
 return {binding,projectedInputs:proof.projectedInputs};
}
export const workflowPendingMessage='资料或对话有新变化，请先更新项目总档，再生成正式阶段稿。'
async function archiveSources(c,pid,sources){for(const s of sources)await c.query('INSERT INTO pd_dossier_sources(project_id,source_id,source_hash,payload) VALUES($1,$2,$3,$4) ON CONFLICT(project_id,source_id,source_hash) DO NOTHING',[pid,s.sourceId,s.sha256,s]);}
async function saveVersion(c,s){await c.query('INSERT INTO pd_dossier_versions(project_id,revision,job_id,input_hash,snapshot_hash,payload) VALUES($1,$2,$3,$4,$5,$6)',[s.projectId,s.revision,s.jobId,s.inputHash,s.snapshotHash,s]);}
export async function lockDossier(c,pid){await c.query("SELECT pg_advisory_xact_lock(hashtext(current_database() || ':' || current_schema() || ':dossier:' || $1))",[pid]);}
function preparation(source) {
 return source.kind==='material' ? materialUploadIssue(source.name) : null;
}
// Older mixed jobs archived every text input even if a drawing/archive stopped extraction.
// Offer text from zero-candidate batches for review. A later clean publication clears it.
async function textForPolicyReview(connection,projectId,sources) {
 const excluded=new Set(sources.filter(preparation).map(s=>s.sourceId));
 const retry=new Set();
 if(!excluded.size)return retry;
 const texts=new Set(sources.filter(s=>s.kind!=='material').map(s=>s.sourceId));
 const attempts=await rows(connection,`SELECT a.payload->>'sourceIds' AS source_ids,
    a.payload->>'candidateRecordCount' AS candidate_count
   FROM pd_dossier_audits a JOIN pd_dossier_versions v ON v.job_id=a.job_id AND v.project_id=a.project_id
   WHERE a.project_id=$1 AND a.kind='candidate_published' ORDER BY v.revision`,[projectId]);
 for(const attempt of attempts){
  const ids=JSON.parse(attempt.source_ids);
  const uncertain=Number(attempt.candidate_count)===0 && ids.some(id=>excluded.has(id));
  for(const id of ids){
   if(uncertain && texts.has(id))retry.add(id);
   else retry.delete(id);
  }
 }
 return retry;
}
function inventoryEntry({text,...source},retryText) {
 const issue=preparation(source);
 if(issue)return {...source,preparation:{label:issue.label,message:issue.message}};
 return retryText.has(source.sourceId)?{...source,reviewPreviousBatch:true}:source;
}
function pending(inputs,snapshot,reviewedSources=[]) {
 const done=new Map((snapshot?.coverage??[]).map(c=>[c.sourceId,c]));
 const reviewed=new Set(reviewedSources.map(source=>source.sourceId));
 return inputs.sources.filter(source=>{
  if(preparation(source))return false;
  if(inputs.retryText.has(source.sourceId) && !reviewed.has(source.sourceId))return true;
  const previous=done.get(source.sourceId);
  return !previous || previous.sourceHash!==source.sha256 || previous.state==='not_read';
 });
}
function requireEligibleSources(sources) {
 for(const source of sources){
  const issue=preparation(source);
  if(issue)throw problem('MATERIAL_PREPARATION',issue.message,415);
 }
}
export async function createDossierStore(db){
 await db.query(MIGRATION);
 async function transaction(p,fn){const c=await db.connect();try{await c.query('BEGIN');await lockDossier(c,p.id);const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
 async function request(p,requestId,body,fn){return transaction(p,async c=>{
  const fingerprint=digest(body),[old]=await rows(c,'SELECT * FROM pd_dossier_requests WHERE project_id=$1 AND request_id=$2',[p.id,requestId]);
  if(old){requireThat(old.fingerprint===fingerprint,'REQUEST_CONFLICT','请求编号已用于不同内容');return old.response;}
  const response=await fn(c);await c.query('INSERT INTO pd_dossier_requests(project_id,request_id,fingerprint,response) VALUES($1,$2,$3,$4)',[p.id,requestId,fingerprint,response]);return response;
 });}
 const store={
  transaction,request,lock:lockDossier,
  async current(p,connection){
   const read=async c=>{
    const snapshot=await head(c,p.id),inputs=await readInputs(c,p);
    const versions=await rows(c,'SELECT revision,job_id,snapshot_hash,created_at FROM pd_dossier_versions WHERE project_id=$1 ORDER BY revision DESC LIMIT 100',[p.id]);
    const tasks=await rows(c,'SELECT * FROM pd_dossier_tasks WHERE project_id=$1 ORDER BY created_at DESC LIMIT 100',[p.id]);
    const jobs=await rows(c,"SELECT id,status,result,error,progress,created_at,started_at,finished_at FROM jobs WHERE project_id=$1 AND kind='dossier' ORDER BY created_at DESC LIMIT 20",[p.id]);
    const publicEntry=source=>inventoryEntry(source,inputs.retryText);
    return {schemaVersion:DOSSIER_VERSION,snapshot,revision:snapshot?.revision??0,inputHash:inputs.inputHash,hasUnmergedInputs:inputs.inputHash!==(snapshot?.inputHash??null),pendingSources:pending(inputs,snapshot).map(publicEntry),inventory:inputs.sources.map(publicEntry),versions,jobs,tasks:tasks.map(t=>({id:t.id,jobId:t.job_id,createdAt:t.created_at,query:t.query,dossierRevision:t.payload.dossierRevision,...(t.payload.sourceTaskId?{sourceTaskId:t.payload.sourceTaskId,sourceJobId:t.payload.sourceJobId}:{}),...storedTaskState(t,snapshot,inputs)})),limits:{maxBatchSources:12,maxCandidateRecords:160},deployment:{kind:'web-dsh-dossier-r5',modelAdapter:'existing ProjectWorkers.run',allSkillsImplemented:false}};
   };
   return connection?read(connection):transaction(p,read);
  },
  async version(p,revision){const [v]=await rows(db,'SELECT payload FROM pd_dossier_versions WHERE project_id=$1 AND revision=$2',[p.id,revision]);requireThat(v,'NOT_FOUND','总档版本不存在',404);return v.payload;},
  async replaySource(p,jobId){
   const [job]=await rows(db,`SELECT j.id,j.project_id,j.owner_id,j.status,j.kind,j.payload,j.policy_snapshot,j.result,
    EXISTS (SELECT 1 FROM pd_dossier_versions v WHERE v.project_id=j.project_id AND v.job_id=j.id) AS published,
    EXISTS (SELECT 1 FROM pd_dossier_audits a WHERE a.project_id=j.project_id AND a.job_id=j.id AND a.kind='candidate_published') AS adopted
    FROM jobs j WHERE j.project_id=$1 AND j.id=$2`,[p.id,jobId]);
   requireThat(job&&(!job.owner_id||job.owner_id===p.owner_id),'REPLAY_SOURCE','当前项目中没有该原作业。',404);
   requireThat(job.kind==='dossier'&&job.status==='failed'&&!job.payload?.resumeDossierJobId&&job.result===null&&!job.published&&!job.adopted
     &&Number.isSafeInteger(job.policy_snapshot?.revision),'REPLAY_SOURCE','仅可续用尚无成果且有原模型策略的失败总档作业。');
   const audits=await rows(db,`SELECT kind,payload FROM pd_dossier_audits WHERE project_id=$1 AND job_id=$2`,[p.id,jobId]);
   const candidateErrors=['DOSSIER_TEXT','DOSSIER_JSON','DOSSIER_FIELDS','DOSSIER_SHAPE','DOSSIER_RECORDS','DOSSIER_LIMITATIONS','DOSSIER_ID',
    'DOSSIER_CLASS','DOSSIER_CHAPTER','DOSSIER_QUOTE','DOSSIER_VALUE','DOSSIER_LOCATOR','DOSSIER_READ_RECEIPT','DOSSIER_DUPLICATE','DOSSIER_EMPTY_METADATA'];
   requireThat(audits.length===1&&audits[0].kind==='candidate_rejected'&&audits[0].payload?.currentUnchanged===true
     &&candidateErrors.includes(audits[0].payload.code),'REPLAY_SOURCE','原作业缺少单一明确的候选拒收记录。');
   return job;
  },
  async recovered(p,jobId){const [v]=await rows(db,'SELECT payload FROM pd_dossier_versions WHERE project_id=$1 AND job_id=$2',[p.id,jobId]);return v?.payload??null;},
  async addInteraction(p,body,actor){return request(p,body.requestId,body,async c=>{
   const interactionId=randomUUID();
   await c.query('INSERT INTO pd_dossier_interactions(id,project_id,request_id,fingerprint,text,intent,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[interactionId,p.id,body.requestId,digest(body),body.text,body.intent,actor]);
   return {interactionId,sourceId:`interaction:${interactionId}`,state:'recorded_pending_extraction'};
  });},
  async prepare(p,body){return transaction(p,async c=>{
   const previous=await head(c,p.id),inputs=await readInputs(c,p);
   requireThat(body.expectedDossierRevision===(previous?.revision??0),'STALE','总档已更新，请刷新再整理');
   if(body.inputHash)requireThat(body.inputHash===inputs.inputHash,'INPUT_CHANGED','资料或对话已有变化，请刷新再整理');
   const requested=body.sourceIds?.length?inputs.sources.filter(s=>body.sourceIds.includes(s.sourceId)):pending(inputs,previous);
   if(body.sourceIds?.length)requireThat(requested.length===body.sourceIds.length,'SOURCE','所选来源不属于当前项目');
   requireEligibleSources(requested);
   requireThat(requested.length,'NO_PENDING','没有待整理输入；复核某份原件时请指定来源');
   const selected=[];let textBytes=0;
   for(const s of requested){if(selected.length>=12)break;const n=Buffer.byteLength(s.text??'');if(textBytes+n>64000&&selected.length)break;requireThat(n<=64000,'INPUT_SIZE','单条交互太长，请拆分');selected.push(s);textBytes+=n;}
   return {dossierBaseRevision:previous?.revision??0,dossierInputHash:inputs.inputHash,dossierSourceIds:selected.map(s=>s.sourceId),skillVersion:'dossier-intake-r5.1',remainingSources:requested.length-selected.length};
  });},
  async inputsForJob(p,job){return transaction(p,async c=>{
   const previous=await head(c,p.id),inputs=await readInputs(c,p);
   requireThat(inputs.inputHash===job.payload.dossierInputHash&&(previous?.revision??0)===job.payload.dossierBaseRevision,'STALE','排队后资料或总档已改变，未调用模型，请刷新重试');
   const sources=inputs.sources.filter(s=>job.payload.dossierSourceIds.includes(s.sourceId));
   requireThat(sources.length===job.payload.dossierSourceIds.length,'SOURCE','冻结来源集合已改变');
   requireEligibleSources(sources);
   return {previous,inputs,sources};
  });},
  async publish(p,job,candidate,selectedSources,reads,dossierReplay){return transaction(p,async c=>{
   const [jobState]=await rows(c,'SELECT status FROM jobs WHERE id=$1 AND project_id=$2 FOR UPDATE',[job.id,p.id]);
   requireThat(jobState?.status==='running','CANCELLED','任务已取消或不在运行，不能发布总档');
   const [prior]=await rows(c,'SELECT payload FROM pd_dossier_versions WHERE project_id=$1 AND job_id=$2',[p.id,job.id]);if(prior)return prior.payload;
   const previous=await head(c,p.id),inputs=await readInputs(c,p);
   requireThat(inputs.inputHash===job.payload.dossierInputHash&&(previous?.revision??0)===job.payload.dossierBaseRevision,'STALE','整理期间输入已改变，候选未覆盖当前总档');
   const coverage=sourceCoverage(selectedSources,reads,candidate.records);
   const excluded=inputs.sources.filter(preparation);
   const limitations=[...candidate.limitations,...excluded.map(s=>`${s.name} · ${preparation(s).message}`)];
   const snapshot=nextSnapshot(previous,{projectId:p.id,inputHash:inputs.inputHash,sources:inputs.sources,records:candidate.records,coverage,limitations,jobId:job.id,authoritativeSources:true});
   await archiveSources(c,p.id,inputs.sources);await saveVersion(c,snapshot);
   await c.query('INSERT INTO pd_dossier_audits(id,project_id,job_id,kind,payload) VALUES($1,$2,$3,$4,$5)',[randomUUID(),p.id,job.id,'candidate_published',{skillVersion:job.payload.skillVersion,sourceIds:selectedSources.map(s=>s.sourceId),readReceipts:reads,candidateRecordCount:candidate.records.length,snapshotHash:snapshot.snapshotHash,...(dossierReplay?{dossierReplay}:{})}]);
   // Publication and job acceptance share the same transaction. A cancellation cannot slip between them.
   const unreadSources=pending(inputs,snapshot,selectedSources).length+excluded.length;
   const limited=candidate.records.length===0||coverage.some(x=>['not_read','needs_ocr','metadata_only'].includes(x.state))||unreadSources>0;
   const result={response:`项目总档 V${snapshot.revision} 已保存；新增${snapshot.delta.length}条变化，${snapshot.conflicts.length}组待核差异。`,dossierRevision:snapshot.revision,snapshotHash:snapshot.snapshotHash,unreadSources,status:limited?'partial':'completed',professionalApproval:false,...(dossierReplay?{dossierReplay}:{})};
   await c.query("UPDATE jobs SET status=$3,result=$4,finished_at=now(),progress=$5 WHERE id=$1 AND project_id=$2",[job.id,p.id,result.status,result,{stage:result.status,label:limited?'总档已更新，仍有读取限制':'总档已更新',updatedAt:new Date().toISOString()}]);
   return snapshot;
  });},
  async reject(p,job,error){await db.query('INSERT INTO pd_dossier_audits(id,project_id,job_id,kind,payload) VALUES($1,$2,$3,$4,$5)',[randomUUID(),p.id,job.id,'candidate_rejected',{code:error.code??'DOSSIER_ERROR',message:error.code?.startsWith('DOSSIER_')?error.message:'模型或工具执行失败',currentUnchanged:true}]);},
  async correct(p,body,actor){return request(p,body.requestId,body,async c=>{
   const previous=await head(c,p.id);requireThat(previous&&previous.revision===body.expectedDossierRevision,'STALE','总档已改变，请基于当前版本更正');
   const old=previous.records.find(r=>r.recordId===body.recordId&&r.status==='active');requireThat(old,'RECORD','目标记录不存在或已被替代');requireThat(old.valueText!==body.valueText,'NO_CHANGE','更正值与当前值相同');
   const interactionId=randomUUID();await c.query('INSERT INTO pd_dossier_interactions(id,project_id,request_id,fingerprint,text,intent,actor_id,target_record_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[interactionId,p.id,body.requestId,digest(body),body.valueText,'correction',actor,old.recordId,body.reason]);
   const inputs=await readInputs(c,p),src=inputs.sources.find(s=>s.sourceId===`interaction:${interactionId}`);
   const raw={entityKey:old.entityKey,entityLabel:old.entityLabel,field:old.field,label:old.label,scope:old.scope,valueText:body.valueText,informationClass:old.informationClass==='document_statement'?'user_statement':old.informationClass==='user_decision'?'user_statement':old.informationClass,chapters:old.chapters,evidence:{sourceId:src.sourceId,quote:body.valueText,startLine:1,endLine:body.valueText.replace(/\r\n/g,'\n').split('\n').length}};
   const candidate=validateCandidate(JSON.stringify({records:[raw]}),{projectId:p.id,sources:[src]});
   const snapshot=nextSnapshot(previous,{projectId:p.id,inputHash:previous.inputHash,sources:inputs.sources,records:candidate.records,coverage:sourceCoverage([src],[],candidate.records),correction:{oldId:old.recordId,newId:candidate.records[0].recordId,reason:body.reason},limitations:['用户更正作为用户陈述保留，不代表官方材料已被修改。'],authoritativeSources:true});
   // Only this explicit correction is merged. Other pending uploads/conversations must stay pending.
   const beforeInputs={...inputs,sources:inputs.sources.filter(s=>s.sourceId!==src.sourceId)};
   if(inputFingerprint(beforeInputs)===previous.inputHash){snapshot.inputHash=inputs.inputHash;delete snapshot.snapshotHash;snapshot.snapshotHash=digest(snapshot);}
   await archiveSources(c,p.id,inputs.sources);await saveVersion(c,snapshot);return {revision:snapshot.revision,snapshotHash:snapshot.snapshotHash,oldId:old.recordId,newId:candidate.records[0].recordId};
  });},
  async captureTask(p,body,jobId=null,discussionJobId=null,annotationIds=[],publishedImageSource=null,publishedWritingSource=null,archivedWritingSource=null){return request(p,body.requestId,body,async c=>{
   const snapshot=await head(c,p.id),inputs=await readInputs(c,p);requireThat(snapshot,'NOT_READY','请先整理项目总档');
   requireThat(snapshot.revision===body.expectedDossierRevision,'STALE','总档版本已变化');
   if(publishedWritingSource){
    const [row]=await rows(c,"SELECT payload FROM jobs WHERE project_id=$1 AND id=$2",[p.id,jobId]);
    const now=row&&await completedScopedWriter(c,p,row.payload,snapshot,inputs,jobId);
    requireThat(!publishedImageSource&&discussionJobId===publishedWritingSource.jobId&&now&&digest(now)===digest(publishedWritingSource),'TASK_STALE','正文修订依据已变化，请刷新版本后重新提交。');
   }
   if(publishedImageSource)requireThat(discussionJobId===publishedImageSource.jobId&&await isPublishedImageSourceCurrent(c,p,jobId,publishedImageSource,snapshot,inputs),'TASK_STALE','配图绑定的当前汇报或原作业指令已变化。');
   const checkedArchive=archivedWritingSource?await verifyArchivedCopyGrant(c,p,jobId,archivedWritingSource,snapshot,inputs):null
   if(archivedWritingSource)requireThat(!discussionJobId&&!publishedImageSource&&!publishedWritingSource&&!annotationIds.length&&checkedArchive,
    'TASK_STALE','归档正文校订的原任务或资料边界已变化。')
   requireThat(checkedArchive||snapshot.inputHash===taskInputHash(inputs,snapshot,jobId,discussionJobId,annotationIds,publishedWritingSource),'PENDING_INPUTS','原始资料或对话有未归并变化，请先更新总档');
   const query=validateQuery(body.query),selected=selectRecords(snapshot,query),taskId=randomUUID();
   const payload={schemaVersion:'pre-design.dossier-task.web.v1',taskId,projectId:p.id,dossierRevision:snapshot.revision,snapshotHash:snapshot.snapshotHash,inputHash:snapshot.inputHash,query,...selected,pendingSources:pending(inputs,snapshot).map(({text,...s})=>s),coverage:snapshot.coverage,limitations:snapshot.limitations,...(discussionJobId?{discussionJobId}:{}),...(publishedImageSource?{publishedImageSource}:{}),...(publishedWritingSource?{publishedWritingSource}:{}),...(checkedArchive?{archivedWritingSource}:{}),...(annotationIds.length?{annotationIds}:{}),taskInstructionSourceId:jobId?`job:${jobId}`:null,createdAt:new Date().toISOString()};
   await c.query('INSERT INTO pd_dossier_tasks(id,project_id,request_id,fingerprint,job_id,query,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',[taskId,p.id,body.requestId,digest(body),jobId,query,payload]);return payload;
  });},
  async task(p,taskId){return transaction(p,async c=>{
   const [task]=await rows(c,'SELECT * FROM pd_dossier_tasks WHERE project_id=$1 AND id=$2',[p.id,taskId]);requireThat(task,'TASK','任务资料包不存在',404);
   if(task.payload.sourceTaskId)await recoveryPair(c,p.id,task.job_id,task.payload.recoveryOfJobId);
   const snapshot=await head(c,p.id),inputs=await readInputs(c,p);
   const binding=task.payload.publishedImageSource
   if(binding&&(task.payload.snapshotHash!==snapshot?.snapshotHash||task.payload.discussionJobId!==binding.jobId||
     !await isPublishedImageSourceCurrent(c,p,task.job_id,binding,snapshot,inputs,true)))
    return {payload:task.payload,status:'stale',reason:'配图绑定的当前汇报或原作业指令已变化'}
   if(task.payload.archivedWritingSource){
    const valid=task.payload.snapshotHash===snapshot?.snapshotHash&&
      await verifyArchivedCopyGrant(c,p,task.job_id,task.payload.archivedWritingSource,snapshot,inputs)
    return {payload:task.payload,status:valid?'current':'stale',
      ...(valid?{}:{reason:'归档正文校订的原任务或资料边界已变化。'}),currentRevision:snapshot?.revision??0}
   }
   if(task.payload.reviewedStageInput){
    const [j]=await rows(c,"SELECT payload FROM jobs WHERE project_id=$1 AND id=$2 AND kind='workflow' AND status='running'",[p.id,task.job_id]);
    const ctx=j?.payload&&await reviewedStageContext(c,p,j.payload,snapshot,inputs);
    if(!ctx||task.payload.snapshotHash!==snapshot.snapshotHash||
       digest(ctx.binding)!==digest(task.payload.reviewedStageInput)||digest(ctx.binding)!==digest(j.payload.reviewedStageInput))
      return {payload:task.payload,status:'stale',reason:'阶段稿的已审研究、原资料或引用的旧预览已变化。'};
    return {payload:task.payload,...storedTaskState(task,snapshot,ctx.projectedInputs)};
   }
   if(task.payload.researchEditorialScope){
    const proof=await proveResearchEditorialScope(c,p,task.payload.researchEditorialScope.researchJobId,snapshot,inputs)
    if(!proof||digest(proof.binding)!==digest(task.payload.researchEditorialScope))
     return {payload:task.payload,status:'stale',reason:'原资料或待审排版已变化，研究接续停止。'}
    return {payload:task.payload,...storedTaskState(task,snapshot,proof.projectedInputs)}
   }
   return {payload:task.payload,...storedTaskState(task,snapshot,inputs)};
  });},
  async assertTaskCurrent(p,taskId){const task=await store.task(p,taskId);requireThat(task.status==='current','TASK_STALE',task.reason);return task;},
  async source(p,sourceId,sourceHash){
   if(sourceHash){const [old]=await rows(db,'SELECT payload FROM pd_dossier_sources WHERE project_id=$1 AND source_id=$2 AND source_hash=$3',[p.id,sourceId,sourceHash]);if(old)return old.payload;}
   const inputs=await readInputs(db,p),src=inputs.sources.find(s=>s.sourceId===sourceId&&(!sourceHash||s.sha256===sourceHash));requireThat(src,'SOURCE','指定版本来源不存在',404);return src;
  },
  async assertWorkflowInputsCurrent(p,payload,c=db,findRetry){
   const context=await taskDossier(c,p,{kind:'workflow',payload})
   if(!context?.stale)return
   const retry=await findRetry?.()
   if(retry){
    const {snapshot,inputs,discussionJobId}=context
    let source
    try{source=await currentFrozenWorkflow(c,p,retry.id,snapshot,inputs)}catch(e){if(e.code!=='DOSSIER_TASK_STALE')throw e}
    const frozen=source?.payload
    if(source&&frozen?.taskId===source.id&&frozen.projectId===p.id&&frozen.inputHash===snapshot.inputHash){
     const origin=frozen.sourceJobId??retry.id,sourceId='job:'+origin,proof=digest(payload.text)
     const live=inputs.sources.find(s=>s.sourceId===sourceId)
     if(frozen.taskInstructionSourceId===sourceId&&live?.kind==='conversation'&&live.intent==='requirement'&&live.jobId===origin&&
       live.text===payload.text&&live.sha256===proof&&taskInputHash(inputs,snapshot,origin,discussionJobId)===snapshot.inputHash){
      let recorded=frozen.pendingSources?.find(s=>s.sourceId===sourceId)
      if(!recorded){
       const [older]=await rows(c,'SELECT payload FROM pd_dossier_sources WHERE project_id=$1 AND source_id=$2 AND source_hash=$3',[p.id,sourceId,proof])
       if(older?.payload?.text===payload.text)recorded=older.payload
      }
      if(recorded?.sourceId===sourceId&&(recorded.jobId==null||recorded.jobId===origin)&&recorded.kind==='conversation'&&recorded.intent==='requirement'&&recorded.sha256===proof)return retry
     }
    }
   }
   throw problem('PENDING_INPUTS',workflowPendingMessage)
  },
  async assertLayoutSourceCurrent(p,sourceJobId,c=db,{copyEnvelope=false,copyEnvelopeHeadId=null,allowResearchEditorialScope=false}={}){
   const snapshot=await head(c,p.id)
   if(copyEnvelope){
    const [frozen]=await rows(c,'SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,sourceJobId])
    const inputs=await readInputs(c,p)
    requireThat(frozen?.payload?.archivedWritingSource&&await verifyArchivedCopyGrant(c,p,sourceJobId,frozen.payload.archivedWritingSource,snapshot,inputs,true,copyEnvelopeHeadId),
      'TASK_STALE','原校订的冻结资料、任务或稿件已变化。')
    return
   }
   return currentFrozenWorkflow(c,p,sourceJobId,snapshot,null,allowResearchEditorialScope)
  },
  async verifyReviewedStagePreview(p,draftId,c=db,{lock=false}={}){
   if(lock)await lockDossier(c,p.id);
   const [row]=await rows(c,`SELECT d.id,d.version,d.input_hash AS "inputHash",d.outline_version AS "outlineVersion",d.document,
     d.project_id AS "projectId",j.id AS "jobId",j.status AS "jobStatus",j.payload,j.result,t.payload AS frozen,origin.version AS "baseVersion"
    FROM workflow_drafts d JOIN jobs j ON j.id=d.job_id AND j.project_id=d.project_id AND j.kind='workflow'
    JOIN pd_dossier_tasks t ON t.job_id=j.id AND t.project_id=d.project_id
    JOIN workflow_drafts origin ON origin.id::text=j.payload->>'baseDraftId' AND origin.project_id=d.project_id
    WHERE d.project_id=$1 AND d.id=$2 AND NOT EXISTS
      (SELECT 1 FROM workflow_drafts newer WHERE newer.project_id=d.project_id AND newer.version>d.version)`,[p.id,draftId]);
   const body=row?.payload;
   requireThat(isFirstReviewedStageWriter(body),'TASK_STALE','未能核实当前阶段稿的原任务与资料。');
   const tasks=await rows(c,`SELECT t.task_id AS "taskId",t.state FROM pd_section_agent_tasks t JOIN pd_section_agent_runs r ON r.job_id=t.job_id
    WHERE r.job_id=$2 AND r.project_id=$1 ORDER BY t.position`,[p.id,body.approvedSourceJobId]);
   requireThat(checkedStagePreview({projectId:p.id,draftId,row,tasks}),'TASK_STALE','阶段稿包含未审或与原研究不一致的内容，旧预览保留。');
   const snapshot=await head(c,p.id),inputs=snapshot&&await readInputs(c,p);
   const ctx=inputs&&await reviewedStageContext(c,p,body,snapshot,inputs,draftId);
   requireThat(ctx&&digest(ctx.binding)===digest(body.reviewedStageInput),'TASK_STALE','阶段稿绑定的原始资料或刚发布的原预览已变化。');
   return digest({draftId,writerId:row.jobId,document:row.document,binding:ctx.binding,tasks});
  },
  async verifyReviewedStageInput(p,body,c=db){
   const snapshot=await head(c,p.id),inputs=snapshot&&await readInputs(c,p);
   const ctx=inputs&&await reviewedStageContext(c,p,body,snapshot,inputs);
   requireThat(ctx,'TASK_STALE','只可从同一冻结资料的最新已审研究形成阶段稿。');
   return ctx.binding;
  },
  async freezeForJob(p,job){
   if(!['chat','outline','workflow'].includes(job.kind))return null;
   if(job.payload?.scopeReviewedStage===true)return transaction(p,async c=>{
    const [saved]=await rows(c,"SELECT payload FROM jobs WHERE project_id=$1 AND id=$2 AND kind='workflow' AND status='running'",[p.id,job.id]);
    const snapshot=await head(c,p.id),inputs=snapshot&&await readInputs(c,p);
    const ctx=saved&&inputs&&await reviewedStageContext(c,p,saved.payload,snapshot,inputs)
    requireThat(ctx&&digest(ctx.binding)===digest(job.payload.reviewedStageInput)&&digest(ctx.binding)===digest(saved.payload.reviewedStageInput),
      'TASK_STALE','阶段稿绑定的资料、研究或预览已变化。');
    const fingerprint=digest({jobId:job.id,reviewedStageInput:ctx.binding,outlineInputHash:job.payload.outlineInputHash,
      writingBrief:job.payload.writingBrief??''});
    const [old]=await rows(c,'SELECT fingerprint,payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,job.id])
    if(old){requireThat(old.fingerprint===fingerprint,'TASK_STALE','阶段稿输入已经变化。');return old.payload;}
    const query=validateQuery({all:true}),selected=selectRecords(snapshot,query),taskId=randomUUID()
    const payload={schemaVersion:'pre-design.dossier-task.web.v1',taskId,projectId:p.id,dossierRevision:snapshot.revision,
      snapshotHash:snapshot.snapshotHash,inputHash:snapshot.inputHash,query,...selected,pendingSources:[],coverage:snapshot.coverage,
      limitations:snapshot.limitations,reviewedStageInput:ctx.binding,taskInstructionSourceId:'job:'+job.id,createdAt:new Date().toISOString()};
    await c.query('INSERT INTO pd_dossier_tasks(id,project_id,request_id,fingerprint,job_id,query,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [taskId,p.id,'job-'+job.id,fingerprint,job.id,query,payload]);return payload;
   })
   if(job.payload?.sectionRecovery)return transaction(p,async c=>{
    const sourceId=job.payload.sectionRecovery.jobId
    const {source}=await recoveryPair(c,p.id,job.id,sourceId)
    requireThat(repeatsSectionInstruction(job,source),'TASK_STALE','运行中的恢复请求与已保存指令不符。')
    const allowResearchEditorialScope=job.payload.researchEditorialScope===true&&
       job.payload.projectSourceOnly===true&&job.payload.sectionResearchOnly===true&&!job.payload.generatePresentation&&
       (job.payload.continueUntouchedDependencies===true&&!!job.payload.sectionRecovery.closureFrontier||
        job.payload.sectionRecovery.outputLimitReview?.sourceOnly===true&&
        (job.payload.sectionRecovery.outputLimitReview?.variant==='empty-completed'||typeof job.payload.sectionRecovery.outputLimitReview?.originJobId==='string')||
        job.payload.sectionRecovery.authorizedReviewRevision?.emptyReviewAnswer===true&&
        job.payload.sectionRecovery.authorizedReviewRevision?.answerSentences===true&&job.payload.consistencyRevision===true||
        job.payload.repairDatedConclusion===true&&job.payload.sectionRecovery.authorizedReviewRevision?.mode==='archived-identity-revision-v1'&&
        job.payload.sectionRecovery.authorizedReviewRevision?.sourceResearchCount===3&&job.payload.sectionRecovery.authorizedReviewRevision?.sourceReviewCount===2)
    const frozen=await store.assertLayoutSourceCurrent(p,sourceId,c,{allowResearchEditorialScope})
    const [prior]=await rows(c,'SELECT * FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,sourceId])
    if(!prior)return null // Both the original job and current project have no dossier.
    requireThat(prior.payload.projectId===p.id&&prior.id===prior.payload.taskId,'TASK_STALE','原作业的冻结资料包身份不一致。')
    const sourceTaskId=prior.payload.sourceTaskId??prior.id,sourceJobId=prior.payload.sourceJobId??sourceId
    const fingerprint=digest({jobId:job.id,recoveryOfJobId:sourceId,sourceTaskId,sourceJobId,snapshotHash:prior.payload.snapshotHash,inputFingerprint:source.payload.inputFingerprint,...(frozen?.editorialScope?{researchEditorialScope:frozen.editorialScope}:{})})
    const [link]=await rows(c,'SELECT fingerprint,payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,job.id])
    if(link){requireThat(link.fingerprint===fingerprint,'TASK_STALE','该恢复作业已关联不同的原任务。');return link.payload}
    const taskId=randomUUID(),payload={...prior.payload,taskId,sourceTaskId,sourceJobId,recoveryOfJobId:sourceId,...(frozen?.editorialScope?{researchEditorialScope:frozen.editorialScope}:{})}
    await c.query('INSERT INTO pd_dossier_tasks(id,project_id,request_id,fingerprint,job_id,query,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',
     [taskId,p.id,'job-'+job.id,fingerprint,job.id,prior.query,payload])
    return payload
   })
   // This job's instruction is task-local, not an adopted fact; other new sources still block stale writes.
   const context=await taskDossier(db,p,job);if(!context)return null;
   const {snapshot:current,discussionJobId,stale}=context;
   if(stale)return {available:false,state:'pending_inputs',dossierRevision:current.revision,message:'总档存在未归并的新输入。仅可引用已归档内容的历史版本；本轮对话须先核实，不能宣称总档为最新。'}
   return store.captureTask(p,{requestId:`job-${job.id}`,expectedDossierRevision:current.revision,query:job.kind==='workflow'&&job.payload.blockId?{chapters:[job.payload.blockId.split('-')[1]]}:{all:true}},job.id,discussionJobId,context.annotationIds,context.publishedImageSource,context.publishedWritingSource,context.archivedWritingSource);
  },
  async assertJobCurrent(p,context){if(context?.taskId)await store.assertTaskCurrent(p,context.taskId);},
  markdown,
 };
 return store;
}
