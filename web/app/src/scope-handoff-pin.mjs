import {isDeepStrictEqual as same} from 'node:util'

const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
export const spatialQualification=payload=>Array.isArray(payload?.qualification?.targets)&&
 payload.qualification.targets.length>0&&payload.qualification.targets.every(x=>x.separateSpatialRoles===true&&!x.requiredPeriod)
export const historicalQualification=payload=>Array.isArray(payload?.qualification?.targets)&&
 payload.qualification.targets.length>0&&payload.qualification.targets.every(t=>typeof t.requiredPeriod==='string'&&/^(?:18|19|20|21)\d{2}年$/u.test(t.requiredPeriod)&&!t.separateSpatialRoles)
export const thresholdQualification=p=>!!p?.qualification?.thresholdRebase&&Array.isArray(p.qualification.targets)&&
 p.qualification.targets.length>0&&p.qualification.targets.every(t=>t.thresholdOnly===true&&!t.requiredPeriod&&!t.separateSpatialRoles)
export const pinThresholdHandoff=(job,source)=>thresholdQualification(job?.payload)?pinHandoff(job,source):null
export const qualificationPreflightEligible=p=>spatialQualification(p)||historicalQualification(p)
export const historicalQualificationRetry=p=>historicalQualification(p)&&[p.qualificationPreflightRetryOf,p.qualificationHistoryCarryOf].filter(id=>typeof id==='string'&&id.length>0).length===1
export const pinSpatialQualificationHandoff=(job,source)=>spatialQualification(job?.payload)?pinHandoff(job,source):null
export const pinHistoricalRetryHandoff=(job,source)=>historicalQualificationRetry(job?.payload)?pinHandoff(job,source):null
function pinHandoff(job,source){
 const p=job?.payload, old=source?.payload
 if(!old||!sha(old.sectionContractHash)||!sha(old.researchPlan?.skillHash)||
    !sha(p.researchPlan?.skillHash)||source.projectId!==job.project_id||source.ownerId!==job.owner_id||
    source.jobId!==p.approvedSourceJobId||old.inputFingerprint!==p.inputFingerprint||
    old.outlineInputHash!==p.outlineInputHash||old.outlineVersion!==p.outlineVersion||
    old.projectSourceOnly!==true||old.sectionResearchOnly!==true||source.jobStatus!=='completed'||source.status!=='completed'||
    !same(p.researchPlan,{...old.researchPlan,skillHash:p.researchPlan.skillHash}))return null
 return {job:{...job,payload:{...p,researchPlan:old.researchPlan}},contract:old.sectionContractHash}
}

export function noRecordedQualificationCalls(row){
 const x=row?.execution_metadata
 return x?.usage===null&&x.parent?.status==='not_recorded'&&
  [x.executions,x.parent.requests,x.images,x.search].every(list=>Array.isArray(list)&&list.length===0)
}
export function isZeroCallSourceHandoffFailure(row){
 return row?.status==='failed'&&row.error==='同一项目的资料、已确认章节或独立审核回执不匹配，未启动新的研究。'&&noRecordedQualificationCalls(row)
}
export function isSpatialArchiveSurfaceFailure(row){
 const error=row?.error
 return row?.status==='failed'&&typeof error==='string'&&error.startsWith('图文交付检查退回 ')&&
  (error.match(/资料解释/g)??[]).length===3&&
  !/制作者口吻|汇报说明|汇报用语|调研安排|空泛工作|工作指令/u.test(error)&&noRecordedQualificationCalls(row)
}
