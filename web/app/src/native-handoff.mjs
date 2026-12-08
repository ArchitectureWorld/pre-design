import {spatialQualification,pinSpatialQualificationHandoff,historicalQualificationRetry,pinHistoricalRetryHandoff,thresholdQualification,pinThresholdHandoff} from './scope-handoff-pin.mjs'
const fail=()=>Object.assign(new Error('同一项目的资料、已确认章节或独立审核回执不匹配，未启动新的研究。'),{code:'SOURCE_ONLY_HANDOFF',statusCode:409})
const explicitProjectSource=p=>p?.projectSourceOnly===true&&!p.publicResearch&&!p.policyResearch&&!p.automaticPublicResearch&&!p.publicEvidence?.length&&!p.scopedResearch

export function sourceResearchDeliverable(status,jobStatus,version,stageAllowed){
 return (status==='completed'&&jobStatus==='completed') ||
  (stageAllowed===true&&version===1&&status==='partial'&&jobStatus==='partial')
}

// The repository adapter reads the normal candidate/review FK pairing, never client-supplied receipts.
export async function readProjectSourceHandoff({job,outline,getRun,getApproved,getStatus,tasks,hash,handoff}){
 if(!explicitProjectSource(job.payload)||!job.payload.approvedSourceJobId||!job.project_id||!job.owner_id)throw fail()
 const id=job.payload.approvedSourceJobId,path=await getRun(job.project_id,id)
 let frozenContract
 if(spatialQualification(job.payload)||historicalQualificationRetry(job.payload)||thresholdQualification(job.payload)){
  const pinned=thresholdQualification(job.payload)?pinThresholdHandoff(job,path)
   :historicalQualificationRetry(job.payload)?pinHistoricalRetryHandoff(job,path):pinSpatialQualificationHandoff(job,path)
  if(!pinned)throw fail()
  job=pinned.job
  frozenContract=pinned.contract
 }
 if(path?.jobId!==id||path.projectId!==job.project_id||path.ownerId!==job.owner_id||!sourceResearchDeliverable(path.status,path.jobStatus,path.payload?.researchContinuationVersion,job.payload.allowStageDraft)||
    path.outlineVersion!==outline.version||path.policyRevision!==job.policy_snapshot?.revision||!path.payload?.sectionResearchOnly||!explicitProjectSource(path.payload)||
    path.inputHash!==hash({...job,payload:{...job.payload,text:path.payload.text}},frozenContract))throw fail()
 const required=tasks(job.payload.researchPlan,outline)
 const approved=await getApproved(id)
 if(job.payload.researchContinuationVersion!==path.payload.researchContinuationVersion||
    path.payload.researchContinuationVersion!==undefined&&path.payload.researchContinuationVersion!==1)throw fail()
 let sections=[]
 if(path.status==='partial'){
  const run=await getStatus?.(job.project_id,id),expected=new Set(required.map(task=>task.id)),accepted=new Set(approved.map(row=>row.taskId))
  if(run?.jobId!==id||run?.status!=='partial'||run?.inputHash!==path.inputHash||run?.outlineVersion!==path.outlineVersion||
    !Array.isArray(run.sections)||run.sections.length!==expected.size||new Set(run.sections.map(row=>row.taskId)).size!==expected.size||
    !accepted.size||accepted.size>=expected.size||run.sections.some(row=>!expected.has(row.taskId)||row.status!==(accepted.has(row.taskId)?'approved':'blocked')))throw fail()
  sections=run.sections
 }
 const result=path.payload.researchContinuationVersion===1
  ?handoff(id,outline.draft.evidence,[],required,approved,{researchContinuationVersion:1,sections})
  :handoff(id,outline.draft.evidence,[],required,approved)
 if(result.runJobId!==id||result.findings?.length!==(path.status==='partial'?approved.length:required.length)||result.webReads?.length||
    result.completion&&result.completion!==path.status||
    [...outline.draft.evidence,...result.evidence].some(e=>e.url||['official_policy','official_public'].includes(e.kind)))throw fail()
 return result
}
