import {FORMAL_DECISION_PAIR} from './layout-library/formal-decision-pair.mjs'

export function reflowFormalDecision(source,draft,binding,opts,{digest,resolve}){
 if(source?.reviewPreview!==true||source.stale===true||source.id!==opts.sourceVisualId||source.draftId!==draft.id||
    binding.revision!==source.layoutBindingRevision||binding.revision!==opts.bindingRevision||
    binding.draftId!==null&&binding.draftId!==draft.id||!Array.isArray(source.pages))return null
 const hits=source.pages.filter(p=>p.id===opts.pageId)
 if(hits.length!==1)return null
 const target=hits[0],item=target.item,layout=target.nativeLayout
 if(!item||digest(item)!==opts.expectedItemDigest||target.contentMappingSource||
    layout?.platformStructuredDefault!==true||layout.platformReportLayout===FORMAL_DECISION_PAIR||
    layout.resourceRefs?.length||!layout.theme||
    layout.manual?.layoutId||Object.keys(layout.manual?.theme??{}).length||
    item.presentation?.layout!=='focus'||item.presentation.archetypeId||
    target.chartPresentation||target.illustrationPlan||target.figureTonePlan?.length)return null
 const synthetic={...target,item:{...item,presentation:{...item.presentation,archetypeId:FORMAL_DECISION_PAIR}}}
 const nextLayout=resolve({page:synthetic,globalOverrides:{theme:layout.theme}})
 if(nextLayout.platformReportLayout!==FORMAL_DECISION_PAIR||
    digest(nextLayout.canvas)!==digest(layout.canvas)||digest(nextLayout.theme)!==digest(layout.theme))return null
 // Do not persist the temporary marker in the manuscript.
 return source.pages.map(p=>p===target?{...target,nativeLayout:nextLayout}:p)
}

export function isFormalDecisionLayoutOnly(previous,next,pageId,digest){
 if(!Array.isArray(previous)||previous.length!==next.length)return false
 let changed=0
 for(let i=0;i<previous.length;i++){
  const a=previous[i], b=next[i]
  if(a.id!==b.id)return false
  if(a.id!==pageId){if(a!==b&&digest(a)!==digest(b))return false;continue}
  const {nativeLayout:before,...source}=a
  const {nativeLayout:after,...target}=b
  if(after?.platformReportLayout!==FORMAL_DECISION_PAIR||
     before?.platformReportLayout===FORMAL_DECISION_PAIR||digest(source)!==digest(target))return false
  changed++
 }
 return changed===1
}
