import {compileResearchPlan} from './research-matrix.mjs'
import {workflowError,workflowFingerprint} from './workflow-contract.mjs'

// Each work item checks a particular published section against evidence. Work from
// a completed upstream baseline; this review never replaces the originating research run.
export function publishedSectionResearch(outline,draft,selection,requestId){
 if(!draft||draft.id!==selection.draftId||draft.outlineVersion!==outline.version||
    draft.inputHash!==outline.currentInputHash||draft.research?.reviewStatus!=='approved')throw workflowError('请选择当前已发布且经过研究审核的版本。')
 const plan=compileResearchPlan(outline),sourceById=new Map(plan.tasks.map(task=>[task.id,task]))
 const selected=new Set(selection.blockIds),sources=new Set(),tasks=[]
 if(!selected.size||selected.size!==selection.blockIds.length)throw workflowError('请选择不同的已发布节。',400)
 for(const block of draft.blocks.filter(b=>selected.has(b.id))){
  const source=sourceById.get(block.sourceTaskId??block.id)
  if(!source||source.chapterId!==block.chapterId||block.publication==='notes-only'||!block.sectionText||
    !draft.research.findings.some(f=>f.taskId===source.id))throw workflowError('所选节缺少已审核的上游研究。')
  for(const i of [...block.sectionEvidenceIndexes??[],...(block.items??[]).flatMap(item=>item.evidenceIndexes??[])])if(draft.evidence[i])sources.add(i)
  tasks.push({...source,id:block.id,title:block.title,publishedSection:{draftId:draft.id,sourceTaskId:source.id,
   statement:block.sectionText,pageTitles:(block.items??[]).map(i=>i.title),
   question:'复核本节核心陈述与已归档原文是否一致，说明证据支持的对象、时间及适用边界。已发布文字是核查对象，不能作为原文证据。'}})
 }
 if(tasks.length!==selected.size)throw workflowError('所选节不属于当前汇报。')
 const chapters=new Set(tasks.map(t=>t.chapterId))
 return {sectionPages:true,baseDraftId:draft.id,outlineInputHash:outline.currentInputHash,inputFingerprint:workflowFingerprint(outline),
  researchPlan:{...plan,tasks,reportOrder:plan.reportOrder.filter(id=>chapters.has(id)),executionOrder:plan.executionOrder.filter(id=>chapters.has(id)),
   publicationReview:{draftId:draft.id,round:requestId}},publicEvidence:[...sources].map(i=>draft.evidence[i]),
  skillIds:[...new Set(tasks.flatMap(t=>t.skillIds))]}
}
