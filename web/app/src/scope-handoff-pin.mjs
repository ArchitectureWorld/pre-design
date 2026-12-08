import {isDeepStrictEqual as same} from 'node:util'

const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
export const spatialQualification=payload=>Array.isArray(payload?.qualification?.targets)&&
 payload.qualification.targets.length>0&&payload.qualification.targets.every(x=>x.separateSpatialRoles===true&&!x.requiredPeriod)
export function pinSpatialQualificationHandoff(job,source){
 const p=job?.payload, old=source?.payload
 if(!spatialQualification(p)||!old||!sha(old.sectionContractHash)||!sha(old.researchPlan?.skillHash)||
    !sha(p.researchPlan?.skillHash)||source.projectId!==job.project_id||source.ownerId!==job.owner_id||
    source.jobId!==p.approvedSourceJobId||old.inputFingerprint!==p.inputFingerprint||
    old.outlineInputHash!==p.outlineInputHash||old.outlineVersion!==p.outlineVersion||
    old.projectSourceOnly!==true||old.sectionResearchOnly!==true||source.jobStatus!=='completed'||source.status!=='completed'||
    !same(p.researchPlan,{...old.researchPlan,skillHash:p.researchPlan.skillHash}))return null
 return {job:{...job,payload:{...p,researchPlan:old.researchPlan}},contract:old.sectionContractHash}
}

export function isZeroCallSourceHandoffFailure(row){
 const x=row?.execution_metadata
 return row?.status==='failed'&&row.error==='同一项目的资料、已确认章节或独立审核回执不匹配，未启动新的研究。'&&
  x?.usage===null&&x.parent?.status==='not_recorded'&&
  [x.executions,x.parent.requests,x.images,x.search].every(list=>Array.isArray(list)&&list.length===0)
}
