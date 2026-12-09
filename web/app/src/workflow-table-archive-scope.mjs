// Scope specific to restoring the exact writer archive. Never inferred from a
// caller's "source-only" flag, and never a substitute for case requirements.
export function tableRestoreInheritsSourceMode(previous,writer,request,webReads) {
 const doc=previous?.document, wanted=doc?.sourceOnlyResearchJobId, x=writer?.payload
 return !!(request?.archivedCarry?.mode==='table-rows-envelope'&&request.blockId&&!request.itemId&&
  previous?.id&&request.baseDraftId===previous.id&&previous.id===doc?.id&&wanted&&doc.research?.jobId===wanted&&
  doc.research.reviewStatus==='approved'&&Array.isArray(webReads)&&!webReads.length&&
  previous.job_id===writer?.id&&writer.kind==='workflow'&&writer.status==='completed'&&
  writer.result?.workflowDraftId===doc.id&&x?.projectSourceOnly===true&&x.approvedSourceJobId===wanted&&
  !x.publicResearch&&!x.policyResearch&&!x.automaticPublicResearch&&!x.publicEvidence?.length)
}
// At most one additional zero-model attempt for the specific pre-fix save
// rejection, only with the identical archived response and no saved draft.
export const archiveCaseClassificationFailure='每个案例专页须填 caseStudy.name 和 caseStudy.aspect。按来源深度拆分空间、使用、运营、成效及本地适用性。缺原文或独立真实照片的候选留在内部备注。'
export function canRecoverTableAfterScopeFix(known,responseHash){
 if(!Array.isArray(known)||!/^[0-9a-f]{64}$/u.test(responseHash??''))return false
 if(!known.length)return true
 if(known.length!==1)return false
 const [prior]=known
 return prior?.status==='failed'&&prior.error===archiveCaseClassificationFailure&&prior.responseHash===responseHash&&prior.hasDraft===false
}
