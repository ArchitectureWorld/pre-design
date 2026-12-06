// Layout only: exact embedded project image, existing text and evidence remain unchanged.
const roles=new Set(['title','claim','image','body','source'])
const rects={
 title:{x:.05,y:.07,w:.9,h:.11},
 claim:{x:.55,y:.225,w:.4,h:.25},
 image:{x:.05,y:.225,w:.49,h:.665},
 body:{x:.55,y:.50,w:.4,h:.39},
}
const digest=/^[0-9a-f]{64}$/u
const rasterData=/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u
const short=(s,n)=>typeof s==='string'&&!!s.trim()&&[...s].length<=n
export function focusSourceFigurePage(page){
 const item=page?.item,native=page?.nativeLayout,shape=native?.layout,figure=item?.figure
 if(!page?.finalVisual||page.sourceFigureFocus||page.protectedLayout||page.contentMappingSource||page.illustrationPlan||
    native?.renderer!=='pre-design-native-html-v1.0'||native.canvas?.width!==1600||native.canvas?.height!==900||
    native.resourceRefs?.length||native.manual?.layoutId||Object.keys(native.manual?.theme??{}).length||
    shape?.kind!=='image-left'||shape.slots?.length!==roles.size||new Set(shape.slots.map(s=>s.role)).size!==roles.size||
    shape.slots.some(s=>!roles.has(s.role)||s.binding||!s.rect))return page
 if(!figure||!short(figure.caption,58)||figure.source==='web'||item.figures?.length||item.chart||item.diagram||item.timeline||
    item.illustration||item.illustrations?.length||item.table||item.textBlocks?.length||item.caseStudy||
    !short(item.title,32)||item.paragraphs?.length!==1||!short(item.paragraphs[0],105)||
    !item.points?.length||item.points.length>3||item.points.some(s=>!short(s,55))||!item.evidenceIndexes?.length)return page
 const source=page.nativeAssets?.images
 if(source?.length!==1)return page
 const a=source[0], ratio=a.width/a.height,proof=a.provenance
 if(a.source!=='project'||a.format!=='raster'||a.materialId!==figure.materialId||!digest.test(a.sourceHash??'')||
    proof?.source!=='project'||proof.materialId!==a.materialId||proof.sourceHash!==a.sourceHash||
    !rasterData.test(a.dataUrl??'')||!Number.isFinite(a.width)||!Number.isFinite(a.height)||a.width<500||a.height<400||
    a.width>8000||a.height>8000||ratio<1||ratio>1.45)return page
 const image=shape.slots.find(s=>s.role==='image')
 if(image.rect.h>.52||image.rect.h<.35||image.rect.x<.03||image.rect.x>.12||image.rect.w<.43||image.rect.w>.55||
    image.style?.fit==='cover'||image.style?.padding||image.style?.borderWidth)return page
 const slots=shape.slots.map(s=>rects[s.role]?{...s,rect:{...rects[s.role]},...(s.role==='image'?{style:{...s.style,fit:'contain'}}:{})}:s)
 return {...page,sourceFigureFocus:'source-figure-focus-v1',nativeLayout:{...native,layout:{...shape,slots}}}
}

export function focusSelectedSourceFigures(pages,pageIds){
 if(!Array.isArray(pages)||!Array.isArray(pageIds)||pageIds.length<1||pageIds.length>4)return null
 const ids=new Set(pageIds)
 if(ids.size!==pageIds.length||pageIds.some(id=>typeof id!=='string'||!id.length))return null
 const changes=new Map()
 for(const page of pages){
  if(!ids.has(page.id))continue
  if(changes.has(page.id))return null
  const revised=focusSourceFigurePage(page)
  if(revised===page)return null
  changes.set(page.id,revised)
 }
 return changes.size===ids.size?pages.map(page=>changes.get(page.id)??page):null
}
