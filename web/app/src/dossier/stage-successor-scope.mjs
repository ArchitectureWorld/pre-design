export function recognizeStageSuccessor({publication:v,stage:s,old:p,receipt:r,checkedStage,htmlMatches}={}){
 const doc=v?.document, scope=doc?.researchScope
 return !!(checkedStage===true&&htmlMatches===true&&v&&s&&p&&r&&
  v.id!==p.id&&v.draft_id!==p.draft_id&&v.version===p.version+1&&v.draft_id===s.id&&s.baseDraftId===p.draft_id&&
  v.preview==='true'&&p.preview==='true'&&doc?.reviewPreview===true&&doc.id===v.id&&doc.version===v.version&&
  doc.draftId===v.draft_id&&doc.sourceVisualId===p.id&&typeof doc.renderedHtml==='string'&&doc.renderedHtml.length>100&&
  /^[0-9a-f]{64}$/u.test(doc.renderedHtmlHash??'')&&r.id===v.id&&r.version===v.version&&r.draftId===v.draft_id&&
  r.reviewPreview===true&&r.status==='partial'&&Number.isInteger(doc.pageCount)&&doc.pageCount>0&&r.pageCount===doc.pageCount&&
  scope?.completion==='partial'&&Number.isInteger(s.approvedTaskCount)&&s.approvedTaskCount>0&&
  Number.isInteger(s.deferredTaskCount)&&s.deferredTaskCount>0&&scope.approvedTaskCount===s.approvedTaskCount&&scope.deferredTaskCount===s.deferredTaskCount)
}
