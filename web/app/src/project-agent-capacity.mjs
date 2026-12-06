import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {DEFAULT_SECTION_AGENT_INSTANCES} from './model-policy.mjs'
import {SECTION_AGENT_LIMIT_IDS,sectionAgentRoleId} from './section-agent-roles.mjs'

import {assignAgentInstance,createInstanceReporter,recordAgentWait,updateAgentStage} from './agent-activity.mjs'

export const projectAgentSlotSchema = `
  CREATE TABLE IF NOT EXISTS pd_project_agent_slots (
    id uuid PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES projects(id),
    role text NOT NULL
  );
  CREATE INDEX IF NOT EXISTS pd_project_agent_slots_scope ON pd_project_agent_slots(project_id,role);
`

export function lockProjectAgents(connection,projectId){
 return connection.query("SELECT pg_advisory_xact_lock(hashtext(current_database() || ':' || current_schema() || ':section-agent-dispatch'), hashtext($1))",[projectId])
}

export function agentHasCapacity(limits,occupied,role){
 const limit=limits.sectionAgentInstanceLimits?.[role]??limits.maxConcurrentSectionAgents??DEFAULT_SECTION_AGENT_INSTANCES
 return (occupied.get(role)??0)<limit
}

// The caller holds the same per-project lock for both stage slots and section attempt claims.
export async function countProjectAgents(connection,projectId){
 const {rows}=await connection.query(`
  SELECT a.role,t.spec FROM pd_section_agent_attempts a
    JOIN pd_section_agent_runs r ON r.job_id=a.job_id
    JOIN pd_section_agent_tasks t ON t.job_id=a.job_id AND t.task_id=a.task_id
    WHERE r.project_id=$1 AND a.state='running'
  UNION ALL
  SELECT role,NULL::jsonb AS spec FROM pd_project_agent_slots WHERE project_id=$1
 `,[projectId])
 const occupied=new Map()
 for(const {role,spec} of rows){
  const id=spec?sectionAgentRoleId(spec,role):role
  occupied.set(id,(occupied.get(id)??0)+1)
 }
 return occupied
}

function stoppedStatus(signal,error){
 if(signal?.reason?.code==='SERVICE_RESTART')return 'interrupted'
 if(signal?.aborted||error?.name==='AbortError')return 'cancelled'
 const diagnostic=String(error?.code??'')+' '+String(error?.message??'')
 return error?.execution?.outcome==='uncertain'||/TIMEOUT|ECONNRESET|EPIPE|AGENT_TURN_NOT_COMPLETED|SUBMISSION_UNKNOWN/i.test(diagnostic)?'interrupted':'failed'
}

export function createProjectAgentCapacity(db,getLimits){
 const released=new Map(),abandoned=new Set()
 let retry
 async function cleanReleased(){
  if(!released.size&&!abandoned.size)return
  const batch=[...released].map(([id,status])=>({id,status}))
  const waitingIds=[...abandoned]
  // Slot release and its terminal display state are one statement, including retried releases.
  await db.query(`WITH outcomes AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS batch(id uuid,status text)),
    forgotten AS (DELETE FROM pd_agent_waiting WHERE id=ANY($2::uuid[])),
    removed AS (DELETE FROM pd_project_agent_slots s USING outcomes o WHERE s.id=o.id RETURNING s.id)
    UPDATE pd_agent_activity a SET status=o.status,stage=CASE
      WHEN o.status='completed' AND a.stage='checking_image' THEN 'image_checked'
      WHEN o.status='completed' AND a.stage='layout_preview' THEN 'layout_preview_saved'
      ELSE o.status END,updated_at=clock_timestamp()
    FROM outcomes o JOIN removed r USING(id) WHERE a.attempt_id=o.id AND a.status IN ('running','waiting')`,[JSON.stringify(batch),waitingIds])
  for(const {id} of batch)released.delete(id)
  for(const id of waitingIds)abandoned.delete(id)
 }
 async function cleanup(){
  try{await cleanReleased()}catch{
   if(!retry){
    retry=setTimeout(()=>{retry=null;void cleanup()},1000)
    retry.unref()
   }
  }
 }
 async function release(id,status){
  released.set(id,status)
  await cleanup()
 }
 async function claim(projectId,role,{signal,jobId,taskId,target,stage},queue){
  const connection=await db.connect()
  let id
  try{
   await connection.query('BEGIN')
   await lockProjectAgents(connection,projectId)
   signal?.throwIfAborted()
   const limits=await getLimits(connection),occupied=await countProjectAgents(connection,projectId)
   if(agentHasCapacity(limits,occupied,role)){
    id=randomUUID()
    if(queue.waiting)await connection.query('DELETE FROM pd_agent_waiting WHERE id=$1',[queue.id])
    await assignAgentInstance(connection,{projectId,role,attemptId:id,jobId,taskId,target,stage})
    await connection.query('INSERT INTO pd_project_agent_slots(id,project_id,role) VALUES($1,$2,$3)',[id,projectId,role])
   }else if(!queue.waiting){
    await recordAgentWait(connection,{id:queue.id,projectId,jobId,role,taskId,target})
   }
   await connection.query('COMMIT')
   queue.waiting=!id
   return id
  }catch(error){
   if(id)released.set(id,'interrupted')
   abandoned.add(queue.id)
   await connection.query('ROLLBACK').catch(()=>{})
   throw error
  }finally{connection.release()}
 }

 return {
  async run(projectId,role,action,options={}){
   const {signal,onWait,jobId}=options
   if(!SECTION_AGENT_LIMIT_IDS.includes(role))throw new Error('Invalid project Agent role')
   if(!projectId){signal?.throwIfAborted();return action()}
   const queue={id:randomUUID(),waiting:false}
   const assignment={...options,taskId:options.taskId??randomUUID()}
   let slot
   try{
    while(!slot){
     signal?.throwIfAborted()
     await cleanReleased()
     slot=await claim(projectId,role,assignment,queue)
     if(slot)break
     onWait?.()
     try{await delay(500,undefined,{signal})}
     catch(error){signal?.throwIfAborted();throw error}
    }
   }catch(error){
    if(queue.waiting)abandoned.add(queue.id)
    await cleanup()
    throw error
   }
   const reporter=createInstanceReporter(event=>updateAgentStage(db,slot,projectId,jobId,event))
   let status='completed'
   try{
    signal?.throwIfAborted()
    const result=await action(reporter.report)
    if(signal?.aborted)status=stoppedStatus(signal)
    return result
   }catch(error){
    status=stoppedStatus(signal,error)
    throw error
   }finally{
    await reporter.close()
    await release(slot,status)
   }
  },
 }
}
