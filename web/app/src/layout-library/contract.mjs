import {caseStudySchema} from '../report-editorial.mjs'
import {reportResearchRefsSchema} from '../report-research-refs.mjs'
import {resolvePageFigureAsset} from './composition-render.mjs'
import {composeReportPage,reportTheme} from './report-layout.mjs'
import {validateTextBlocks} from './text-blocks.mjs'
import {tableMergeMap} from './table-structure.mjs'
import {contrast} from './accessible-theme.mjs'
import {layoutSelectionReceipt,pageIntentSchema} from './page-intent.mjs'
export {contrast}
import {createHash} from 'node:crypto'
import {z} from 'zod'
import {SCHEMA_V2,RENDERER_V2,compositionCanvasSchema,compositionLayoutSchema,validateCompositionLayout,chooseCompositionLayout,assertCompositionCoverage,nativeFigures,nativeChartSchema,nativeTimelineSchema,nativeDiagramSchema} from './composition-contract.mjs'
import {validateReferenceProfile} from './reference-profile.mjs'
import {SCHEMA_V3,RENDERER_V3,nativePackageFields,validateNativeDesignPackage} from './native-design-v3.mjs'
export {SCHEMA_V3,RENDERER_V3}
import {assertNativeContentFits} from './svg-native-renderer.mjs'
export {SCHEMA_V2,RENDERER_V2,nativeFigures,nativeChartSchema,nativeTimelineSchema,nativeDiagramSchema}
export const SCHEMA='pre-design.layout-package.v1'
export const RENDERER='pre-design-native-html-v1.0'
export const rendererForPackage=p=>p.schemaVersion===SCHEMA_V3?RENDERER_V3:p.schemaVersion===SCHEMA_V2?RENDERER_V2:RENDERER
export const SKILL_IDS=Object.freeze(['V07','V08','V09','V10','V11','V12','V13','V14','Q05','Q07','Q08'])
export const fail=(message,statusCode=400,code='LAYOUT_INVALID')=>Object.assign(new Error(message),{statusCode,code})
const text=n=>z.string().trim().min(1).max(n)
const viewFocus=z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),w:z.number().min(.10).max(1),h:z.number().min(.10).max(1)})
 .strict().refine(r=>r.x+r.w<=1&&r.y+r.h<=1)
export const nativeIllustrationSchema=z.object({
 kind:z.enum(['example','effect']),
 caption:text(160),
 prompt:text(1500),
 siteView:z.object({
  pointId:z.uuid(),aerialId:z.uuid().optional(),aerialHash:z.string().regex(/^[a-f0-9]{64}$/u).optional(),groundId:z.uuid().optional(),
  scale:z.enum(['aerial','exterior','ground','interior','concept']).optional(),
  roles:z.array(z.enum(['day','night','eye'])).min(2).max(3).optional(),referenceContext:text(600).optional(),
  role:z.enum(['day','night','eye']),concept:text(900),lighting:text(260),camera:text(320),eyeFocus:viewFocus.optional(),dayFocus:viewFocus.optional(),
 }).strict().refine(view=>Boolean(view.aerialId)===Boolean(view.aerialHash)&&(!view.groundId||!!view.aerialId)
  &&(!view.roles||view.roles.includes('day')&&view.roles.includes(view.role)&&new Set(view.roles).size===view.roles.length),
  '点位图视角与参考版本必须对应。').optional(),
}).strict()
const figureLink={
 textAnchor:text(32).optional(),
 nodeId:z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/u).optional(),
}
export const nativeIllustrationsSchema=z.array(z.object({
 id:z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/u),
 kind:z.enum(['example','effect']),
 caption:text(42),
 prompt:text(1500),
 ...figureLink,
 textAnchor:text(32).min(2),
}).strict()).min(1).max(6).refine(images=>new Set(images.map(image=>image.id)).size===images.length,'插图 ID 须唯一。')
const color=z.string().regex(/^#[0-9a-fA-F]{6}$/)
export const themeSchema=z.object({background:color,ink:color,accent:color,muted:color,fontFamily:z.enum(['sans','serif']),titleSize:z.number().min(32).max(90),bodySize:z.number().min(22).max(44),captionSize:z.number().min(16).max(30),lineHeight:z.number().min(1.2).max(1.9)}).strict()
export const patchSchema=z.object({theme:themeSchema.partial().optional(),layoutId:z.string().regex(/^[a-z][a-z0-9-]{0,47}$/).optional()}).strict()
const rect=z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),w:z.number().positive().max(1),h:z.number().positive().max(1)}).strict()
const slot=z.object({role:z.enum(['title','claim','body','image','table','source']),rect}).strict()
const layoutSchema=z.object({id:z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),label:text(60),kind:z.enum(['points','columns','focus','image-left','table']),slots:z.array(slot).min(4).max(7)}).strict()
const source=z.object({kind:z.enum(['manual','built-in','pptx','reference-text','reference-document','project-page']),name:text(180).optional(),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),limitations:z.array(text(400)).max(20).default([]),parents:z.array(z.object({resourceId:z.string().uuid(),version:z.number().int().positive(),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict()).max(4).optional()}).strict()
const resourceSchema=z.object({schemaVersion:z.literal(SCHEMA),name:text(100),description:z.string().max(600).default(''),kind:z.enum(['theme','page','set']),tags:z.array(text(40)).max(12).default([]),canvas:z.object({width:z.literal(1600),height:z.literal(900)}).strict(),theme:themeSchema,layouts:z.array(layoutSchema).min(1).max(12),formats:z.tuple([z.literal('html')]),source,rights:z.object({basis:z.enum(['original','licensed','permission','unknown']),shareAllowed:z.boolean(),note:z.string().max(600)}).strict()}).strict()
const resourceSchemaV2=resourceSchema.extend({schemaVersion:z.literal(SCHEMA_V2),canvas:compositionCanvasSchema,layouts:z.array(compositionLayoutSchema).min(1).max(24),designProfile:z.record(z.string(),z.unknown())}).strict()
const resourceSchemaV3=resourceSchemaV2.extend(nativePackageFields).strict()
export const nativeTextBlocksSchema=z.array(z.unknown()).max(32).superRefine((v,ctx)=>{try{validateTextBlocks(v)}catch{ctx.addIssue({code:'custom',message:'局部文字键或强调范围无效。'})}})
export const nativeFigureSchema=z.union([
 z.object({source:z.literal('project').optional(),materialId:z.uuid(),caption:text(160),...figureLink}).strict(),
 z.object({source:z.literal('project').optional(),materialId:z.uuid(),caption:z.literal(''),captionStatus:z.literal('absent'),description:text(160)}).strict(),
 z.object({source:z.literal('web'),publicationUrl:z.url().max(2048),imageUrl:z.url().max(2048).optional(),evidenceExcerpt:text(480).min(8),caption:text(160),...figureLink}).strict(),
])
export const nativeFiguresSchema=z.array(nativeFigureSchema).min(1).max(6)
export const nativeTableSchema=z.object({columns:z.array(z.string().max(100)).min(2).max(8),headerMerges:z.array(z.object({column:z.number().int().min(0).max(7),colSpan:z.number().int().min(2).max(8)}).strict()).max(4).optional(),rows:z.array(z.array(z.string().max(300)).min(2).max(8)).min(1).max(40),merges:z.array(z.object({row:z.number().int().min(0).max(39),column:z.number().int().min(0).max(7),rowSpan:z.number().int().min(1).max(40),colSpan:z.number().int().min(1).max(8)}).strict()).max(160).optional()}).strict().superRefine((t,ctx)=>{try{tableMergeMap(t)}catch{ctx.addIssue({code:'custom',message:'表格行列或合并结构无效，不得覆盖非空内容。'})}})
export const defaultTheme=Object.freeze({background:'#f7f9fc',ink:'#24364c',accent:'#3454a0',muted:'#53647c',fontFamily:'sans',titleSize:48,bodySize:30,captionSize:18,lineHeight:1.5})
const s=(role,x,y,w,h)=>({role,rect:{x,y,w,h}})
export function defaultLayouts(){
 const common=[s('title',.05,.08,.90,.10),s('claim',.05,.21,.90,.10)]
 const tail=s('source',.05,.91,.90,.045)
 return [
  {id:'points',label:'清晰要点',kind:'points',slots:[...common,s('body',.05,.36,.90,.49),tail]},
  {id:'columns',label:'双栏对照',kind:'columns',slots:[...common,s('body',.05,.36,.90,.49),tail]},
  {id:'focus',label:'重点陈述',kind:'focus',slots:[...common,s('body',.09,.36,.86,.49),tail]},
  {id:'image-left',label:'左图右文',kind:'image-left',slots:[...common,s('image',.05,.36,.49,.49),s('body',.59,.36,.36,.49),tail]},
  {id:'table',label:'数据比较',kind:'table',slots:[...common,s('body',.05,.34,.90,.09),s('table',.05,.46,.90,.40),tail]},
 ]
}
export function createPackage(name='清晰蓝灰 · 标准汇报'){
 return {schemaVersion:SCHEMA,name,description:'原生版式资源；预览、试排与项目成果采用相同渲染器。',kind:'set',tags:['汇报','通用'],canvas:{width:1600,height:900},theme:{...defaultTheme},layouts:defaultLayouts(),formats:['html'],source:{kind:'manual',limitations:[]},rights:{basis:'original',shareAllowed:false,note:''}}
}
export function validateTheme(value){
 const t=themeSchema.parse(value)
 for(const key of ['ink','muted','accent'])if(contrast(t[key],t.background)<(key==='accent'?3:4.5))throw fail(`${key}与背景的对比度不足，不能发布或应用。`)
 return t
}
export function validatePackage(value){
 const p=(value?.schemaVersion===SCHEMA_V3?resourceSchemaV3:value?.schemaVersion===SCHEMA_V2?resourceSchemaV2:resourceSchema).parse(value);validateTheme(p.theme)
 if(new Set(p.layouts.map(x=>x.id)).size!==p.layouts.length)throw fail('版式ID重复。')
 if(p.schemaVersion===SCHEMA_V3)validateNativeDesignPackage(p)
 if([SCHEMA_V2,SCHEMA_V3].includes(p.schemaVersion)){
  p.designProfile=validateReferenceProfile(p.designProfile)
  const canvas=p.designProfile.designSystem.canvas
  if(Math.abs((p.canvas.width/p.canvas.height)/(canvas.width/canvas.height)-1)>.00001)throw fail('资源画布比例与参考设计画布不一致。')
  const archetypes=new Set(p.designProfile.archetypes.map(a=>a.id))
  for(const layout of p.layouts){
   if(!archetypes.has(layout.archetypeId))throw fail('组合版式引用了不存在的参考页面原型。')
   validateCompositionLayout(layout,p.theme,contrast)
  }
  return p
 }
 for(const l of p.layouts){
  const roles=l.slots.map(s=>s.role)
  const required=['title','claim','body','source',...(l.kind==='image-left'?['image']:[]),...(l.kind==='table'?['table']:[])]
  if(roles.length!==required.length||required.some(r=>roles.filter(x=>x===r).length!==1))throw fail('版式内容位置必须完整且不重复。')
  for(const slot of l.slots){const r=slot.rect;if(r.x+r.w>1.000001||r.y+r.h>1.000001)throw fail('版式元素超出画布。')}
  for(let i=0;i<l.slots.length;i++)for(let j=i+1;j<l.slots.length;j++){
   const a=l.slots[i].rect,b=l.slots[j].rect
   if(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>.001&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>.001)throw fail('版式内容位置重叠。')
  }
 }
 return p
}
function canonical(v){return Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v}
export const packageDigest=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
export function chooseLayout(p,item,id){
 if(p.schemaVersion===SCHEMA_V3){
  if(id){const layout=chooseCompositionLayout(p,item,id);return assertNativeContentFits(item,layout)}
  const layouts=p.layouts.filter(layout=>{try{assertNativeContentFits(item,layout);return true}catch{return false}})
  if(!layouts.length)throw fail('原生设计容量不足，请调整分页，不会裁剪正文。',409)
  return chooseCompositionLayout({...p,layouts},item)
 }
 if(p.schemaVersion===SCHEMA_V2)return chooseCompositionLayout(p,item,id)
 const figures=nativeFigures(item)
 if(item.chart||item.timeline||item.diagram)throw fail('图表、时间轴与关系图需要能够完整承载内容的 V2 组合版式。',409)
 if(figures.length>1)throw fail('当前 V1 版式不能覆盖多张图片，请选择 V2 组合版式。',409)
 const l=id?p.layouts.find(l=>l.id===id):p.layouts.find(l=>l.kind===(item.table?'table':figures.length?'image-left':item.presentation?.layout??'points'))??p.layouts.find(l=>['points','columns','focus'].includes(l.kind))
 if(!l)throw fail('资源没有适合本页内容的版式，请选择其他版式。',409)
 if(l.kind==='image-left'&&!figures.length)throw fail('该版式需要实际图片，请先补齐页脚本图片。',409)
 if(l.kind==='table'&&!item.table)throw fail('该版式需要结构化表格，请先补齐页脚本表格。',409)
 if(item.table&&l.kind!=='table')throw fail('不能用不含表格的版式丢弃本页表格。',409)
 if(figures.length&&l.kind!=='image-left')throw fail('不能用不含图片的版式丢弃本页图片。',409)
 if(item.table&&figures.length)throw fail('本版不支持同页同时配置图片和表格，请选择 V2 组合版式。',409)
 return assertCompositionCoverage(l,item)
}
// Platform-authored geometry, not a reference resource or acceptance receipt.
function structuredDefault(item,theme,authoredSlots,layoutId='default-structured'){
 const figures=nativeFigures(item),media=['image','table','chart','timeline','diagram'].filter(role=>role==='image'?figures.length:item[role])
 const text=[...(item.paragraphs.length?[{id:'claim',role:'claim'}]:[]),...(item.points.length?[{id:'body',role:'body'}]:[]),...(item.textBlocks??[]).map((block,i)=>({id:'text-'+(i+1),role:'text',binding:block.key}))]
 const canvas={width:1600,height:900},slots=[{id:'title',role:'title',rect:{x:.04,y:.05,w:.92,h:.13}}]
 const pairedTable=media.length===2&&media[0]==='image'&&media[1]==='table'
 const areaTop=.21,areaHeight=pairedTable ? .71 : .68,gap=.024
 if(authoredSlots){slots.splice(0,slots.length,...authoredSlots)}
 else {
 // Keep wide tables and multiple media on a full-width grid; one graph gets a wide panel.
 const sidebar=text.length>0&&media.length===1&&media[0]!=='table'
 const textWidth=sidebar ? .29 : .92,textGap=.012,fontSize=24
 const weights=text.map(slot=>{
  const content=slot.role==='claim'?item.paragraphs:slot.role==='body'?item.points:[item.textBlocks.find(block=>block.key===slot.binding).text]
  const width=textWidth*canvas.width-(slot.role==='body'?fontSize*1.3:0)
  const lines=content.flatMap(value=>value.split(/\r?\n/u)).reduce((count,line)=>count+Math.max(1,Math.ceil([...line].length*fontSize/width)),0)
  return (lines*fontSize*1.25+(slot.role==='body'?item.points.length*fontSize*.45:0)+8)/canvas.height
 })
 const weight=weights.reduce((sum,value)=>sum+value,0),gaps=Math.max(0,text.length-1)*textGap
 const textBand=text.length&&!sidebar?Math.max(pairedTable ? .18 : .24,Math.min(.32,weight+gaps)):0
 if(text.length){
  const available=(sidebar?areaHeight:textBand)-gaps
  if(available<=0)throw fail('默认组合版式不能容纳全部文字组件，请调整分页或选择其他资源。',409)
  let y=areaTop
  text.forEach((slot,i)=>{
   const h=available*weights[i]/weight
   slots.push({...slot,rect:{x:.04,y,w:textWidth,h},style:{fontSize,lineHeight:1.25}})
   y+=h+textGap
  })
 }
 const top=areaTop+(textBand?textBand+gap:0),remaining=areaTop+areaHeight-top
 const cols=media.length>1?2:1,rows=Math.ceil(media.length/cols),usable=sidebar ? .60 : .92
 media.forEach((role,i)=>{
  const firstColumn=sidebar ? .36 : .04,availableWidth=usable-gap*(cols-1),h=(remaining-gap*(rows-1))/rows
  // Comparison labels and values wrap together. Give the table more of the row
  // while keeping the auxiliary image intact in a separate frame.
  const w=pairedTable ? availableWidth*(role==='table' ? .61 : .39) : availableWidth/cols
  const offset=pairedTable&&role==='table'?availableWidth*.39+gap:(i%cols)*(w+gap)
  slots.push({id:role,role,rect:{x:firstColumn+offset,y:top+Math.floor(i/cols)*(h+gap),w,h},
   style:role==='image'?{presentationVersion:1,captionPolicy:'when-present',fontSize:20}:role==='table'?{tableDensity:'compact',tableGrid:true,fontSize:22}: {fontSize:24}})
 })
 slots.push({id:'source',role:'source',rect:{x:.04,y:.92,w:.92,h:.05}})
 }
 const id=layoutId,roles=[...new Set(slots.map(s=>s.role))]
 const {background,ink,accent,muted,...typography}=theme
 const description='平台内置组合版式；不代表参考原页、比例、视觉还原或审阅通过。'
 return validatePackage({...createPackage('内置结构化版式'),schemaVersion:SCHEMA_V2,theme,canvas,description,
  layouts:[{id,label:'内置结构化版式',kind:'composition',archetypeId:id,slots}],
  source:{kind:'built-in',limitations:[description]},designProfile:{schemaVersion:'pre-design.reference-profile.v2',intent:'structure',
   designSystem:{canvas,colors:{background,ink,accent,muted},typography,spacing:{margin:.04,gutter:gap},evidenceIds:['platform-default']},
   archetypes:[{id,pageType:'mixed',structure:'grid',density:'medium',roles,capacity:{images:figures.length,bodyPoints:Math.min(30,item.points.length),tableRows:item.table?.rows.length??0,...(item.textBlocks?.length?{textBlocks:item.textBlocks.length}:{})},evidenceIds:['platform-default']}],
   rules:[],evidence:[{id:'platform-default',provenance:'user'}],limitations:[]}})
}
// Estimate the original V1 height budget in 1600×900 design units.
// Chromium still decides actual fit, including wrapped or merged cells.
function tableHeightBudget(item,theme){
 const {columns,rows}=item.table,fs=theme.bodySize
 const lines=(value,width)=>value.split(/\r?\n/).reduce((sum,line)=>sum+Math.max(1,Math.ceil([...line].length*fs/width)),0)
 const body=item.points.reduce((sum,point)=>sum+lines(point,1440-1.3*fs),0)*fs*theme.lineHeight
  +item.points.length*.45*fs
 const cellWidth=1440/columns.length-fs
 const rowLines=[columns,...rows].map(row=>Math.max(...row.map(cell=>lines(cell,cellWidth))))
 const table=3+rowLines.reduce((sum,n)=>sum+1+fs*(.7+1.35*n),0)
 // Narrow wrapped columns leave few break positions; Chromium may move a
 // cluster onto an extra line beyond a character-count estimate. Keep one
 // line of reserve in this case; short columns and wider tables stay unchanged.
 const wrapReserve=cellWidth<=8*fs&&rowLines.some(n=>n>1)?1.35*fs:0
 return {body,table:table+wrapReserve}
}
function spaciousTableDefault(pkg,budget){
 const rects={title:[.045,.10],claim:[.158,.10],body:[.269,.136],table:[.413,.54],source:[.961,.037]}
 const [bodyY,bodyH]=rects.body,[tableY,tableH]=rects.table
 // Borrow only from demonstrable table headroom, leaving a small fit tolerance
 // in both bands. Do not change a preferred layout that already fits the estimate.
 const canvasHeight=pkg.canvas.height,fitMargin=8
 if(budget.body>bodyH*canvasHeight){
  const extra=(Math.ceil(budget.body+fitMargin)-bodyH*canvasHeight)/canvasHeight
  if((tableH-extra)*canvasHeight>=budget.table+fitMargin){
   rects.body=[bodyY,bodyH+extra]
   rects.table=[tableY+extra,tableH-extra]
  }
 }
 return validatePackage({...pkg,layouts:pkg.layouts.map(layout=>layout.kind!=='table'?layout:{
  ...layout,slots:layout.slots.map(slot=>({...slot,rect:{...slot.rect,y:rects[slot.role][0],h:rects[slot.role][1]}}))
 })})
}
// Dedicated authored table composition, only after the unbound V1 profiles cannot fit.
function compactTableSlots(item,theme){
 const width=1472,canvas=900,gap=10,margin=8,bodyFont=Math.max(24,Math.min(30,theme.bodySize)),tableFont=22
 const lines=(v,available,font)=>v.split(/\r?\n/).reduce((n,line)=>n+Math.max(1,Math.ceil([...line].length*font/available)),0)
 const rect=(y,h)=>({x:.04,y:y/canvas,w:.92,h:h/canvas})
 const slots=[{id:'title',role:'title',rect:rect(40,90)}]
 let top=145
 const text=(id,role,px,binding)=>{
  const h=Math.ceil(px+margin)
  slots.push({id,role,...(binding?{binding}:{}),rect:rect(top,h),style:{fontSize:bodyFont,lineHeight:1.25}})
  top+=h+gap
 }
 const wraps=(v,w=width)=>lines(v,w,bodyFont)
 if(item.paragraphs.length)text('claim','claim',item.paragraphs.reduce((sum,p)=>sum+1.25*bodyFont*wraps(p),0)+.35*bodyFont*(item.paragraphs.length-1))
 if(item.points.length)text('body','body',item.points.reduce((sum,p)=>sum+1.25*bodyFont*wraps(p,width-1.3*bodyFont)+.45*bodyFont,0))
 for(const [i,block] of (item.textBlocks??[]).entries())text('text-'+(i+1),'text',1.25*bodyFont*wraps(block.text),block.key)
 const {columns,rows,headerMerges=[],merges=[]}=item.table
 const rowHeight=values=>1+tableFont*(.24+1.1*Math.max(1,...values))
 const tableHeight=1+[columns,...rows].reduce((sum,row,r)=>sum+rowHeight(row.map((cell,c)=>{
  const match=r===0?headerMerges.find(m=>m.column===c):merges.find(m=>m.row===r-1&&m.column===c)
  const available=width/columns.length*(match?.colSpan??1)-.3*tableFont
  return lines(cell,available,tableFont)
 })),0)
 const tableBottom=805
 if(tableBottom-top<tableHeight+margin)throw fail('本页表格和正文在可读字号下仍放不下；请保留合并单元格并拆分页面。',409,'LAYOUT_PAGE_UNFIT')
 slots.push({id:'table',role:'table',rect:rect(top,tableBottom-top),style:{tableDensity:'compact',tableGrid:true,fontSize:tableFont}})
 slots.push({id:'source',role:'source',rect:rect(825,57)})
 return slots
}
export function resolvePage({page,globalPackage,globalOverrides,local,manual,resourceRefs=[],imageGeometry,forceStacked=false,measuredCompactTable=false}){
 assertInstanceContent(page,{requireId:false})
 const global=validatePackage(globalPackage??createPackage())
 let p=local?.package?validatePackage(local.package):global
 const globalPatch=patchSchema.parse(globalOverrides??{}),localPatch=patchSchema.parse(local?.overrides??{}),manualPatch=patchSchema.parse(manual??{})
 let theme=validateTheme({...global.theme,...globalPatch.theme,...(local?.package?p.theme:{}),...localPatch.theme,...manualPatch.theme})
 const layoutId=manualPatch.layoutId??localPatch.layoutId??(local?.package?undefined:globalPatch.layoutId)
 const item=page.item,figures=nativeFigures(item)
 const unbound=!globalPackage&&!local?.package&&!resourceRefs.length&&!layoutId
 const preferredTheme=Object.keys({...globalPatch.theme,...localPatch.theme,...manualPatch.theme}).length?theme:{...theme,...reportTheme}
 const geometry=unbound?figures.map((figure,index)=>{
  const asset=resolvePageFigureAsset(page,figure,index)
  const {width,height}=imageGeometry?.[index]??asset??{}
  return {ratio:width>0&&height>0?width/height:undefined,unassigned:figure.generated&&!asset,
   analytical:asset?.format==='svg'||/地图|红线|总平面图|地形图|航拍底图|剖面图|图例|标注图/u.test(figure.caption||figure.description||'')}
 }):[]
 const authored=unbound?composeReportPage(item,preferredTheme,figures.length,{geometry,number:page.number,forceStacked}):null
 let platformStructuredDefault=unbound&&Boolean(authored||item.diagram||item.chart||item.timeline||figures.length>1||item.table&&figures.length)
 // Only internal automatic continuations can spend the vacant copy band.
 const part=page.tablePart
 const pureContinuation=unbound&&!Object.keys({...globalPatch.theme,...localPatch.theme,...manualPatch.theme}).length&&
  part?.part>1&&part.part<=part.parts&&part.rowStart>0&&part.rowEnd-part.rowStart===item.table?.rows.length&&
  !item.paragraphs.length&&!item.points.length&&!item.textBlocks?.length&&!figures.length&&!item.diagram&&!item.timeline&&!item.chart
 if(measuredCompactTable&&unbound&&!Object.keys({...globalPatch.theme,...localPatch.theme,...manualPatch.theme}).length&&
   item.table&&!figures.length&&!item.chart&&!item.diagram&&!item.timeline){
  p=structuredDefault(item,theme,compactTableSlots(item,theme))
  platformStructuredDefault=true
 }else if(pureContinuation){
  p=structuredDefault(item,theme,compactTableSlots(item,theme))
  platformStructuredDefault=true
 }else if(authored){
  theme=validateTheme(preferredTheme)
  p=structuredDefault(item,theme,authored.slots,'report-'+authored.type)
 }else if(platformStructuredDefault)p=structuredDefault(item,theme)
 else if(unbound&&item.table){
  const budget=tableHeightBudget(item,theme)
  if(budget.body>81||budget.table>360){
   p=spaciousTableDefault(p,budget)
   const height=role=>p.layouts.find(value=>value.kind==='table').slots.find(slot=>slot.role===role).rect.h*p.canvas.height
   if(budget.body>height('body')||budget.table>height('table')){
    p=structuredDefault(item,theme,compactTableSlots(item,theme))
    platformStructuredDefault=true
   }
  }
 }
 const layout=chooseLayout(p,item,layoutId)
 const layoutSelection=layoutSelectionReceipt(p.designProfile,item,layout,layoutId)
 if([SCHEMA_V2,SCHEMA_V3].includes(p.schemaVersion))validateCompositionLayout(layout,theme,contrast)
 return {schemaVersion:p.schemaVersion,renderer:rendererForPackage(p),canvas:p.canvas,theme,layout,...(layoutSelection?{layoutSelection}:{}),...(p.designProfile?{designProfile:p.designProfile}:{}),...(p.schemaVersion===SCHEMA_V3?Object.fromEntries(['designSpec','compilerVersion','upstreamRevision','rendererCompatibility','validationReceipts','themeDerivations','fidelityFeatures','decorativeAssets','rights'].map(k=>[k,p[k]])):{}),resourceRefs,manual:manualPatch,formats:['html'],...(platformStructuredDefault?{platformStructuredDefault:true}:{}),...(authored?{platformReportLayout:authored.type}:{})}
}
export function exportReusable(page,name){
 if(!page.nativeLayout||![RENDERER,RENDERER_V2,RENDERER_V3].includes(page.nativeLayout.renderer))throw fail('请先应用原生版式后再保存为资源。',409)
 assertInstanceContent(page,{requireId:false});assertCompositionCoverage(page.nativeLayout.layout,page.item)
 const p=createPackage(name);p.theme={...page.nativeLayout.theme};p.layouts=[structuredClone(page.nativeLayout.layout)];p.kind='page';p.source={kind:'project-page',parents:page.nativeLayout.resourceRefs??[],limitations:['仅保留样式和内容位置；项目正文、图片、表格、身份和原件均不复制。']}
 if([RENDERER_V2,RENDERER_V3].includes(page.nativeLayout.renderer)){p.schemaVersion=page.nativeLayout.renderer===RENDERER_V3?SCHEMA_V3:SCHEMA_V2;p.canvas={...page.nativeLayout.canvas};p.designProfile=structuredClone(page.nativeLayout.designProfile)}
 if(p.schemaVersion===SCHEMA_V2&&page.nativeLayout.platformStructuredDefault===true){
  // Keep live project bindings; only the reusable copy has content-neutral keys and sample counts.
  const slots=p.layouts[0].slots,has=role=>slots.some(slot=>slot.role===role)
  let i=0
  for(const slot of slots)if(slot.role==='text')slot.binding='text-'+(++i)
  const bodySampleCount=Math.max(has('body')?1:0,...slots.filter(s=>s.role==='body').map(s=>s.range?.end??((s.index??0)+1)))
  p.designProfile.archetypes[0].capacity={images:has('image')?1:0,bodyPoints:bodySampleCount,tableRows:has('table')?1:0,...(i?{textBlocks:i}:{})}
 }
 if(p.schemaVersion===SCHEMA_V3){
  for(const k of ['designSpec','compilerVersion','upstreamRevision','rendererCompatibility','validationReceipts','themeDerivations','fidelityFeatures','decorativeAssets','rights']){if(k==='rights'&&page.nativeLayout[k]===undefined)continue;p[k]=structuredClone(page.nativeLayout[k])}
  if(p.decorativeAssets){const used=new Set((p.layouts[0].decorations??[]).flatMap(d=>[d.assetId,d.maskAssetId].filter(Boolean)));p.decorativeAssets=p.decorativeAssets.filter(a=>used.has(a.id));if(!p.decorativeAssets.length)delete p.decorativeAssets}
  if(p.fidelityFeatures)p.fidelityFeatures=p.fidelityFeatures.filter(f=>f.layoutId===p.layouts[0].id)
  if(!p.fidelityFeatures?.length)delete p.fidelityFeatures
  if(p.decorativeAssets?.length)p.source.limitations=['项目内容字段不复制；独立装饰资产整对象保留，裁切不是脱敏，图像内文字或业务数据不会自动清除。']
  p.designProfile.archetypes=p.designProfile.archetypes.filter(a=>a.id===p.layouts[0].archetypeId)
  if(p.designProfile.deckPattern){
   p.designProfile.deckPattern.archetypeOrder=p.designProfile.deckPattern.archetypeOrder.filter(id=>id===p.layouts[0].archetypeId)
   if(!p.designProfile.deckPattern.archetypeOrder.length)delete p.designProfile.deckPattern
  }
  const fit=p.layouts[0].contentFitRules,archetype=p.designProfile.archetypes[0]
  const reduced=archetype.capacity.images!==fit.maxImages||archetype.capacity.bodyPoints!==fit.maxBodyPoints||archetype.capacity.tableRows!==fit.maxTableRows||(archetype.capacity.textBlocks??0)!==(fit.maxTextBlocks??0)
  archetype.capacity={...(fit.maxTextBlocks!==undefined?{textBlocks:fit.maxTextBlocks}:{}),images:fit.maxImages,bodyPoints:fit.maxBodyPoints,tableRows:fit.maxTableRows}
  const system=p.designProfile.designSystem,next={...system,canvas:p.canvas,colors:Object.fromEntries(Object.keys(system.colors).map(k=>[k,p.theme[k]])),typography:Object.fromEntries(Object.keys(system.typography).map(k=>[k,p.theme[k]]))}
  const changedSystem=packageDigest(system)!==packageDigest(next);p.designProfile.designSystem=next
  if(reduced||changedSystem){let i=1;while(p.designProfile.evidence.some(e=>e.id==='user-export-'+i))i++;const id='user-export-'+i;p.designProfile.evidence.push({id,provenance:'user'});if(reduced)archetype.evidenceIds.push(id);if(changedSystem)next.evidenceIds.push(id)}
  p.designSpec.profile=structuredClone(p.designProfile)
  const graph=p.designSpec.masterLayoutGraph,keep=new Set(graph.filter(n=>n.archetypeId===p.layouts[0].archetypeId).map(n=>n.id))
  for(const n of graph.filter(n=>keep.has(n.id)))if(n.parentId)keep.add(n.parentId)
  p.designSpec.masterLayoutGraph=graph.filter(n=>keep.has(n.id))
 }
 return validatePackage(p)
}
export function assertInstanceContent(page,{requireId=true}={}){
 if(requireId&&!page?.id||!page?.item||typeof page.item.title!=='string'||!Array.isArray(page.item.paragraphs)||!Array.isArray(page.item.points))throw fail('页面输入不完整。')
 const item=page.item,known=new Set(['id','title','paragraphs','points','evidenceIndexes','figure','figures','illustration','illustrations','table','chart','timeline','diagram','textBlocks','presentation','pageRole','pageIntent','researchRefs','caseStudy','legacy'])
 if(Object.keys(item).some(key=>!known.has(key)))throw fail('页面包含未支持的内容字段，不能在试排时静默遗漏。',409)
 if(!item.title.trim()||[...item.paragraphs,...item.points].some(t=>typeof t!=='string'||!t.trim()))throw fail('页面文字内容无效。')
 if(item.evidenceIndexes!==undefined)z.array(z.number().int().nonnegative()).max(80).parse(item.evidenceIndexes)
 nativeFigures(item)
 if(item.figure!==undefined)nativeFigureSchema.parse(item.figure)
 if(item.figures!==undefined)nativeFiguresSchema.parse(item.figures)
 if(item.illustration!==undefined)nativeIllustrationSchema.parse(item.illustration)
 if(item.illustrations!==undefined)nativeIllustrationsSchema.parse(item.illustrations)
 if(item.textBlocks!==undefined)nativeTextBlocksSchema.parse(item.textBlocks)
 if(item.caseStudy!==undefined)caseStudySchema.parse(item.caseStudy)
 if(item.pageIntent!==undefined)pageIntentSchema.parse(item.pageIntent)
 if(item.researchRefs!==undefined)reportResearchRefsSchema.parse(item.researchRefs)
 if(item.table!==undefined)nativeTableSchema.parse(item.table)
 if(item.chart!==undefined)nativeChartSchema.parse(item.chart)
 if(item.timeline!==undefined)nativeTimelineSchema.parse(item.timeline)
 if(item.diagram!==undefined)nativeDiagramSchema.parse(item.diagram)
}
