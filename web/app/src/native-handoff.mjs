const fail=()=>Object.assign(new Error('同一项目的资料、已确认章节或独立审核回执不匹配，未启动新的研究。'),{code:'SOURCE_ONLY_HANDOFF',statusCode:409})
const explicitProjectSource=p=>p?.projectSourceOnly===true&&!p.publicResearch&&!p.policyResearch&&!p.automaticPublicResearch&&!p.publicEvidence?.length&&!p.scopedResearch

// The repository adapter reads the normal candidate/review FK pairing, never client-supplied receipts.
export async function readProjectSourceHandoff({job,outline,getRun,getApproved,tasks,hash,handoff}){
 if(!explicitProjectSource(job.payload)||!job.payload.approvedSourceJobId||!job.project_id||!job.owner_id)throw fail()
 const id=job.payload.approvedSourceJobId,path=await getRun(job.project_id,id)
 if(path?.jobId!==id||path.projectId!==job.project_id||path.ownerId!==job.owner_id||path.status!=='completed'||path.jobStatus!=='completed'||
    path.outlineVersion!==outline.version||path.policyRevision!==job.policy_snapshot?.revision||!path.payload?.sectionResearchOnly||!explicitProjectSource(path.payload)||
    path.inputHash!==hash({...job,payload:{...job.payload,text:path.payload.text}}))throw fail()
 const required=tasks(job.payload.researchPlan,outline)
 const approved=await getApproved(id)
 if(job.payload.researchContinuationVersion!==path.payload.researchContinuationVersion||
    path.payload.researchContinuationVersion!==undefined&&path.payload.researchContinuationVersion!==1)throw fail()
 const result=path.payload.researchContinuationVersion===1
  ?handoff(id,outline.draft.evidence,[],required,approved,{researchContinuationVersion:1,sections:[]})
  :handoff(id,outline.draft.evidence,[],required,approved)
 if(result.runJobId!==id||result.findings?.length!==required.length||result.webReads?.length||
    result.completion&&result.completion!=='completed'||
    [...outline.draft.evidence,...result.evidence].some(e=>e.url||['official_policy','official_public'].includes(e.kind)))throw fail()
 return result
}
