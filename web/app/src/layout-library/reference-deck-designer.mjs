import {readFile} from 'node:fs/promises'
import {z} from 'zod'
import {acceptPageLayouts} from './reference-page-layouts.mjs'
import {referenceExpressionSchema} from './page-intent.mjs'

const upstream=new URL('./vendor/ppt_master/upstream/',import.meta.url)
const read=path=>readFile(new URL(path,upstream),'utf8')
const [template,designer,style]=await Promise.all([
 read('workflows/create-template.md'),read('references/template-designer.md'),read('workflows/create-template/create-style.md'),
])
function excerpt(source,start,end){
 const first=source.indexOf(start),last=source.indexOf(end,first+start.length)
 if(first<0||last<0)throw Error('PPT_MASTER_GUIDANCE_UNAVAILABLE')
 return source.slice(first,last)
}
const operatingRules=excerpt(template,"Extract the source's observable operating rules",'### 1B. Existing SVG assets')
const roster=excerpt(designer,'### Fidelity mode','### Mirror mode')
const roles=excerpt(designer,'## IV. Signature Design Elements','## VI. Assets')
const rhythm=excerpt(style,'**Mandatory — series-aware PPTX analysis**','## 2. Style Brief and Schema')

export const deckLearningGuide=[operatingRules,rhythm,roles].join('\n\n')
export const templateDesignGuide=[roster,roles].join('\n\n')
export const deckLearningContract=[
 '你是 Pre-design V14 的整套风格学习阶段，按本机固定版本的 PPT Master Create Style、Create Template 和 Template Designer 方法工作。先区分同套系列的重复语言和各页差异。坐标与色值来自截图的视觉估计，不声称复原源字体、母版或照抄文字。下述上游参考仅用于设计判断，平台仍使用自己的 JSON、授权和原生编译流程。',
 deckLearningGuide,
 '只返回一个 JSON 对象：{"palette":["#ffffff","#222222"],"rhythm":"用短句描述本套页与页的密度、衔接和留白节奏","families":[{"id":"cover","composition":"图片、标题和各区的锚点关系","whitespace":"内容区外边距与需保留的空带","typography":"标题、正文和图注的相对大小、对齐与字重","imageTreatment":"本类图片的比例、贴边、裁切及纯色色值建议","sourcePages":[1]}],"roster":[{"pageNumber":1,"familyId":"cover"}]}。palette 只列 1–8 个有用途的主要颜色，按常用程度排序。所有输入原页逐一列入 roster，同类允许复用 familyId，但各页不合并；family 必须关联其实际提供的来源页；设计规律具体到本套原稿，避免泛泛称现代、简约。不要复述原文、品牌、网址、原始照片或私有路径。',
].join('\n\n')
export function deckLearningContractFor(version){
 if(version===undefined)return deckLearningContract
 if(version!==1)throw invalid('未知参考表达契约版本。')
 return deckLearningContract+'\n\n'+'本阶段附带真实参考图像，visualReferences 给出图像序号与原页号。未列入 visualReferences 的页仅有前序观察，不能声称本阶段重新看过原图。可在 family.expression 中记录受限的表达模式：relationships 为 explanation|comparison|spatial|sequence|hierarchy|evidence|overview 的数组，visualPriority 为 text|image|data|balanced；只表达有依据的关系，不复述原文，不确定则省略。'
}
export const templateDesignerContract=[
 '你是 Pre-design V14 的 Template Designer。应用已学到的整套设计规范和本批逐页观察，生成可编辑版式。参考图与观察共同决定每页构图。把观察中的文字墨迹框转换为完整可编辑区域，校准对齐和行盒，保留图与文字的依附关系；可复用规则与原页具体差异同时保留。',
 templateDesignGuide,
 '逐页设计后的决定必须连回本页证据和所属版式组。保留有依据的页差异；在标题、图、说明之间做必要的栅格对齐、行盒和留白调整。避免套统一字号、卡片或多余装饰；图片只出位置。',
 '只输出紧凑 JSON {"pages":[{"imageIndex":1,"decision":"按本页说明具体设计取舍和应用的规律","adjust":[{"element":2,"rect":[0.05,0.1,0.4,0.2],"size":52}]}]}。imageIndex 必须逐页完整、无重复、按输入图页号对应。element 是输入该页 evidence.elements 数组的1起序号；adjust 只写需要改动的对象，每项可填 rect=[x,y,宽,高]（归一0–1，末端不超画布）、size（页高千分比）、color、backdrop（#RRGGBB）、tracking（em，少量正数加宽字间距）、align（left|center|right）、weight（400|500|600|700）。可在页级设置 background、ink、photoColor 或 addPanels:[{rect,color,placement}]。本页若有 flatPanels，优先检查有辨识度的竖栏、深色面、白色承托区。placement 可用 background（默认）或 over-image（压在图片上、文字下的色板）。只有能从实际原页及该页文字结构支持的色块才能采用。若原观测几何完全满足本页设计意图，需 decision 指出验证了哪条规范，adjust 可为空。不要重复抄写未调整的对象，不返回任何原文、水平外链、私有文件信息、SVG或样例标语。',
].join('\n\n')

const id=z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
const note=z.string().trim().min(2).max(370)
const pageNumber=z.number().int().positive()
const family=z.object({id,composition:note,whitespace:note,typography:note,imageTreatment:note,expression:referenceExpressionSchema.optional(),sourcePages:z.array(pageNumber).min(1).max(24)}).strict()
const deck=z.object({palette:z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).min(1).max(8),rhythm:note,
 families:z.array(family).min(1).max(24),roster:z.array(z.object({pageNumber,familyId:id}).strict()).min(1).max(24)}).strict()
const invalid=message=>Object.assign(new Error(message),{statusCode:409,code:'REFERENCE_DECK_DESIGN_INVALID'})

export function acceptDeckDesign(raw,plans){
 const input=Array.isArray(raw?.palette)?{...raw,palette:[...new Set(raw.palette)].slice(0,8)}:raw
 const value=deck.parse(input),pages=new Set(plans.map(p=>p.pageNumber))
 const families=new Map(value.families.map(item=>[item.id,item]))
 const actual=new Set(value.roster.map(item=>item.pageNumber))
 if(actual.size!==pages.size||value.roster.length!==pages.size||value.roster.some(r=>!pages.has(r.pageNumber)||!families.has(r.familyId))||families.size!==value.families.length)
  throw invalid('整套设计规范必须逐一对应全部已观察的原页。')
 for(const f of families.values())if(new Set(f.sourcePages).size!==f.sourcePages.length||f.sourcePages.some(n=>!pages.has(n)||!value.roster.some(r=>r.pageNumber===n&&r.familyId===f.id)))
  throw invalid('版式组缺少与自己的原页相符的来源。')
 return value
}

/** Keep real images in the learning phase without exceeding the existing six
 * image budget. Shape diversity is a bounded heuristic, never a claim that
 * every source page was directly re-viewed by the deck learner. */
export function selectDeckLearningImages(images,plans,limit=6){
 if(!Number.isInteger(limit)||limit<1||limit>6)throw invalid('整册学习图像预算须在1至6页之间。')
 if(images.length<=limit)return [...images]
 const byPage=new Map(plans.map(plan=>[plan.pageNumber,plan])),selected=new Set(),signatures=new Set()
 for(const [index,image]of images.entries()){
  const plan=byPage.get(image.page??1),elements=plan?.elements??[],figures=elements.filter(e=>e.kind==='image')
  const lead=figures.reduce((a,b)=>!a||b.rect[2]*b.rect[3]>a.rect[2]*a.rect[3]?b:a,undefined)
  const signature=JSON.stringify([plan?.pageType??'unknown',figures.length,Math.min(3,Math.floor(elements.filter(e=>e.kind!=='image'&&e.kind!=='panel').length/3)),lead?Math.round(lead.rect[2]*lead.rect[3]*3):0])
  if(!signatures.has(signature)){selected.add(index);signatures.add(signature)}
  if(selected.size===limit)break
 }
 while(selected.size<limit){
  let next=-1,distance=-1
  for(let i=0;i<images.length;i++)if(!selected.has(i)){
   const nearest=Math.min(...[...selected].map(index=>Math.abs(index-i)))
   if(nearest>distance){distance=nearest;next=i}
  }
  selected.add(next)
 }
 return [...selected].sort((a,b)=>a-b).map(index=>images[index])
}

const rgb=z.string().regex(/^#[0-9a-f]{6}$/i)
const relative=z.number().min(0).max(1)
const box=z.tuple([relative,relative,relative.min(.003),relative.min(.003)])
const adjustment=z.object({element:z.number().int().min(1).max(20),rect:box.optional(),size:z.number().min(6).max(330).optional(),
 color:rgb.optional(),backdrop:rgb.optional(),tracking:z.number().min(-.035).max(.18).optional(),align:z.enum(['left','center','right']).optional(),
 lines:z.number().int().min(1).max(10).optional(),weight:z.union([z.literal(400),z.literal(500),z.literal(600),z.literal(700)]).optional()}).strict()
const authoredSchema=z.object({pages:z.array(z.object({imageIndex:pageNumber,decision:note,adjust:z.array(adjustment).max(20).default([]),
 background:rgb.optional(),ink:rgb.optional(),photoColor:rgb.optional(),addPanels:z.array(z.object({rect:box,color:rgb,placement:z.enum(['background','over-image']).optional()}).strict()).max(4).optional()}).strict()).min(1).max(6)}).strict()

function normalizeSize(edit,source){
 const {size,...rest}=edit
 if(size===undefined)return edit
 if(source?.kind==='panel'||source?.kind==='image')return rest
 // The model occasionally echoes an input proportion rather than ‰.
 if(size>=.006&&size<=.33)return {...rest,size:Math.round(size*1000)}
 // Preserve previously validated typography when a patch has no usable value.
 if(Number.isFinite(size)&&(size<6||size>330))return {...rest,...(source?.size===undefined?{}:{size:source.size})}
 return edit
}

export function acceptDesignedPages(raw,sources){
 if(!Array.isArray(raw?.pages))return authoredSchema.parse(raw)
 const decisions=new Map()
 const proposals=raw.pages.map(page=>{
  const source=sources[page?.imageIndex-1]
  if(!source)throw invalid('设计输出引用了批次之外的页。')
  // An echoed flatPanels array is input evidence. Only independently verified
  // source pixels or typed addPanels can affect the final geometry.
  const {flatPanels,decision,...candidate}=page
  if(typeof decision==='string'&&decision.trim())decisions.set(candidate.imageIndex,note.parse(decision))
  if(Array.isArray(candidate.elements)){
   const {adjust,addPanels,...full}=candidate
   return {...full,elements:candidate.elements.map((item,index)=>normalizeSize(item,item.kind===source.elements[index]?.kind?source.elements[index]:item))}
  }
  const adjusted={...candidate,decision,adjust:candidate.adjust?.map?.(({photoColor,...item})=>normalizeSize(item,source.elements[item.element-1]))}
  const {imageIndex,adjust,addPanels=[],decision:_decision,...appearance}=authoredSchema.shape.pages.element.parse(adjusted)
  const patches=new Map(adjust.map(({element,...patch})=>[element,patch]))
  if(patches.size!==adjust.length||[...patches.keys()].some(n=>n>source.elements.length))throw invalid('模板设计器遗漏了组件身份或重复调整同一个组件。')
  const {fileSha256,pageNumber,sourceCanvas,extractedFacts,...visual}=source
  return {...visual,...appearance,imageIndex,elements:[...addPanels.map(panel=>({kind:'panel',...panel})),
   ...visual.elements.map((item,index)=>({...item,...patches.get(index+1)}))]}
 })
 return acceptPageLayouts({...raw,pages:proposals},sources).map((plan,index)=>({...plan,decision:decisions.get(index+1)}))
}

const largest=(elements,kind)=>elements.filter(e=>e.kind===kind).reduce((a,b)=>!a||b.rect[2]*b.rect[3]>a.rect[2]*a.rect[3]?b:a,undefined)
const mainTitle=elements=>elements.filter(x=>x.kind==='title').reduce((a,b)=>!a||b.size>a.size?b:a,undefined)
const median=numbers=>{const sorted=[...numbers].sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]}
const textScale=elements=>median(elements.filter(x=>x.kind==='body'||x.kind==='caption'||x.kind==='label').map(x=>x.size).filter(Number.isFinite))
const area=e=>e?e.rect[2]*e.rect[3]:0
const num=n=>Number.isFinite(n)?Math.round(n*1000)/1000:null
const axis=(source,candidate,ok)=>({source,candidate,status:ok?'matched':'review'})
const pct=n=>Number.isFinite(n)?Math.round(n*1000)/10:null
function margins(elements){
 const content=elements.filter(e=>e.kind!=='panel')
 const left=Math.min(...content.map(e=>e.rect[0])),top=Math.min(...content.map(e=>e.rect[1]))
 const right=1-Math.max(...content.map(e=>e.rect[0]+e.rect[2])),bottom=1-Math.max(...content.map(e=>e.rect[1]+e.rect[3]))
 return [top,right,bottom,left]
}

function blankFraction(elements){
 const content=elements.filter(e=>e.kind!=='panel')
 let filled=0
 for(let r=0;r<40;r++)for(let c=0;c<64;c++){
  const x=(c+.5)/64,y=(r+.5)/40
  if(content.some(({rect:[left,top,w,h]})=>x>=left&&x<=left+w&&y>=top&&y<=top+h))filled++
 }
 return 1-filled/(64*40)
}

export function compareDesignedPages(observed,authored,report,optics={}){
 if(observed.length!==authored.length)throw invalid('逐页审阅时缺少候选。')
 const reviewed=new Map(authored.map(p=>[p.pageNumber,p]))
 if(reviewed.size!==observed.length)throw invalid('逐页审阅出现重复页。')
 const pages=observed.map(original=>{
  const candidate=reviewed.get(original.pageNumber),layoutId='ref-page-'+original.pageNumber
  if(!candidate||candidate.fileSha256!==original.fileSha256)throw invalid('逐页审阅的原图与候选不匹配。')
  const compiled=report?.find(row=>row.layoutId===layoutId)
  const src=original.elements,next=compiled?.slots.map(slot=>({kind:slot.role==='text'?'body':slot.role,
   rect:[slot.rect.x,slot.rect.y,slot.rect.w,slot.rect.h],size:slot.sizePermille}))??candidate.elements
  const imgA=largest(src,'image'),imgB=largest(next,'image'),titleA=mainTitle(src),titleB=mainTitle(next)
  const shape=e=>e?.rect.map(pct)??null
  const delta=(a,b)=>a&&b?Math.max(...a.rect.map((v,index)=>Math.abs(v-b.rect[index]))):a===b?0:1
  const counts=arr=>arr.filter(e=>e.kind==='image').length
  const alignment=Math.max(delta(imgA,imgB),delta(titleA,titleB))
  const a=blankFraction(src),b=blankFraction(next),marginsA=margins(src),marginsB=margins(next)
  const titleAfter=compiled?.slots.find(s=>s.role==='title')?.sizePermille??titleB?.size
  const bodyA=textScale(src),bodyB=compiled?compiled.bodySizePermille:textScale(next)
  const hierA=titleA&&bodyA?titleA.size/bodyA:null,hierB=titleAfter&&bodyB?titleAfter/bodyB:null
  const measured=optics[original.pageNumber]?.text??{}
  const sourceText=src.map((entry,index)=>entry.kind==='image'||entry.kind==='panel'?null:{kind:entry.kind,...measured[index+1]}).filter(Boolean)
  const renderedText=compiled?.slots.filter(s=>s.role==='title'||s.role==='text')??[]
  const pairs=sourceText.flatMap(({tracking,opticalGap},index)=>tracking===undefined||renderedText[index]?.tracking===undefined?[]:[{source:tracking,candidate:renderedText[index].tracking,opticalGap}])
  const tracking=pairs.length?{...axis(num(median(pairs.map(s=>s.source))),num(median(pairs.map(s=>s.candidate))),pairs.every(s=>Math.abs(s.source-s.candidate)<=.02)),samples:pairs.length,opticalGap:num(median(pairs.map(s=>s.opticalGap)))}:
   {source:null,candidate:null,status:'unmeasurable',samples:0}
  return {pageNumber:original.pageNumber,layoutId,tracking,...(candidate.decision?{decision:candidate.decision}:{}),
   composition:axis({images:counts(src),leadImage:shape(imgA),title:shape(titleA)},{images:counts(next),leadImage:shape(imgB),title:shape(titleB)},counts(src)===counts(next)&&alignment<=.075&&Math.abs(area(imgA)-area(imgB))<=.10),
   whitespace:{...axis(pct(a),pct(b),Math.abs(a-b)<=.10&&marginsA.every((v,i)=>Math.abs(v-marginsB[i])<=.075)),outerMargins:{source:marginsA.map(pct),candidate:marginsB.map(pct)}},
   typography:axis({title:num(titleA?.size),secondary:num(bodyA)},{title:num(titleAfter),secondary:num(bodyB)},
    (!titleA&&!titleB||titleA&&titleB&&Math.abs(titleA.size-titleAfter)/titleA.size<=.20)&&(!bodyA&&!bodyB||bodyA&&bodyB&&Math.abs(bodyA-bodyB)/bodyA<=.25)),
   hierarchy:axis(num(hierA),num(hierB),hierA===null&&hierB===null||hierA!==null&&hierB!==null&&Math.sign(hierA-1)===Math.sign(hierB-1)&&Math.abs(hierA-hierB)/hierA<=.30)}
 })
 return {method:'source-visual-estimates-vs-native-design',pages}
}
