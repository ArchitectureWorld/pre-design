const marker='\n任务数据：'
const invalid=()=>Object.assign(new Error('缺少可核验的冻结研究任务。'),{code:'SECTION_RESEARCH_REPLAY_SOURCE'})

// Compact the output instructions only. The signed input packet, evidence,
// source limitations, and independent review are intentionally unchanged.
export function compactSectionResearch(prompt){
 if(typeof prompt!=='string')throw invalid()
 const at=prompt.lastIndexOf(marker)
 if(at<0)throw invalid()
 let data
 try{data=JSON.parse(prompt.slice(at+marker.length))}catch{throw invalid()}
 if(typeof data?.task?.id!=='string'||!data.task.id||!Array.isArray(data.evidence))throw invalid()
 const rule='\n上次输出超出长度上限。本次先完成冻结合约要求的核查，最终仅交一个完整 JSON；避免重复结论与推理过程。answer 用短段给出对问题的判断，具体事实只在 conclusions 各写一次，逐条保留必要的来源、原编号、年代、适用范围和限定条件。不要改写引文或合并不同口径，不删减影响判断的必要结论、证据或缺口。不确定的情况列为待核；没有证据时禁止编造。引用已有证据时不要重复抄录资料全文，不需要补取时相关数组置空。'
 return prompt.slice(0,at)+rule+prompt.slice(at)
}
