/** PostgreSQL adapter. All new tables are additive. Sources remain in existing materials/jobs. */
import {randomUUID} from 'node:crypto';
import {relative,isAbsolute} from 'node:path';
import {materialUploadIssue} from '../material-policy.mjs';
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
 if(job?.kind!=='workflow'||sourceJob?.kind!=='workflow'||!s||!r||job.id===sourceJob.id||r.jobId!==sourceJob.id
   ||(!resumedStop&&!['failed','partial'].includes(sourceJob.status))||p.sectionAgents!==true||s.sectionAgents!==true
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
  // An authorized recovery replays its original instruction. An already adopted input keeps its identity in older snapshots.
  if(payload?.sectionRecovery)return job.archived||!repeatsSectionInstruction(job,byId.get(payload.sectionRecovery.jobId))
  if(job.kind!=='workflow'||payload?.deepReport!==true||payload.blockId||!payload.outlineInputHash||typeof payload.text!=='string')return true
  const signature=JSON.stringify([payload.outlineInputHash,payload.text])
  if(job.archived){archivedReports.add(signature);return true}
  return !['interrupted','failed'].includes(job.status)||!archivedReports.has(signature)
 })
}
export async function readInputs(c,p){
 const [project]=await rows(c,'SELECT name,metadata FROM projects WHERE id=$1',[p.id]);
 requireThat(project,'PROJECT','项目不存在',404);
 const materials=await rows(c,'SELECT id,filename,path,sha256,bytes,image,relative_path FROM materials WHERE project_id=$1 ORDER BY id',[p.id]);
 const interactions=await rows(c,'SELECT * FROM pd_dossier_interactions WHERE project_id=$1 ORDER BY created_at,id',[p.id]);
 const history=await rows(c,`SELECT j.id,j.kind,(j.payload - 'scopedResearch' #- '{sectionRecovery,previousScopes}') AS payload,j.created_at,j.status,
  EXISTS(SELECT 1 FROM pd_dossier_sources s WHERE s.project_id=j.project_id AND s.source_id='job:'||CAST(j.id AS text)) AS archived
  FROM jobs j WHERE project_id=$1 AND kind IN ('chat','outline','workflow') ORDER BY created_at,id`,[p.id]);
 const notes=await rows(c,"SELECT id,text,anchor,status,created_at,reference FROM annotations WHERE project_id=$1 AND status <> 'deleted' ORDER BY created_at,id",[p.id]);
 const metadataText=JSON.stringify({name:project.name,...project.metadata},null,2);
 const sources=[source(`metadata:${p.id}`,'metadata','创建项目时的用户填写',metadataText,{intent:'statement'})];
 for(const m of materials){
  const path=relative(p.workspace,m.path).replaceAll('\\','/');
  requireThat(path&&!isAbsolute(path)&&!path.startsWith('../')&&path.startsWith('原始资料/'),'PATH','材料路径不在当前项目内');
  sources.push({sourceId:`material:${m.id}`,kind:'material',name:m.relative_path??m.filename,path,materialId:m.id,sha256:m.sha256,bytes:m.bytes,image:m.image??null});
 }
 for(const x of interactions)sources.push(source(`interaction:${x.id}`,'interaction','用户补充信息',x.text,{intent:x.intent,actorId:x.actor_id,createdAt:utc(x.created_at),...(x.target_record_id?{correctionTarget:x.target_record_id}:{})}));
 for(const x of dossierHistory(history))if(!x.payload?.planningMode&&typeof x.payload?.text==='string'&&x.payload.text.trim())sources.push(source(`job:${x.id}`,'conversation',x.kind==='workflow'?'稿件修改要求':x.kind==='outline'?'章节问答':'项目对话',x.payload.text,{intent:x.kind==='workflow'?'requirement':'statement',jobId:x.id,createdAt:utc(x.created_at)}));
 for(const x of notes)sources.push(source(`annotation:${x.id}`,'annotation','用户批注',x.text,{intent:'requirement',anchor:x.anchor,createdAt:utc(x.created_at)}));
 requireThat(sources.length<=5000,'SOURCE_LIMIT','来源超过单项目本批上限5000条，请先分拆项目');
 const retryText=await textForPolicyReview(c,p.id,sources);
 const inputs={projectId:p.id,metadata:project.metadata??{},sources,retryText};inputs.inputHash=inputFingerprint(inputs);return inputs;
}
function taskInputHash(inputs,snapshot,jobId,discussionJobId,annotationIds=[]){
 if((!jobId&&!discussionJobId&&!annotationIds.length)||inputs.inputHash===snapshot?.inputHash)return inputs.inputHash;
 // Discussion-to-outline is derived work. Only unarchived task instructions may
 // be excluded; every file, user supplement and already-adopted source still counts.
 const archived=new Set((snapshot?.sources??[]).map(s=>s.sourceId));
 const ownSources=[...[jobId,discussionJobId].filter(Boolean).map(id=>'job:'+id),...annotationIds.map(id=>'annotation:'+id)];
 const ignore=new Set(ownSources.filter(id=>!archived.has(id)));
 const withoutOwn={...inputs,sources:inputs.sources.filter(s=>!ignore.has(s.sourceId))};
 const previousHash=inputFingerprint(withoutOwn);
 return previousHash===snapshot?.inputHash?previousHash:inputs.inputHash;
}
function storedTaskState(task,snapshot,inputs){
 const origin=task.payload
 if(origin.sourceTaskId&&snapshot?.snapshotHash!==origin.snapshotHash)return {status:'stale',reason:'恢复作业原先冻结的总档已换版',currentRevision:snapshot?.revision??0}
 return assessTask(task,snapshot,taskInputHash(inputs,snapshot,origin.sourceJobId??task.job_id,origin.discussionJobId,origin.annotationIds))
}
async function recoveryPair(c,projectId,jobId,sourceId){
 const jobs=await rows(c,'SELECT id,kind,payload,status FROM jobs WHERE project_id=$1 AND (id=$2 OR id=$3)',[projectId,jobId,sourceId])
 const current=jobs.find(j=>j.id===jobId),source=jobs.find(j=>j.id===sourceId)
 requireThat(repeatsSectionInstruction(current,source),'TASK_STALE','恢复指令、原作业或已确认的研究范围发生变化。')
 return {current,source}
}
async function head(c,pid){const [row]=await rows(c,'SELECT payload FROM pd_dossier_versions WHERE project_id=$1 ORDER BY revision DESC LIMIT 1',[pid]);return row?.payload??null;}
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
 return {snapshot,inputs,discussionJobId,annotationIds,stale:taskInputHash(inputs,snapshot,job.id,discussionJobId,annotationIds)!==snapshot.inputHash}
}
async function currentFrozenWorkflow(c,p,sourceJobId,snapshot,inputs){
 const [source]=await rows(c,'SELECT id,payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,sourceJobId])
 if(!snapshot&&!source)return
 const archived=source?.payload
 if(archived?.sourceTaskId)await recoveryPair(c,p.id,sourceJobId,archived.recoveryOfJobId)
 requireThat(snapshot&&archived&&snapshot.snapshotHash===archived.snapshotHash,'TASK_STALE','项目总档已变化，请按当前资料重新生成汇报。')
 const currentInputs=inputs??await readInputs(c,p)
 requireThat(taskInputHash(currentInputs,snapshot,archived.sourceJobId??sourceJobId,archived.discussionJobId,archived.annotationIds)===archived.inputHash,
  'TASK_STALE','出现新的资料或用户决定，请按当前资料重新生成汇报。')
 return source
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
  async captureTask(p,body,jobId=null,discussionJobId=null,annotationIds=[]){return request(p,body.requestId,body,async c=>{
   const snapshot=await head(c,p.id),inputs=await readInputs(c,p);requireThat(snapshot,'NOT_READY','请先整理项目总档');
   requireThat(snapshot.revision===body.expectedDossierRevision,'STALE','总档版本已变化');requireThat(snapshot.inputHash===taskInputHash(inputs,snapshot,jobId,discussionJobId,annotationIds),'PENDING_INPUTS','原始资料或对话有未归并变化，请先更新总档');
   const query=validateQuery(body.query),selected=selectRecords(snapshot,query),taskId=randomUUID();
   const payload={schemaVersion:'pre-design.dossier-task.web.v1',taskId,projectId:p.id,dossierRevision:snapshot.revision,snapshotHash:snapshot.snapshotHash,inputHash:snapshot.inputHash,query,...selected,pendingSources:pending(inputs,snapshot).map(({text,...s})=>s),coverage:snapshot.coverage,limitations:snapshot.limitations,...(discussionJobId?{discussionJobId}:{}),...(annotationIds.length?{annotationIds}:{}),taskInstructionSourceId:jobId?`job:${jobId}`:null,createdAt:new Date().toISOString()};
   await c.query('INSERT INTO pd_dossier_tasks(id,project_id,request_id,fingerprint,job_id,query,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',[taskId,p.id,body.requestId,digest(body),jobId,query,payload]);return payload;
  });},
  async task(p,taskId){return transaction(p,async c=>{
   const [task]=await rows(c,'SELECT * FROM pd_dossier_tasks WHERE project_id=$1 AND id=$2',[p.id,taskId]);requireThat(task,'TASK','任务资料包不存在',404);
   if(task.payload.sourceTaskId)await recoveryPair(c,p.id,task.job_id,task.payload.recoveryOfJobId);
   const snapshot=await head(c,p.id),inputs=await readInputs(c,p);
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
  async assertLayoutSourceCurrent(p,sourceJobId,c=db){
   await currentFrozenWorkflow(c,p,sourceJobId,await head(c,p.id))
  },
  async freezeForJob(p,job){
   if(!['chat','outline','workflow'].includes(job.kind))return null;
   if(job.payload?.sectionRecovery)return transaction(p,async c=>{
    const sourceId=job.payload.sectionRecovery.jobId
    const {source}=await recoveryPair(c,p.id,job.id,sourceId)
    requireThat(repeatsSectionInstruction(job,source),'TASK_STALE','运行中的恢复请求与已保存指令不符。')
    await store.assertLayoutSourceCurrent(p,sourceId,c)
    const [prior]=await rows(c,'SELECT * FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,sourceId])
    if(!prior)return null // Both the original job and current project have no dossier.
    requireThat(prior.payload.projectId===p.id&&prior.id===prior.payload.taskId,'TASK_STALE','原作业的冻结资料包身份不一致。')
    const sourceTaskId=prior.payload.sourceTaskId??prior.id,sourceJobId=prior.payload.sourceJobId??sourceId
    const fingerprint=digest({jobId:job.id,recoveryOfJobId:sourceId,sourceTaskId,sourceJobId,snapshotHash:prior.payload.snapshotHash,inputFingerprint:source.payload.inputFingerprint})
    const [link]=await rows(c,'SELECT fingerprint,payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,job.id])
    if(link){requireThat(link.fingerprint===fingerprint,'TASK_STALE','该恢复作业已关联不同的原任务。');return link.payload}
    const taskId=randomUUID(),payload={...prior.payload,taskId,sourceTaskId,sourceJobId,recoveryOfJobId:sourceId}
    await c.query('INSERT INTO pd_dossier_tasks(id,project_id,request_id,fingerprint,job_id,query,payload) VALUES($1,$2,$3,$4,$5,$6,$7)',
     [taskId,p.id,'job-'+job.id,fingerprint,job.id,prior.query,payload])
    return payload
   })
   // This job's instruction is task-local, not an adopted fact; other new sources still block stale writes.
   const context=await taskDossier(db,p,job);if(!context)return null;
   const {snapshot:current,discussionJobId,stale}=context;
   if(stale)return {available:false,state:'pending_inputs',dossierRevision:current.revision,message:'总档存在未归并的新输入。仅可引用已归档内容的历史版本；本轮对话须先核实，不能宣称总档为最新。'}
   return store.captureTask(p,{requestId:`job-${job.id}`,expectedDossierRevision:current.revision,query:job.kind==='workflow'&&job.payload.blockId?{chapters:[job.payload.blockId.split('-')[1]]}:{all:true}},job.id,discussionJobId,context.annotationIds);
  },
  async assertJobCurrent(p,context){if(context?.taskId)await store.assertTaskCurrent(p,context.taskId);},
  markdown,
 };
 return store;
}
