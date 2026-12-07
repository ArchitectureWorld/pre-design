import {sourceOnlyPreviewOk,projectPhotoCandidates} from './media-gate.mjs'

// Resolve project ID/access before obtaining this closure; use the same connection
// as the project transaction at enqueue/final publish when one is available.
export function sourcePhotoPinnedInputs({p,db,workflows,layoutLibrary,dossierStore}){
 return async (target,conn=db)=>{
  if(target.projectId!==p.id||p.archived_at)return null
  const {current:draft,visuals}=await workflows.current(p,true,conn),visual=visuals?.current
  if(!sourceOnlyPreviewOk(draft,target.draftId)||visual?.id!==target.visualId||visual.stale||
     visual.layoutPending||draft.research.researchContinuationVersion!==1)return null
  const selected=visual.pages?.find(page=>page.id===target.pageId)
  if(!selected)return null
  const task=selected.blockId, source=draft.sourceOnlyResearchJobId
  const findings=draft.research.findings?.filter(f=>f.taskId===task)??[]
  if(findings.length!==1||!findings[0].conclusions?.some(c=>c.evidenceIndexes?.length))return null
  const {rows:approved}=await conn.query(`SELECT task.task_id FROM pd_section_agent_tasks AS task
      JOIN pd_section_agent_runs AS run ON run.job_id=task.job_id
      JOIN jobs AS j ON j.id=run.job_id AND j.project_id=run.project_id
    WHERE task.job_id=$1 AND run.project_id=$2 AND run.owner_id=$3 AND run.outline_version=$4
      AND task.task_id=$5 AND task.state='approved'
      AND run.status IN ('partial','completed') AND j.status=run.status
      AND j.kind='workflow' AND j.payload->>'researchContinuationVersion'='1'
      AND j.payload->>'sectionResearchOnly'='true' AND j.payload->>'projectSourceOnly'='true'
      AND coalesce(j.payload->>'policyResearch','false')='false'
      AND coalesce(j.payload->>'publicResearch','false')='false'
      AND coalesce(j.payload->>'automaticPublicResearch','false')='false'
      AND coalesce(j.payload->>'scopedResearch','false')='false'
      AND (j.payload->'publicEvidence' IS NULL OR j.payload->'publicEvidence'='[]'::jsonb)`,[source,p.id,p.owner_id,draft.outlineVersion,task])
  if(approved.length!==1)return null
  await dossierStore.assertLayoutSourceCurrent(p,source,conn)
  await dossierStore.assertLayoutSourceCurrent(p,draft.jobId,conn)
  const {rows}=await conn.query('SELECT id,bytes,sha256,image FROM materials WHERE project_id=$1 AND id=$2',[p.id,target.materialId])
  if(rows.length!==1)return null
  const [m]=rows, rawBytes=m.bytes
  const bytes=typeof rawBytes==='number'?rawBytes:typeof rawBytes==='string'&&/^[0-9]+$/u.test(rawBytes)?Number(rawBytes):NaN
  const [candidate]=projectPhotoCandidates([{...m,bytes}])
  if(!candidate)return null
  const binding=await layoutLibrary.bindings(p,conn)
  return {projectId:p.id,draft,visual,binding,asset:{...candidate,bytes,projectId:p.id},approvedTaskIds:new Set([task])}
 }
}
