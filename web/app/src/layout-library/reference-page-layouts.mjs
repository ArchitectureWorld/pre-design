import {z} from 'zod'
import {contrast} from './accessible-theme.mjs'
import {bindObservationSources} from './reference-authority.mjs'
import {deriveComponentDesignSpec} from './component-derived-spec.mjs'
import {compileNativeDesignPackageV3} from './native-design-compiler.mjs'
import {validateCoverageMap} from './reference-coverage.mjs'
import {referencePageTypes,referenceStructures,validateReferenceProfile} from './reference-profile.mjs'
import {referenceExpressionSchema} from './page-intent.mjs'

const color=z.string().regex(/^#[0-9a-f]{6}$/i)
const unit=z.number().finite().min(0).max(1)
const positive=unit.min(.003)
const rect=z.tuple([unit,unit,positive,positive]).refine(([x,y,w,h])=>x+w<=1.005&&y+h<=1.005)
const kinds=['title','heading','body','caption','label']
const tracking=z.number().finite().min(-.035).max(.18)
const textShape=Object.fromEntries(kinds.map(kind=>[kind,z.object({kind:z.literal(kind),rect,size:kind==='label'?z.number().min(6).max(330).optional():z.number().min(6).max(330),color:color.optional(),backdrop:color.optional(),tracking:tracking.optional(),
  align:z.enum(['left','center','right']).optional(),weight:z.union([z.literal(400),z.literal(500),z.literal(600),z.literal(700)]).optional(),lines:z.number().int().min(1).max(10).optional()}).strict()]))
const element=z.discriminatedUnion('kind',[...Object.values(textShape),
 z.object({kind:z.literal('image'),rect}).strict(),z.object({kind:z.literal('panel'),rect,color,placement:z.enum(['background','over-image']).optional()}).strict()])
const page=z.object({imageIndex:z.number().int().positive(),background:color,ink:color,photoColor:color.optional(),pageType:z.enum(referencePageTypes).optional(),elements:z.array(element).min(1).max(20),
 structure:z.enum(referenceStructures).optional(),density:z.enum(['low','medium','high']).optional(),expression:referenceExpressionSchema.optional(),
 fontFamily:z.enum(['sans','serif']).optional()}).strict()
const response=z.object({pages:z.array(page).min(1).max(6)}).strict()
const invalid=message=>Object.assign(new Error(message),{code:'REFERENCE_PAGE_LAYOUT_INVALID',statusCode:409})

export const pageLayoutContract='逐页复刻阶段。输入图像一张就是一个独立页面，每张图像必须独立返回一个 JSON 页，使用输入 imageIndex，顺序不影响绑定。只输出 {"pages":[{"imageIndex":1,"background":"#ffffff","ink":"#222222","photoColor":"#606a72","fontFamily":"sans","elements":[{"kind":"panel","rect":[0,0,0.4,1],"color":"#222222"},{"kind":"title","rect":[0.06,0.20,0.30,0.25],"size":94,"color":"#ffffff","backdrop":"#222222","lines":2},{"kind":"image","rect":[0.4,0,0.6,1]}]}。rect=[x,y,宽,高] 相对这一张参考页归一至0–1；贴边位置保留贴边，末端不能超出画布。元素 kind 只允许 title、heading、body、caption、label、image、panel。文字 size 是按当前页高度换算的 CSS 字号千分比（例如标题字体大小约为页高 10%，写 100），参考可见字形和字号比例，不能统一字号。优先保留首要标题、次级标题、说明和图注的明显大小与位置差；lines 可选，指原页约有多少行。rect 要留文字行盒的空间。可选 align 为 left|center|right，weight 为400|500|600|700；color 文字颜色，backdrop 为这个文字实际背后的色块或照片遮底。大面积色块、深浅纵栏、分区用 panel；图片用 image 声明真实位置，最多6张；photoColor 用参考摄影代表色，平台直接用纯色占位。建议每页6到14个元素，上限20个。不要输出参考原文、品牌、字词、路径、SVG、素材字节、来源哈希或额外字段。'

export function pageLayoutContractFor(version){
 if(version===undefined)return pageLayoutContract
 if(version!==1)throw invalid('未知参考表达契约版本。')
 return pageLayoutContract+'可选 pageType 表示本页用途；structure 为 single-column|equal-columns|asymmetric-columns|grid|hero|full-bleed|stacked，density 为 low|medium|high。可选 expression 只包含 relationships 数组（explanation|comparison|spatial|sequence|hierarchy|evidence|overview）和 visualPriority（text|image|data|balanced），记录图文怎样组织信息，看不清就省略，不能用几何数量猜测专业结论。'
}

export function decodePageLayouts(value,decode){
 try{return decode(value)}catch(error){
  // An omitted outer brace is recoverable only if the entire pages array is
  // still valid JSON. The stage validator separately requires every input ID.
  const complete=typeof value==='string'&&/^\s*\{\s*"pages"\s*:\s*(\[[\s\S]*\])\s*$/u.exec(value)
  if(!complete)throw error
  try{return {pages:JSON.parse(complete[1])}}catch{throw error}
 }
}

export function acceptPageLayouts(raw,sources){
 const parsed=response.parse(raw)
 const result=bindObservationSources(parsed.pages,sources)
 return result.map((value,index)=>{
  const sourceCanvas=sources[index].extractedFacts.find(f=>f.property==='canvas')?.value
  if(!sourceCanvas||!value.elements.some(e=>e.kind!=='panel'))throw invalid('逐页复刻需要实际画布和至少一个可编辑内容区。')
  if(value.elements.filter(e=>e.kind==='image').length>6)throw invalid('本页独立图片超过六个，需明确分组后重新观察。')
  return {...value,sourceCanvas}
 })
}
const boundedRect=([x,y,w,h])=>({x,y,w:Math.min(w,1-x),h:Math.min(h,1-y)})
const covers=(r,x,y)=>r.x<=x&&r.x+r.w>=x&&r.y<=y&&r.y+r.h>=y
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
const sameSource=(a,b)=>a.fileSha256===b.fileSha256&&a.pageNumber===b.pageNumber

function prototypeFor(plan,canvas,index){
 const blocks=plan.elements.filter(e=>e.kind==='panel').map(({rect,color,placement})=>({rect:boundedRect(rect),color,placement}))
 const contents=plan.elements.filter(e=>e.kind!=='panel')
 const primary=contents.filter(e=>e.kind==='title').reduce((largest,e)=>!largest||e.size>largest.size?e:largest,undefined)
 let images=0,localText=0,titleCharacters=0,maxTextCharacters=0
 const fontAdjustments=[]
 const layers=[...contents.filter(e=>e.kind==='image'),...contents.filter(e=>e.kind!=='image')]
 const slots=layers.map((entry,i)=>{
  const rect=boundedRect(entry.rect),id='area-'+(i+1),layer=i+1
  if(entry.kind==='image')return {id,rect,layer,overlap:'allow',role:'image',index:images++,style:{fit:'cover',presentationVersion:1,captionPolicy:'when-present'}}
  const title=entry===primary,role=title?'title':'text',purpose=entry.kind==='body'?'body':entry.kind==='caption'||entry.kind==='label'?'label':'heading'
  const verticalLabel=entry.kind==='label'&&rect.h*canvas.height>rect.w*canvas.width*2.5
  const measured=entry.size!==undefined
  const labelEstimate=clamp(Math.min(rect.h*canvas.height/1.28,rect.w*canvas.width/(verticalLabel?1.5:2)),16,30)
  const observedSize=measured?entry.size*canvas.height/1000:labelEstimate
  const fontSize=Math.round(clamp(observedSize,title?32:22,320)*10)/10
  const lineHeight=1.08,lineBox=1.3*fontSize,minHeight=lineBox/canvas.height
  rect.h=Math.max(rect.h,minHeight+.006)
  if(rect.y+rect.h>1)rect.y=1-rect.h
  const x=rect.x+rect.w/2,y=rect.y+rect.h/2
  let foreground=entry.color??plan.ink
  const overImage=contents.some(other=>other.kind==='image'&&covers(boundedRect(other.rect),x,y))
  const onPanel=blocks.findLast(b=>covers(b.rect,x,y)&&(!overImage||b.placement==='over-image'))
  const bg=onPanel?.color??(overImage?entry.backdrop??plan.photoColor:undefined)??plan.background
  if(contrast(foreground,bg)<(title?3:4.5))foreground=contrast('#ffffff',bg)>=4.5?'#ffffff':'#111111'
  const letterSpacing=entry.tracking===undefined?undefined:Math.round(clamp(entry.tracking*fontSize,-4,48)*100)/100
  const columns=Math.max(1,Math.floor(rect.w*canvas.width/(fontSize+Math.max(0,letterSpacing??0)))-1)
  const usableLines=Math.max(1,Math.floor((rect.h*canvas.height-2)/lineBox))
  const chars=columns*usableLines
  if(title)titleCharacters=chars
  else{localText++;maxTextCharacters+=chars}
  if(!measured||Math.abs(fontSize-observedSize)>.11)fontAdjustments.push({slotId:id,estimated:observedSize,fontSize,source:measured?'visual-estimate':'label-geometry'})
  return {id,rect,layer,overlap:'allow',role,...(!title?{binding:'copy-'+localText,purpose}:{}),style:{fontSize,lineHeight,
   fontFamily:plan.fontFamily??'sans',fontWeight:entry.weight??(title?600:400),align:entry.align??'left',color:foreground,contrastBackdrop:bg,
   ...(letterSpacing===undefined?{}:{letterSpacing})}}
 })
 const panelSvg=[{rect:{x:0,y:0,w:1,h:1},color:plan.background},...blocks.filter(b=>b.placement!=='over-image'),...(plan.sourceRules??[]).map(({rect,color})=>({rect:boundedRect(rect),color}))].map(({rect:r,color})=>'<rect x="'+r.x*canvas.width+'" y="'+r.y*canvas.height+'" width="'+r.w*canvas.width+'" height="'+r.h*canvas.height+'" fill="'+color+'"/>').join('')
 return {layout:{id:'ref-page-'+plan.pageNumber,label:'参考第 '+plan.pageNumber+' 页',archetypeId:'original-'+(index+1),slots,
  ...(blocks.some(b=>b.placement==='over-image')?{colorPanels:blocks.filter(b=>b.placement==='over-image').map(({rect,color})=>({rect,color,layer:images+1}))}:{}),
  prototypeSvg:'<svg xmlns="http://www.w3.org/2000/svg" width="'+canvas.width+'" height="'+canvas.height+'" viewBox="0 0 '+canvas.width+' '+canvas.height+'">'+panelSvg+'</svg>',
  contentFitRules:{overflow:'reject',maxTitleCharacters:titleCharacters,maxClaimCharacters:0,maxBodyPoints:0,maxBodyCharacters:0,maxImages:images,maxTableRows:0,maxTableColumns:0,maxTextBlocks:localText,maxTextCharacters}},
  fontAdjustments}
}

export function secondaryTextSize(layout,canvas){
 const sizes=layout.slots.filter(s=>s.role==='text'&&s.purpose!=='heading'&&Number.isFinite(s.style?.fontSize))
  .map(s=>s.style.fontSize*1000/canvas.height).sort((a,b)=>a-b)
 return sizes[Math.floor(sizes.length/2)]
}

export function buildPageLayouts({name,plans,inventory,preserveTypography=false,observedPlans=plans,deckDesign}){
 if(!plans.length||plans.length>24||inventory.files.length!==1)throw invalid('逐页复刻每次仅处理一份最多24页的参考。')
 const source=inventory.files[0]
 if(plans.length!==source.pages.length||source.pages.some(p=>!plans.some(r=>sameSource(r,{pageNumber:p.pageNumber,fileSha256:source.sha256}))))throw invalid('逐页结果与已核验的参考页清单不一致。')
 const sorted=[...plans].sort((a,b)=>a.pageNumber-b.pageNumber)
 const first=sorted[0],ratio=first.sourceCanvas.width/first.sourceCanvas.height
 if(sorted.some(p=>Math.abs(p.sourceCanvas.width/p.sourceCanvas.height-ratio)/ratio>.035))throw invalid('当前参考包含不同画幅，请按相同画幅分别复刻。')
 const baseHeight=Math.round(1600/ratio)
 const sizes=sorted.flatMap(plan=>plan.elements.filter(e=>e.size!==undefined&&e.kind!=='image'&&e.kind!=='panel').map(e=>e.size))
 // A larger native drawing canvas keeps source-relative type sizes while
 // retaining the renderer's absolute CSS font limits. The preview scales
 // the canvas as a whole, so this does not make the type visually larger.
 const requestedHeight=preserveTypography&&sizes.length?Math.max(baseHeight,22000/Math.min(...sizes)):baseHeight
 const safeHeight=Math.min(7680,7680/ratio,sizes.length?320000/Math.max(...sizes):baseHeight)
 const height=Math.round(Math.max(baseHeight,Math.min(requestedHeight,safeHeight)))
 const canvas={width:preserveTypography?Math.round(height*ratio):1600,height}
 const generated=sorted.map((plan,index)=>prototypeFor(plan,canvas,index)),prototypes=generated.map(p=>p.layout)
 const evidence=[],rules=[],archetypes=[],pages=[]
 const familyIds=new Map((deckDesign?.families??[]).map((family,index)=>[family.id,'family-'+(index+1)]))
 for(const [index,plan] of sorted.entries()){
  const n=index+1,layout=prototypes[index],observed=observedPlans.find(source=>sameSource(source,plan))
  if(!observed)throw invalid('候选版式必须绑定真实的原页观察。')
  const facts=[{id:'page-fact-'+n,property:'background',value:observed.background}]
  if(observed.photoColor)facts.push({id:'photo-fact-'+n,property:'media-palette',value:{dominant:observed.photoColor}})
  if(observed.expression)facts.push({id:'expression-fact-'+n,property:'expression',value:observed.expression})
  for(const f of facts){
   const eid='evidence-'+f.id
   evidence.push({id:eid,provenance:'observed',fileSha256:plan.fileSha256,pageNumber:plan.pageNumber,factId:f.id})
   if(f.property==='media-palette')rules.push({id:'rule-'+f.id,property:f.property,value:f.value,provenance:'observed',evidenceIds:[eid]})
  }
  const type=observed.pageType??(layout.contentFitRules.maxImages?'mixed':'text'),structure=observed.structure??'asymmetric-columns',density=observed.density??'medium'
  const family=deckDesign?.families.find(f=>f.id===deckDesign.roster.find(r=>r.pageNumber===plan.pageNumber)?.familyId)
  const expression=observed.expression??family?.expression
  const linkedExpression=family?{...expression,familyId:familyIds.get(family.id)}:expression
  const evidenceIds=facts.map(f=>'evidence-'+f.id)
  if(family){
   const familyEvidence={id:'family-expression-'+n,provenance:'inferred',dependsOn:family.sourcePages.map(page=>{
    const sourceIndex=sorted.findIndex(p=>p.pageNumber===page)
    if(sourceIndex<0)throw invalid('整册页面家族引用了未观察的原页。')
    return 'evidence-page-fact-'+(sourceIndex+1)
   })}
   evidence.push(familyEvidence);evidenceIds.push(familyEvidence.id)
  }
  pages.push({fileSha256:plan.fileSha256,pageNumber:plan.pageNumber,pageType:type,structure,density,facts})
  archetypes.push({id:layout.archetypeId,pageType:type,structure,density,...(linkedExpression?{expression:linkedExpression}:{}),roles:[...new Set(layout.slots.map(s=>s.role))],
   regions:layout.slots.map(({role,rect})=>({role,rect})),capacity:{images:layout.contentFitRules.maxImages,textBlocks:layout.contentFitRules.maxTextBlocks,bodyPoints:0,tableRows:0},
   evidenceIds})
 }
 const observations=[{batchId:'page-layouts',pages}],ctx={inventory,observations}
 const profile=validateReferenceProfile({schemaVersion:'pre-design.reference-profile.v2',intent:'structure',
  designSystem:{canvas,colors:{background:first.background,ink:first.ink,accent:first.ink,muted:first.ink},typography:{fontFamily:first.fontFamily??'sans',titleSize:56,bodySize:28,captionSize:18,lineHeight:1.35},
  spacing:{margin:.035,gutter:.025},evidenceIds:[evidence[0].id]},archetypes,...(deckDesign?{deckPattern:{archetypeOrder:archetypes.map(a=>a.id)}}:{}),evidence,rules,limitations:[{code:'approximate-measurement',evidenceIds:[]},{code:'font-substitution',evidenceIds:[]}]},ctx)
 const coverageMap=validateCoverageMap({pages:pages.map((p,index)=>({fileSha256:p.fileSha256,pageNumber:p.pageNumber,archetypeId:archetypes[index].id,factIds:p.facts.map(f=>f.id)}))},profile,observations)
 const designSpec=deriveComponentDesignSpec({profile,scope:'deck',fidelity:'fidelity',context:ctx})
 const pkg=compileNativeDesignPackageV3({name,designSpec,prototypes,inventory,observations,rights:{basis:'unknown',shareAllowed:false,note:'私有参考的逐页版式候选'}})
 return {package:pkg,profile,designSpec,prototypes,coverageMap,observations,report:generated.map(({layout,fontAdjustments},index)=>({layoutId:layout.id,sourcePage:sorted[index].pageNumber,
  fontAdjustments,slots:layout.slots.map(({id,role,rect,style})=>({id,role,rect,fontSize:style.fontSize,tracking:style.fontSize===undefined?undefined:(style.letterSpacing??0)/style.fontSize,sizePermille:style.fontSize===undefined?undefined:style.fontSize*1000/canvas.height})),
  bodySizePermille:secondaryTextSize(layout,canvas)}))}
}
