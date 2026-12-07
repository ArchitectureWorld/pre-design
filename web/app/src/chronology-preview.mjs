import {eventTableSequence} from './layout-library/event-table-visual.mjs'
export const CHRONOLOGY_PREVIEW=1
export function chronologyPreview(source,draft,binding,opts,digest){
 if(source?.reviewPreview!==true||source.stale===true||source.id!==opts?.sourceVisualId||source.draftId!==draft?.id||
    binding?.revision!==source.layoutBindingRevision||binding.revision!==opts.bindingRevision||
    binding.draftId!==null&&binding.draftId!==draft.id||!Array.isArray(source.pages))return null
 const matches=source.pages.filter(p=>p.id===opts.pageId)
 if(matches.length!==1)return null
 const [target]=matches,item=target.item,l=target.nativeLayout
 if(!l||l.platformStructuredDefault!==true||target.chronologySequenceVersion!==undefined||
    target.tablePart||target.contentMappingSource||target.illustrationPlan||
    l.resourceRefs?.length||l.manual?.layoutId||
    !item||digest(item)!==opts.expectedItemDigest||!eventTableSequence(item.table)||
    item.figure||item.figures?.length||item.illustration||item.illustrations?.length||
    item.chart||item.timeline||item.diagram||target.chartPresentation)return null
 return source.pages.map(p=>p===target?{...p,chronologySequenceVersion:CHRONOLOGY_PREVIEW}:p)
}
export function chronologyOnly(before,after,pageId,digest){
 if(!Array.isArray(before)||before.length!==after?.length)return false
 let changed=0
 for(let i=0;i<before.length;i++){
  const a=before[i],b=after[i]
  if(a?.id!==b?.id)return false
  if(a.id!==pageId){if(a!==b&&digest(a)!==digest(b))return false;continue}
  const {chronologySequenceVersion,...rest}=b
  if(a.chronologySequenceVersion!==undefined||chronologySequenceVersion!==CHRONOLOGY_PREVIEW||digest(rest)!==digest(a))return false
  changed++
 }
 return changed===1
}
