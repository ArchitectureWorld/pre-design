// An exact, terminal copy failure is retained as a job and frozen audit,
// not interpreted as a fact or a new requirement in other project tasks.
const refusal='正文校订改变了原有表格、图件、版式、来源、数值或备注；本轮不保存。';
const id=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u,hash=/^[a-f0-9]{64}$/u;
export function omitRejectedCopyInstruction(job){
 const p=job?.payload;
 return job?.kind==='workflow'&&job.status==='failed'&&job.error===refusal&&job.archived===false&&
  job.saved_draft===false&&job.frozen===true&&p?.copyOnlyRevision===true&&id.test(p.baseDraftId??'')&&
  typeof p.blockId==='string'&&!!p.blockId.trim()&&typeof p.itemId==='string'&&!!p.itemId.trim()&&
  Number.isSafeInteger(p.outlineVersion)&&p.outlineVersion>0&&hash.test(p.reportSkillHash??'')&&hash.test(p.inputFingerprint??'')&&
  typeof p.text==='string'&&!!p.text.trim()&&
  !['sectionAgents','sectionResearchOnly','researchMatrix','publicResearch','automaticPublicResearch','policyResearch',
     'generatePresentation','allowAssumptions','noteTargets','imageEdits','annotationIds','sectionRecovery','archivedCarry','repairReportFields']
     .some(k=>Array.isArray(p[k])?p[k].length>0:!!p[k]);
}
