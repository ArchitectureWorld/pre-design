const present=n=>Number.isFinite(n)&&n>0
const roles={title:[.05,.115],claim:[.174,.115],image:[.302,.478],body:[.793,.139],source:[.952,.036]}
export function pairedEvidenceLayout(page){
 const item=page?.item,layout=page?.nativeLayout,shape=layout?.layout
 if(!layout?.platformStructuredDefault||shape?.kind!=='composition'||layout.resourceRefs?.length||
   layout.manual?.layoutId||Object.keys(layout.manual?.theme??{}).length||page.contentMappingSource||page.illustrationPlan||
   !item||item.figure||item.figures?.length!==2||item.table||item.diagram||item.timeline||item.chart||item.illustration||
   item.illustrations?.length||item.textBlocks?.length||item.caseStudy||
   item.paragraphs?.length!==1||[...item.paragraphs[0]].length>125||!(item.points?.length>=1&&item.points.length<=3)||
   item.points.some(p=>[...p].length>50)||[...item.title].length>36) return page
 if(shape.slots?.length!==5||new Set(shape.slots.map(s=>s.role)).size!==5||
  shape.slots.some(s=>!Object.hasOwn(roles,s.role)||s.binding))return page
 const images=item.figures.map(f=>page.nativeAssets?.images?.find(i=>i.materialId===f.materialId))
 if(!images.every(a=>a?.source==='project'&&a.sourceHash&&present(a.width)&&present(a.height))||
   images[0].sourceHash===images[1].sourceHash)return page
 const ratios=images.map(a=>a.width/a.height)
 if(ratios.some(r=>r<1||r>1.8)||Math.abs(ratios[0]-ratios[1])>.32)return page
 const before=shape.slots.find(s=>s.role==='image').rect
 if(before.w>.7||before.x<.25)return page
 const slots=shape.slots.map(s=>{const [y,h]=roles[s.role];return {...s,rect:{x:.04,y,w:.92,h}}})
 return {...page,nativeLayout:{...layout,layout:{...shape,slots}},pairedEvidenceGeometry:true}
}
