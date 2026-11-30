import {randomUUID} from 'node:crypto'
import {publicBusinessData} from './research-contract.mjs'
import {sectionAgentRoleId} from './section-agent-roles.mjs'
import {taskProgress} from './task-progress.mjs'

// Attempts are immutable assignments. The same project-owned identity can take new work
// as soon as the preceding assignment has entered a terminal state.
export const agentActivitySchema = `
 CREATE TABLE IF NOT EXISTS pd_agent_waiting (
   id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects(id), role text NOT NULL,
   job_id uuid REFERENCES jobs(id), task_id text NOT NULL,target jsonb NOT NULL, since timestamptz NOT NULL DEFAULT clock_timestamp()
 );
 CREATE INDEX IF NOT EXISTS pd_agent_waiting_project ON pd_agent_waiting(project_id,since);
 CREATE TABLE IF NOT EXISTS pd_agent_instances (
   id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects(id), role text NOT NULL,
   ordinal integer NOT NULL CHECK(ordinal>0), UNIQUE(project_id,role,ordinal), UNIQUE(project_id,id)
 );
 CREATE TABLE IF NOT EXISTS pd_agent_activity (
   attempt_id uuid PRIMARY KEY, project_id uuid NOT NULL, instance_id uuid NOT NULL,
   job_id uuid REFERENCES jobs(id), task_id text NOT NULL, target jsonb NOT NULL, stage text NOT NULL,
   status text NOT NULL CHECK(status IN ('running','waiting','completed','failed','cancelled','interrupted')),
   started_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
   FOREIGN KEY(project_id,instance_id) REFERENCES pd_agent_instances(project_id,id)
 );
 CREATE UNIQUE INDEX IF NOT EXISTS pd_agent_one_assignment ON pd_agent_activity(instance_id)
   WHERE status IN ('running','waiting');
 CREATE INDEX IF NOT EXISTS pd_agent_preferred_instance ON pd_agent_activity(instance_id,task_id,updated_at DESC);
 CREATE INDEX IF NOT EXISTS pd_agent_active_project ON pd_agent_activity(project_id) WHERE status IN ('running','waiting');
 CREATE INDEX IF NOT EXISTS pd_agent_recent_project ON pd_agent_activity(project_id,updated_at DESC,attempt_id DESC)
   WHERE status NOT IN ('running','waiting');
`
const liveStages=new Set(['preparing','agent_running','generating','editing_report','reading_material','reading_context',
 'searching_policy','reading_policy','tool_running','tool_result','response_received','model_retry','research_running',
 'reviewing_section','report_running','generating_visual_media','checking_presentation','finalizing',
 'layout_preview','replaying_section','waiting_for_image','checking_image','waiting_for_section_agent'])
const waiting=new Set(['waiting_for_image','waiting_for_section_agent','model_retry'])
const details=Object.freeze({
 replaying_section:'正在核对已保存的执行记录',waiting_for_image:'正在等待图像服务返回',checking_image:'正在核验图像文件',
 layout_preview:'正在预览本页版式',image_checked:'已核验图像文件',layout_preview_saved:'已生成版式预览',
 waiting_for_dependency:'正在等待前置节通过审核',waiting_for_dispatch:'节任务已就绪，等待分派',
 candidate_saved:'本节研究候选已保存，等待独立审核',review_passed:'独立审核已通过',review_revision:'独立审核已提出返修要求',
 review_blocked:'独立审核已结束，本节暂缓交接',outcome_unknown:'执行结果待核实，已暂停自动调用',
})
const titles={point:'研究点位',project:'项目工作',section:'节研究任务',page:'成果页面',image:'页面配图'}
function identifier(value){
 return typeof value==='string'&&/^[\p{L}\p{N}_.:@-]{1,256}$/u.test(value)&&!/^sk-[a-zA-Z0-9_-]{8,}$/u.test(value)?value:null
}
function safeTarget(projectId,value){
 const kind=value?.kind
 const composite=kind==='image'&&identifier(value.pageId)&&identifier(value.mediaId)&&value.id===value.pageId+'#media-'+value.mediaId
 const id=composite?value.id:identifier(value?.id)
 if(!Object.hasOwn(titles,kind)||!id||kind==='project'&&id!==projectId)return {kind:'project',id:projectId,title:titles.project}
 const title=typeof value.title==='string'?publicBusinessData(value.title).replace(/https?:\/\/[^\s]+/gu,'[链接]').replace(/[\p{Cc}\p{Cf}]+/gu,' ').trim().slice(0,150):''
 const target={kind,id,title:title||titles[kind]}
 if(kind==='section'&&identifier(value.draftId))target.draftId=value.draftId
 if(kind==='section'&&Number.isSafeInteger(value.version)&&value.version>=0)target.version=value.version
 if((kind==='point'||kind==='page'||kind==='image')&&identifier(value.version))target.version=value.version
 if((kind==='page'||kind==='image')&&identifier(value.pageId))target.pageId=value.pageId
 if(kind==='image'&&identifier(value.mediaId))target.mediaId=value.mediaId
 return target
}

export async function recordAgentWait(c,{id,projectId,role,jobId,taskId,target}){
 const saved=await c.query(`INSERT INTO pd_agent_waiting(id,project_id,role,job_id,task_id,target)
   SELECT $1,$2,$3,$4,$5,$6 WHERE $4::uuid IS NULL OR EXISTS(SELECT 1 FROM jobs WHERE id=$4 AND project_id=$2)`,
  [id,projectId,role,jobId??null,identifier(taskId)??id,safeTarget(projectId,target)])
 if(!saved.rowCount)throw new Error('Agent 排队作业归属与当前项目不符。')
}

// Call only inside the dispatch transaction, under lockProjectAgents for this project.
export async function assignAgentInstance(c,{projectId,role,attemptId,jobId,taskId,target,stage}){
 const object=safeTarget(projectId,target)
 const task=identifier(taskId)??randomUUID()
 let {rows:[instance]}=await c.query(`SELECT i.id,i.ordinal FROM pd_agent_instances i
   LEFT JOIN LATERAL (SELECT a.updated_at FROM pd_agent_activity a WHERE a.instance_id=i.id AND a.task_id=$3
     ORDER BY a.updated_at DESC LIMIT 1) prior ON TRUE
   WHERE i.project_id=$1 AND i.role=$2 AND NOT EXISTS
     (SELECT 1 FROM pd_agent_activity a WHERE a.instance_id=i.id AND a.status IN ('running','waiting'))
   ORDER BY prior.updated_at DESC NULLS LAST,i.ordinal LIMIT 1`,[projectId,role,task])
 if(!instance){
  const result=await c.query(`INSERT INTO pd_agent_instances(id,project_id,role,ordinal)
    SELECT $1,$2,$3,COALESCE(MAX(ordinal),0)+1 FROM pd_agent_instances WHERE project_id=$2 AND role=$3
    RETURNING id,ordinal`,[randomUUID(),projectId,role])
  instance=result.rows[0]
 }
 const current=liveStages.has(stage)?stage:'preparing'
 const assigned=await c.query(`INSERT INTO pd_agent_activity(attempt_id,project_id,instance_id,job_id,task_id,target,stage,status)
   SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE $4::uuid IS NULL OR EXISTS(SELECT 1 FROM jobs WHERE id=$4 AND project_id=$2)`,
  [attemptId,projectId,instance.id,jobId??null,task,object,current,waiting.has(current)?'waiting':'running'])
 if(!assigned.rowCount)throw new Error('Agent 作业归属与当前项目不符。')
 return {instanceId:instance.id,ordinal:instance.ordinal}
}

export async function updateAgentStage(db,attemptId,projectId,jobId,event){
 const stage=typeof event==='string'?event:event?.stage
 if(!liveStages.has(stage))return
 const target=projectId&&event?.target?safeTarget(projectId,event.target):null
 await db.query(`UPDATE pd_agent_activity SET stage=$2,status=$3,target=COALESCE($4::jsonb,target),updated_at=clock_timestamp()
   WHERE attempt_id=$1 AND job_id IS NOT DISTINCT FROM $5::uuid AND status IN ('running','waiting')`,
  [attemptId,stage,waiting.has(stage)?'waiting':'running',target,jobId??null])
}

// Provider callbacks may fire without awaiting. Serialize accepted events and drain
// before recording the outcome. Optional display updates cannot invalidate a paid result.
export function createInstanceReporter(write){
 let closed=false,draining,pending,lastKey,target
 async function drain(){
  await Promise.resolve()
  while(pending){
   const update=pending
   pending=null
   if(update.key===lastKey)continue
   try{await write(update.event);lastKey=update.key}catch{lastKey=undefined}
  }
  draining=null
 }
 return {
  report(value){
   const stage=typeof value==='string'?value:value?.stage
   if(closed||!liveStages.has(stage))return draining
   if(value?.target){
    const {kind,id,version,title,pageId,mediaId,draftId}=value.target
    target={kind,id,version,title,pageId,mediaId,draftId}
   }
   const event=target?{stage,target}:{stage},key=JSON.stringify(event)
   pending={key,event}
   if(!draining)draining=drain()
   return draining
  },
  async close(){closed=true;await draining},
 }
}

export function finishAgentActivity(c,attemptId,status,stage=status){
 return c.query(`UPDATE pd_agent_activity SET status=$2,stage=$3,updated_at=clock_timestamp()
   WHERE attempt_id=$1 AND status IN ('running','waiting')`,[attemptId,status,stage])
}

// The caller holds the exclusive application lease, after section recovery, before dispatch.
export async function recoverAgentActivity(db){
 await db.query(`WITH released AS (DELETE FROM pd_project_agent_slots RETURNING id), queued AS (DELETE FROM pd_agent_waiting RETURNING id)
  UPDATE pd_agent_activity SET status='interrupted',stage='interrupted',updated_at=clock_timestamp()
  WHERE status IN ('running','waiting')`)
}

export async function readAgentActivity(db,projectId){
 // Both the active pool and the two history sources are read from one PostgreSQL snapshot.
 // Historical attempt records predate assigned identities. Preserve their recorded role,
 // target and result while explicitly leaving their executor unidentified.
 const {rows}=await db.query(`WITH assigned AS (
   SELECT a.attempt_id,a.instance_id,a.job_id,a.task_id,a.target,a.stage,a.status,a.started_at,a.updated_at,
     i.role,i.ordinal,NULL::jsonb AS method FROM (
     SELECT * FROM pd_agent_activity WHERE project_id=$1 AND status IN ('running','waiting')
     UNION ALL
     (SELECT * FROM pd_agent_activity WHERE project_id=$1 AND status NOT IN ('running','waiting')
       ORDER BY updated_at DESC,attempt_id DESC LIMIT 50)
    ) a JOIN pd_agent_instances i ON i.id=a.instance_id
  ), legacy AS (
   SELECT a.id AS attempt_id,NULL::uuid AS instance_id,a.job_id,a.task_id,
     jsonb_build_object('kind','section','id',a.task_id,'version',r.outline_version,'title',t.spec->>'title','draftId',t.spec#>>'{publishedSection,draftId}') AS target,
     CASE WHEN a.state='saved' AND a.role='research' THEN 'candidate_saved'
       WHEN a.state='saved' AND a.result->>'decision'='pass' THEN 'review_passed'
       WHEN a.state='saved' AND a.result->>'decision'='revise' THEN 'review_revision'
       WHEN a.state='saved' AND a.result->>'decision'='blocked' THEN 'review_blocked'
       WHEN a.state='saved' THEN 'completed' WHEN a.state='uncertain' THEN 'outcome_unknown'
       WHEN a.state='interrupted' AND r.status='cancelled' THEN 'cancelled' ELSE a.state END AS stage,
     CASE WHEN a.state='saved' THEN 'completed' WHEN a.state='uncertain' THEN 'interrupted'
       WHEN a.state='interrupted' AND r.status='cancelled' THEN 'cancelled' ELSE a.state END AS status,
     a.started_at,a.finished_at AS updated_at,a.role,NULL::integer AS ordinal,
     jsonb_build_object('chapterId',t.spec->>'chapterId','sectionBinding',t.spec->'sectionBinding') AS method
   FROM pd_section_agent_runs r JOIN pd_section_agent_attempts a ON a.job_id=r.job_id
   JOIN pd_section_agent_tasks t ON t.job_id=a.job_id AND t.task_id=a.task_id
   WHERE r.project_id=$1 AND a.instance_id IS NULL AND a.state<>'running' AND a.finished_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pd_agent_activity assigned WHERE assigned.attempt_id=a.id)
   ORDER BY a.finished_at DESC,a.id DESC LIMIT 50
  ), waiting AS (
   SELECT NULL::uuid AS attempt_id,NULL::uuid AS instance_id,w.job_id,w.task_id,w.target,
     'waiting_for_section_agent' AS stage,'waiting' AS status,NULL::timestamptz AS started_at,w.since AS updated_at,
     w.role,NULL::integer AS ordinal,NULL::jsonb AS method FROM pd_agent_waiting w WHERE w.project_id=$1
   UNION ALL
   SELECT NULL,NULL,t.job_id,t.task_id,jsonb_build_object('kind','section','id',t.task_id,'version',r.outline_version,'title',t.spec->>'title','draftId',t.spec#>>'{publishedSection,draftId}'),
     CASE WHEN EXISTS (SELECT 1 FROM pd_section_agent_tasks d WHERE d.job_id=t.job_id AND d.task_id=ANY(t.dependencies)
       AND d.state<>'approved') THEN 'waiting_for_dependency' ELSE 'waiting_for_dispatch' END,
     'waiting',NULL,GREATEST(r.created_at,card.finished_at,review.finished_at),
     CASE WHEN t.state='awaiting_review' THEN 'review' ELSE 'research' END,NULL,
     jsonb_build_object('chapterId',t.spec->>'chapterId','sectionBinding',t.spec->'sectionBinding')
   FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id AND j.status='running'
   JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
   LEFT JOIN pd_section_agent_attempts card ON card.id=t.candidate_id
   LEFT JOIN pd_section_agent_attempts review ON review.id=t.review_id
   WHERE r.project_id=$1 AND r.status='running' AND t.state IN ('pending','awaiting_review')
   ORDER BY updated_at DESC,task_id LIMIT 50
  ), history AS (
   SELECT * FROM assigned WHERE status NOT IN ('running','waiting') UNION ALL SELECT * FROM legacy
   ORDER BY updated_at DESC,attempt_id DESC LIMIT 50
  ) SELECT * FROM assigned WHERE status IN ('running','waiting') UNION ALL SELECT * FROM history
    UNION ALL SELECT * FROM waiting ORDER BY updated_at DESC,attempt_id DESC`,[projectId])
 const snapshot={projectId,active:[],recent:[],waitingTasks:[]}
 for(const row of rows){
  const entry={instanceId:row.instance_id,role:row.method?sectionAgentRoleId(row.method,row.role):row.role,ordinal:row.ordinal,jobId:row.job_id,taskId:identifier(row.task_id),
   attemptId:row.attempt_id,target:safeTarget(projectId,row.target),stage:row.stage,status:row.status,
   startedAt:row.started_at?.toISOString()??null,updatedAt:row.updated_at.toISOString(),
   detail:Object.hasOwn(details,row.stage)?details[row.stage]:taskProgress(row.stage)?.label}
  snapshot[!row.attempt_id?'waitingTasks':row.status==='running'||row.status==='waiting'?'active':'recent'].push(entry)
 }
 return snapshot
}
