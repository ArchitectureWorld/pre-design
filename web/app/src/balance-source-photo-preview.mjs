import {isDeepStrictEqual as eq} from 'node:util'

export const sourcePhotoBalance='scene-evidence-dual'
export const continuationPhotoBalance='evidenced-continuation-photo-v1'

const panelRects={
 claim:{x:.06,y:.185,w:.41,h:.065},
 image:{x:.06,y:.248,w:.41,h:.66},
 table:{x:.51,y:.248,w:.43,h:.54},
}
export function balanceContinuationPhoto(page){
 const {item,nativeLayout:l}=page??{},asset=page?.nativeAssets?.images?.[0]
 if(!page?.finalVisual||page.tablePart?.part!==2||page.tablePart?.parts!==2||!page.tablePart?.sourcePageId||
    page.protectedLayout||page.contentMappingSource||page.mediaStyle||page.illustrationPlan||
    l?.renderer!=='pre-design-native-html-v2.0'||l.platformReportLayout||l.platformStructuredDefault!==true||
    l.layout?.kind!=='composition'||l.canvas?.width!==1600||l.canvas?.height!==900||
    l.resourceRefs?.length||Object.keys(l.manual??{}).some(k=>k!=='theme')||Object.keys(l.manual?.theme??{}).length||
    item?.table?.rows?.length<2||item?.table?.rows?.length>3||!Array.isArray(item?.table?.rows)||
    item.table.merges?.length||item.table.headerMerges?.length||!item.figure||item.figures?.length||item.diagram||
    item.timeline||item.chart||item.illustration||item.illustrations?.length||item.caseStudy||item.textBlocks?.length||
    item.figure.source!=='project'||item.figure.textAnchor!==item.figure.caption||
    typeof item.figure.caption!=='string'||item.figure.caption.length<4||item.figure.caption.length>18||
    !eq(item.paragraphs,[item.figure.caption+'。'])||item.points?.length||
    !Array.isArray(item.evidenceIndexes)||!item.evidenceIndexes.length||page.nativeAssets?.images?.length!==1||
    asset?.source!=='project'||asset.format!=='raster'||asset.width/asset.height<.5||asset.width/asset.height>.9||
    asset.materialId!==item.figure.materialId||asset.provenance?.source!=='project'||
    asset.provenance.materialId!==asset.materialId||asset.provenance.sourceHash!==asset.sourceHash||
    !/^[a-f0-9]{64}$/u.test(asset.sourceHash??''))return null
 const orig=l.layout.slots,roles=['title','claim','image','table','source']
 if(!Array.isArray(orig)||orig.length!==roles.length||orig.some((sl,i)=>sl.role!==roles[i]||sl.binding)||
    orig[0].rect.y+orig[0].rect.h>panelRects.claim.y||orig[4].rect.y<panelRects.image.y+panelRects.image.h||
    !Number.isFinite(orig[3].style?.fontSize)||orig[3].style.fontSize>29)return null
 const slots=orig.map(sl=>Object.hasOwn(panelRects,sl.role)?{...sl,rect:{...panelRects[sl.role]},style:{...sl.style,
   ...(sl.role==='image'?{align:'center'}:sl.role==='table'?{fontSize:29}:{})}}:sl)
 return {...page,nativeLayout:{...l,platformReportLayout:continuationPhotoBalance,layout:{...l.layout,slots}}}
}

function continuationTarget(source,draft,target,opts,digest){
 const part=target.tablePart,g=source.pages.filter(p=>p.tablePart?.sourcePageId===part.sourcePageId)
 if(g.length!==2||g[0]?.id!==part.sourcePageId||g[1]!==target||source.pages.indexOf(g[1])!==source.pages.indexOf(g[0])+1||
    g[0].tablePart.part!==1||g[0].tablePart.parts!==2||g[0].tablePart.rowStart!==0||
    g[0].tablePart.rowEnd!==part.rowStart||g[0].itemId!==target.itemId||g[0].blockId!==target.blockId||
    g[0].hierarchyNumber!==target.hierarchyNumber||part.rowEnd-part.rowStart!==target.item.table.rows.length||
    digest(target.item)!==opts.expectedItemDigest||target.nativeAssets.images[0].sourceHash!==opts.sourceAssetHash||
    source.pages.filter(p=>p.nativeAssets?.images?.some(x=>x.sourceHash===opts.sourceAssetHash)).length!==1)return null
 const authored=draft.blocks?.find(b=>b.id===target.blockId)?.items?.find(i=>i.id===target.itemId)
 if(!authored?.table||!eq(authored.table.columns,target.item.table.columns)||
    !eq(authored.table.rows,[...g[0].item.table.rows,...target.item.table.rows])||
    !eq(authored.evidenceIndexes,target.item.evidenceIndexes)||!eq(authored.researchRefs,target.item.researchRefs))return null
 return target
}

export function photoBalanceTarget(source,draft,binding,opts,digest){
 if(source?.reviewPreview!==true||source.stale===true||source.id!==opts.sourceVisualId||source.draftId!==draft.id||
    binding.revision!==source.layoutBindingRevision||binding.revision!==opts.bindingRevision||
    binding.draftId!==null&&binding.draftId!==draft.id||Object.keys(binding.globalOverrides??{}).length||
    Object.keys(binding.contentMappings??{}).length||!Array.isArray(source.pages))return null
 const hits=source.pages.filter(p=>p.id===opts.pageId)
 if(hits.length!==1)return null
 const [target]=hits,{item,nativeLayout:layout}=target
 const asset=target.nativeAssets?.images?.length===1?target.nativeAssets.images[0]:null
 const f=item?.figure
 if(target.tablePart){
  return !binding.global&&!Object.keys(binding.manual??{}).length&&!Object.keys(binding.local??{}).length&&balanceContinuationPhoto(target)?continuationTarget(source,draft,target,opts,digest):null
 }
 if(!opts.pageId.endsWith('-photo'))return null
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
  if(next?.platformReportLayout===continuationPhotoBalance){
   if(!eq(balanceContinuationPhoto(a)?.nativeLayout,next)||!eq(prior,current))return false
   count++
   continue
  }
  if(next?.platformReportLayout!==sourcePhotoBalance||old?.platformReportLayout!=='scene-half'||
    !eq(old.canvas,next.canvas)||!eq(old.theme,next.theme)||!eq(prior,current))return false
  count++
 }
 return count===1
}
