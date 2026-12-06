const sectionWorkflow=Object.freeze({sectionAgents:true,researchMatrix:true,deepReport:true})

export function presentationRequest(outline){
  if(outline?.status!=='confirmed'||!Number.isInteger(outline.version)||outline.version<1)throw new Error('请先确认本轮章节流程。')
  return {outlineVersion:outline.version,...sectionWorkflow}
}
