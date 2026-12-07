// Delivery state belongs to the frozen research scope, not to whether the
// writer or renderer finished its own work. Safe for both browser and server.
export function workflowResearchScope(research){
 if(research?.researchContinuationVersion!==1)return null
 const approvedTaskCount=research.findings?.length??0,deferredTaskCount=research.deferredTasks?.length??0
 if(!approvedTaskCount||!['completed','partial'].includes(research.completion)||
  (research.completion==='partial')!==(deferredTaskCount>0))return null
 return {completion:research.completion,approvedTaskCount,deferredTaskCount}
}

export function workflowDeliveryResult(draft,{visualVersion,pageCount}={}){
 const scope=workflowResearchScope(draft.research),partial=scope?.completion==='partial'
 const response=partial
  ?`阶段成果 V${visualVersion??draft.version} 已生成，已审 ${scope.approvedTaskCount} 项、暂缓 ${scope.deferredTaskCount} 项${pageCount!=null?`，共 ${pageCount} 页`:''}。`
  :visualVersion!=null?`整套图文成果 V${visualVersion} 已生成，共 ${pageCount} 页。`
   :draft.presentationBlocked?'关键资料不足，请查看各节缺项。':`本轮初稿 V${draft.version} 已生成，共 ${draft.blocks.length} 节，待逐节审阅。`
 return {status:partial?'partial':'completed',response,...(scope?{researchCompletion:scope.completion,
  approvedTaskCount:scope.approvedTaskCount,deferredTaskCount:scope.deferredTaskCount}:{})}
}

export function researchScopeNote(scope){
 return scope?.completion==='partial'?`阶段成果 · ${scope.approvedTaskCount} 项专题成果，${scope.deferredTaskCount} 项待深化`:''
}
