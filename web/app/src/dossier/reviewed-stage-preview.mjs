import {isDeepStrictEqual as equal} from 'node:util'
import {exactStageBase} from './reviewed-stage-input.mjs'
function texts(value){
 return typeof value==='string'?value.trim().length>0:Array.isArray(value)?value.some(texts):false
}
// Consumed only after server-side reads, never with user-provided documents.
export function checkedStagePreview({projectId,draftId,row,tasks}={}){
 const b=row?.payload,g=b?.reviewedStageInput,s=g?.scope,f=row?.frozen,d=row?.document,r=row?.result,research=d?.research
 if(!projectId||!draftId||row?.projectId!==projectId||row.id!==draftId||!s||!g.researchJobId||
  row.jobStatus!=='partial'||r?.workflowDraftId!==draftId||r.researchCompletion!=='partial'||
  row.version!==row.baseVersion+1||f?.projectId!==projectId||f.snapshotHash!==s.snapshotHash||
  !equal(f.reviewedStageInput,g)||row.outlineVersion!==b.outlineVersion||row.inputHash!==b.outlineInputHash||
  d?.id!==draftId||d.jobId!==row.jobId||d.sourceDraftId!==b.baseDraftId||
  (g.base?(!exactStageBase(g.base)||g.base.draftId!==b.baseDraftId||g.base.draftId===s.draftId||g.base.visualId===s.visualId||g.base.researchJobId===g.researchJobId):s.draftId!==b.baseDraftId)||
  b.approvedSourceJobId!==g.researchJobId||d.sourceOnlyResearchJobId!==g.researchJobId||research?.jobId!==g.researchJobId||
  d.formatVersion!==2||research.completion!=='partial'||research.reviewStatus!=='approved'||
  !Array.isArray(d.blocks)||!d.blocks.length||!Array.isArray(tasks)||!tasks.length||!Array.isArray(research.deferredTasks))return false
 if(tasks.some(t=>typeof t.taskId!=='string'||!t.taskId||!['approved','blocked'].includes(t.state))||
    new Set(tasks.map(t=>t.taskId)).size!==tasks.length)return false
 const approved=tasks.filter(t=>t.state==='approved').map(t=>t.taskId),deferred=tasks.filter(t=>t.state==='blocked').map(t=>t.taskId)
 if(!approved.length||!deferred.length||approved.length!==r.approvedTaskCount||deferred.length!==r.deferredTaskCount||
    !equal(research.deferredTasks.map(t=>t.taskId??t.id).sort(),deferred.sort()))return false
 const covered=new Set(),ids=new Set()
 for(const block of d.blocks){
  const task=block?.sourceTaskId??block?.id
  if(typeof block?.id!=='string'||!block.id||ids.has(block.id)||!Array.isArray(block.items))return false
  ids.add(block.id)
  if(approved.includes(task)&&block.items.length)covered.add(task)
  else if(!deferred.includes(task)||block.items.length||texts(block.body)||texts(block.sectionText))return false
 }
 return covered.size===approved.length
}
