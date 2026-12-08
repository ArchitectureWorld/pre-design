import {eventTableSequence} from './layout-library/event-table-visual.mjs'
import {decisionRoadmap} from './layout-library/decision-roadmap.mjs'
export const CHRONOLOGY_PREVIEW=1
export const DECISION_ROADMAP_PREVIEW=2
export function chronologyPreview(source,draft,binding,opts,digest){
 if(source?.reviewPreview!==true||source.stale===true||source.id!==opts?.sourceVisualId||source.draftId!==draft?.id||
    binding?.revision!==source.layoutBindingRevision||binding.revision!==opts.bindingRevision||
    binding.draftId!==null&&binding.draftId!==draft.id||!Array.isArray(source.pages))return null
 const matches=source.pages.filter(p=>p.id===opts.pageId)
 if(matches.length!==1)return null
 const [target]=matches,item=target.item,l=target.nativeLayout
 const roadmap=opts.kind==='decision-roadmap'
 if(roadmap&&(item?.pageIntent?.relationship!=='sequence'||!decisionRoadmap(item.table)))return null
 if(!l||l.platformStructuredDefault!==true||target.chronologySequenceVersion!==undefined||
    target.tablePart||target.contentMappingSource||target.illustrationPlan||
    l.resourceRefs?.length||l.manual?.layoutId||
    !item||digest(item)!==opts.expectedItemDigest||!roadmap&&!eventTableSequence(item.table)||
    item.figure||item.figures?.length||item.illustration||item.illustrations?.length||
    item.chart||item.timeline||item.diagram||target.chartPresentation)return null
 return source.pages.map(p=>p===target?{...p,chronologySequenceVersion:roadmap?DECISION_ROADMAP_PREVIEW:CHRONOLOGY_PREVIEW}:p)
}
export function chronologyOnly(before,after,pageId,digest){
 if(!Array.isArray(before)||before.length!==after?.length)return false
 let changed=0
 for(let i=0;i<before.length;i++){
  const a=before[i],b=after[i]
  if(a?.id!==b?.id)return false
  if(a.id!==pageId){if(a!==b&&digest(a)!==digest(b))return false;continue}
  const {chronologySequenceVersion,...rest}=b
  if(a.chronologySequenceVersion!==undefined||![CHRONOLOGY_PREVIEW,DECISION_ROADMAP_PREVIEW].includes(chronologySequenceVersion)||
     chronologySequenceVersion===DECISION_ROADMAP_PREVIEW&&(a.item?.pageIntent?.relationship!=='sequence'||!decisionRoadmap(a.item.table))||digest(rest)!==digest(a))return false
  changed++
 }
 return changed===1
}
