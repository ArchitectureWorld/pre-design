import {isDeepStrictEqual as eq} from 'node:util'

export const sourcePhotoBalance='scene-evidence-dual'

export function photoBalanceTarget(source,draft,binding,opts,digest){
 if(source?.reviewPreview!==true||source.stale===true||source.id!==opts.sourceVisualId||source.draftId!==draft.id||
    binding.revision!==source.layoutBindingRevision||binding.revision!==opts.bindingRevision||
    binding.draftId!==null&&binding.draftId!==draft.id||Object.keys(binding.globalOverrides??{}).length||
    Object.keys(binding.contentMappings??{}).length||!Array.isArray(source.pages)||!opts.pageId.endsWith('-photo'))return null
 const hits=source.pages.filter(p=>p.id===opts.pageId)
 if(hits.length!==1)return null
 const [target]=hits,{item,nativeLayout:layout}=target
 const asset=target.nativeAssets?.images?.length===1?target.nativeAssets.images[0]:null
 const f=item?.figure
 if(target.tablePart||target.protectedLayout||target.contentMappingSource||target.mediaStyle||target.illustrationPlan||
    !f||item.figures?.length||item.table||item.chart||item.diagram||item.timeline||item.illustration||item.illustrations?.length||
    f.source!=='project'||!f.caption||f.caption!==f.textAnchor||item.presentation?.figureReference!=='见图'||
    !Array.isArray(item.evidenceIndexes)||!item.evidenceIndexes.length||digest(item)!==opts.expectedItemDigest||
    layout?.platformReportLayout!=='scene-half'||layout.platformStructuredDefault!==true||
    layout.resourceRefs?.length||Object.keys(layout.manual??{}).some(key=>key!=='theme')||Object.keys(layout.manual?.theme??{}).length||
    asset?.source!=='project'||asset?.format!=='raster'||asset.materialId!==f.materialId||
    asset.sourceHash!==opts.sourceAssetHash||asset.provenance?.source!=='project'||
    asset.provenance.materialId!==asset.materialId||asset.provenance.sourceHash!==asset.sourceHash||
    source.pages.filter(p=>p.nativeAssets?.images?.some(a=>a.sourceHash===asset.sourceHash)).length!==1)return null
 return target
}

export function onlyPhotoLayoutChanged(before,after,pageId){
 if(!Array.isArray(before)||!Array.isArray(after)||before.length!==after.length)return false
 let count=0
 for(let i=0;i<before.length;i++){
  const a=before[i],b=after[i]
  if(a.id!==b.id)return false
  if(a.id!==pageId){if(!eq(a,b))return false;continue}
  const {nativeLayout:old,...prior}=a,{nativeLayout:next,...current}=b
  if(next?.platformReportLayout!==sourcePhotoBalance||old?.platformReportLayout!=='scene-half'||
    !eq(old.canvas,next.canvas)||!eq(old.theme,next.theme)||!eq(prior,current))return false
  count++
 }
 return count===1
}
