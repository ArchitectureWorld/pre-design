const fail=()=>Object.assign(new Error('此版只使用同一项目已核验图片与原生数据图，不执行外部取图或生图。'),{code:'SOURCE_ONLY_MEDIA',statusCode:409})
export function assertProjectSourceMedia(pages,photoIds){
 if(!(photoIds instanceof Set)||!Array.isArray(pages))throw fail()
 for(const {item,diagramApproach,illustrationPlan} of pages){
  if(!item||illustrationPlan||item.illustration||item.illustrations?.length||item.timeline||
     item.diagram&&(diagramApproach??item.diagram.visualApproach)!=='logic'||item.figure&&item.figures)throw fail()
  const figures=item.figures??(item.figure?[item.figure]:[])
  if(figures.some(f=>(f.source!==undefined&&f.source!=='project')||!photoIds.has(f.materialId)))throw fail()
 }
}
export function withProjectSourceMedia({pages,photoIds,active},action){
 if(active===true)assertProjectSourceMedia(pages,photoIds)
 return action()
}
export function sourceOnlyPreviewOk(draft,draftId){
 return !!(draft&&draft.id===draftId&&!draft.stale&&draft.formatVersion===2&&draft.sourceOnlyResearchJobId&&
  draft.research?.reviewStatus==='approved'&&draft.research.jobId===draft.sourceOnlyResearchJobId)
}
export function sourceProjectPhotoIds(uploads){
 return new Set(uploads.filter(m=>m.image&&typeof m.image==='object'&&!Array.isArray(m.image)&&m.bytes>0&&/^[a-f0-9]{64}$/.test(m.sha256)).map(m=>m.id))
}
// Only call with same-project uploads after the server verifies each original hash.
export function projectPhotoCandidates(verifiedUploads){
 const allowed=sourceProjectPhotoIds(verifiedUploads)
 return verifiedUploads.filter(({id,image,bytes})=>allowed.has(id)&&Number.isSafeInteger(bytes)&&bytes<=32*1024*1024&&
  ['jpeg','png','webp'].includes(image.format)&&Number.isSafeInteger(image.width)&&image.width>0&&
  Number.isSafeInteger(image.height)&&image.height>0&&image.width*image.height<=40_000_000).slice(0,24).map(({id,sha256,image})=>({
   materialId:id,sha256,width:image.width,height:image.height,contentStatus:'metadata-only'
  }))
}
