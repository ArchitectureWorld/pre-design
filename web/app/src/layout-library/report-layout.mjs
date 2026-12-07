import {nativeFigures} from './composition-render.mjs'
import {formalDecisionPairSlots} from './formal-decision-pair.mjs'

// The platform's unbound 1600 × 900 report uses a shared baseline and different
// page compositions for spatial imagery, relationships, and measured comparisons.
const canvasWidth=1600,canvasHeight=900
const left=84,width=1432,bottom=804,gutter=40
export const reportTheme={background:'#fbfaf7',ink:'#172a3d',accent:'#315988',muted:'#536476',titleSize:56,bodySize:28,captionSize:18,lineHeight:1.42}

function slot(role,x,y,w,h,style,binding){
 return {id:role,role,rect:{x:x/canvasWidth,y:y/canvasHeight,w:w/canvasWidth,h:h/canvasHeight},style,...(binding?{binding}:{})}
}
function units(text){
 return Array.from(text).reduce((sum,char)=>sum+(/\s/u.test(char)?.34:/[\x00-\x7f]/u.test(char)?.58:1),0)
}
function lines(text,available,size){
 return text.split(/\r?\n/u).reduce((sum,line)=>sum+Math.max(1,Math.ceil(units(line)*size/available)),0)
}
function measuredText(item,theme,width,{compact=false,linked=false,multiColumn=false}={}){
 const groups=[]
 const add=(role,values,size,lh,binding)=>{
  const innerWidth=width-(role==='body'?size*1.2:0)
  // Reserve wrapping room for CJK punctuation and mixed Latin words in narrow columns.
  const available=innerWidth-(width<600?size*(linked?.22:1.25):0)
  const height=Math.ceil(values.reduce((sum,value)=>sum+lines(value,available,size)*size*lh,0)
   + Math.max(0,values.length-1)*size*(role==='body'?.62:.35)+(width<600?(linked?16:size*.58+11):12))
  groups.push({role,height,style:{fontSize:size,lineHeight:lh,fontWeight:role==='claim'?500:400},binding})
 }
 const bodySize=Math.max(24,Math.min(31,theme.bodySize))
 if(item.paragraphs.length)add('claim',item.paragraphs,bodySize+(compact?1:linked?3:5),1.36)
 if(item.points.length)add('body',item.points,bodySize,1.38)
 const body=groups.find(group=>group.role==='body')
 if(body&&compact&&width>=1000&&item.points.length>=2&&item.points.length<=(multiColumn?8:4)){
  const columns=Math.min(3,item.points.length)
  const columnWidth=(width-40*(columns-1))/columns
  const lineCount=item.points.map(point=>lines(point,columnWidth-bodySize*2.2,bodySize))
  if(Math.max(...lineCount)<=2){
   body.style.columns=columns
   body.height=Math.ceil(Math.ceil(item.points.length/columns)*(Math.max(...lineCount)*bodySize*1.38+bodySize*.5)+18)
  }
 }
 for(const {key,text} of item.textBlocks??[])add('text',[text],bodySize,1.36,key)
 return groups
}
function stack(slots,groups,x,y,w,gap){
 for(const {role,height,style,binding} of groups){
  const entry=slot(role,x,y,w,height,style,binding)
  if(binding)entry.id='copy-'+slots.length
  slots.push(entry)
  y+=height+gap
 }
 return y
}
function measureTable(table,fs,width){
 const {rows,columns}=table
 if(table.merges?.length||table.headerMerges?.length)return null
 const count=columns.length
 const first=Math.max(1.12,Math.min(1.75,Math.max(...rows.map(row=>units(row[0])))/10))
 const weights=[first,...columns.slice(1).map(()=>1)]
 const total=first+count-1
 const dense=rows.length>=4&&rows.every(row=>row.slice(1).filter(value=>value.trim()&&!/^[-—–]+$/u.test(value.trim())).length>3)
 const band=values=>Math.max(...values.map((value,i)=>lines(value,width*weights[i]/total-fs,fs)))
 const minHeight=dense?4+[columns,...rows].reduce((sum,row)=>sum+fs*(1.1+1.35*band(row)),0):
  Math.ceil(rows.length/(rows.length===3||rows.length>=6?3:rows.length>1?2:1))*
   (fs*(2.0+1.3*(count-1))+Math.max(0,...rows.flatMap(row=>row.map(value=>units(value))))*fs*.3)
 return {weights,minHeight}
}

// A page that explicitly links a short observation to a single original portrait
// should read as one group: measured adjacent copy, uncropped photo, and its own
// caption. Keep the earlier default for longer copy and non-evidence images.
function balancedSourcePhoto(item,theme,geometry){
 const [f]=nativeFigures(item),ratio=geometry[0]?.ratio
 if(item.presentation?.figureReference!=='见图'||f?.source!=='project'||!f.caption||
   f.caption!==f.textAnchor||!item.paragraphs.some(p=>p.includes(f.textAnchor))||
   item.paragraphs.length>3||item.points.length||item.textBlocks?.length||
   !Number.isFinite(ratio)||ratio<.53||ratio>1.08)return null
 const photoTop=78,photoHeight=726,photoW=Math.min(672,Math.round((photoHeight-55)*ratio)+10)
 const x=left+photoW+70,copyWidth=left+width-x,titleSize=Math.min(theme.titleSize,56)
 const titleLines=lines(item.title,copyWidth-(item.presentation?.icon?titleSize*1.2:0),titleSize)
 if(titleLines>2)return null
 const titleHeight=Math.ceil(titleLines*titleSize*1.19)+18
 const groups=measuredText(item,theme,copyWidth)
 const copyHeight=titleHeight+29+groups.reduce((total,group)=>total+group.height+12,0)
 if(!groups.length||copyHeight>415)return null
 const top=Math.round(photoTop+photoHeight*.46-copyHeight*.50)
 const slots=[slot('title',x,top,copyWidth,titleHeight,{fontSize:titleSize,lineHeight:1.19,color:theme.ink,fontWeight:700})]
 stack(slots,groups,x,top+titleHeight+29,copyWidth,12)
 slots.push(slot('image',left,photoTop,photoW,photoHeight,{
  fit:'contain',presentationVersion:1,captionPolicy:'when-present',fontSize:24,align:'center',
 }))
 slots.push(slot('source',x,834,copyWidth,34,{fontSize:17,fontWeight:500}))
 return {type:'scene-evidence-dual',slots}
}

function edgeScene(item,theme,geometry,number){
 const ratios=geometry.map(image=>image?.ratio)
 if(!ratios.length||ratios.some(ratio=>!Number.isFinite(ratio)||ratio<=0))return null
 const alternate=number%2===1
 const count=ratios.length
 const rowHeight=canvasWidth/ratios.reduce((sum,ratio)=>sum+ratio,0)
 const columnWidth=canvasHeight/ratios.reduce((sum,ratio)=>sum+1/ratio,0)
 const across=rowHeight>=300&&rowHeight<=540
 const aside=columnWidth>=500&&columnWidth<=920
 if(!across&&!aside)return null
 const frames=[]
 const mode=across?(count===1?'scene-strip':'scene-row'):(count===1?'scene-half':'scene-column')
 const photoTop=across&&alternate?0:canvasHeight-rowHeight
 let cursor=0
 for(const ratio of ratios){
  if(across){
   frames.push({x:cursor,y:photoTop,w:rowHeight*ratio,h:rowHeight})
   cursor+=rowHeight*ratio
  }else{
   frames.push({x:alternate?0:canvasWidth-columnWidth,y:cursor,w:columnWidth,h:columnWidth/ratio})
   cursor+=columnWidth/ratio
  }
 }
 const x=!across&&alternate?columnWidth+50:left
 const copyWidth=across?width:canvasWidth-columnWidth-left-50
 const top=across&&alternate?rowHeight+38:52
 const copyBottom=across&&!alternate?photoTop-48:816
 const footerY=across&&!alternate?photoTop-40:834
 const titleSize=Math.min(theme.titleSize,across?56:53)
 const titleLines=lines(item.title,copyWidth-(item.presentation?.icon?titleSize*1.2:0),titleSize)
 if(titleLines>2)return null
 const titleHeight=Math.ceil(titleLines*titleSize*1.19)+12
 const slots=[slot('title',x,top,copyWidth,titleHeight,{fontSize:titleSize,lineHeight:1.19,color:theme.ink,fontWeight:700})]
 const copy=measuredText(item,theme,copyWidth,{compact:across})
 const end=stack(slots,copy,x,top+titleHeight+17,copyWidth,across?5:12)
 if(end>copyBottom)return null
 frames.forEach(({x,y,w,h},index)=>slots.push({...slot('image',x,y,w,h,{
  fit:'contain',presentationVersion:1,captionPolicy:'when-present',fontSize:20,
 }),id:'image-'+(index+1),index}))
 slots.push(slot('source',x,footerY,copyWidth,34,{fontSize:17,fontWeight:500}))
 return {type:mode,slots}
}

// Different visual treatment only when the copy fits without compression and the
// default ink/background pair is intact. User-provided palettes keep their own treatment.
function narrativeSupport(item,theme,top){
 const count=item.points.length
 if(item.paragraphs.length!==1||count<2||count>4||item.textBlocks?.length)return null
 if(theme.background!==reportTheme.background||theme.ink!==reportTheme.ink)return null
 const fontSize=Math.max(24,Math.min(28,theme.bodySize)),claimSize=fontSize+5
 const gap=24,headingHeight=212,cardHeight=298,cardWidth=(width-gap*(count-1))/count
 if(top+headingHeight+gap+cardHeight>bottom)return null
 if(lines(item.paragraphs[0],width-110,claimSize)>3||item.points.some(point=>lines(point,cardWidth-fontSize*3.6,fontSize)>4))return null
 return [
  slot('claim',left,top,width,headingHeight,{fontSize:claimSize,lineHeight:1.36,fontWeight:600,background:'#e1eaf2',padding:36,verticalAlign:'middle'}),
  ...item.points.map((_,index)=>({...slot('body',left+index*(cardWidth+gap),top+headingHeight+gap,cardWidth,cardHeight,
   {fontSize,lineHeight:1.38,background:'#f0f3f5',padding:26,verticalAlign:'middle'}),id:'support-'+(index+1),index})),
 ]
}
function containedArea(w,h,ratio){
 // When comparing placement, conservatively reserve room for a caption. Never
 // crop geospatial evidence or assume a known aspect ratio for missing assets.
 const contentHeight=Math.max(0,h-34)
 return Math.min(w,contentHeight*ratio)*Math.min(contentHeight,w/ratio)
}
export function composeReportPage(item,theme,figureCount,{geometry=[],number=0,forceStacked=false}={}){
 const media=['image','diagram','timeline','chart','table'].filter(role=>role==='image'?figureCount>0:!!item[role])
 if(media.length>2||media.length===2&&!media.includes('image'))return null
 const tableScene=forceStacked&&media.join(',')==='image,table'
 const shortRoute=media.join(',')==='image,diagram'&&item.diagram.direction!=='vertical'
  &&(item.diagram.visualApproach==='logic'||item.illustrations?.length)&&item.diagram.nodes.length<=5
 const linkedRoute=shortRoute&&figureCount<=3&&item.diagram.nodes.length===figureCount
  &&nativeFigures(item).every((figure,i)=>figure.nodeId===item.diagram.nodes[i].id)
  &&item.diagram.edges.length===figureCount-1&&item.diagram.edges.every((edge,i)=>
   edge.from===item.diagram.nodes[i].id&&edge.to===item.diagram.nodes[i+1].id)
 const scene=media.length===1&&media[0]==='image'
 const relation=media.length===1&&['diagram','timeline'].includes(media[0])
 const data=media.length===1&&['table','chart'].includes(media[0])
 if(!forceStacked&&scene&&figureCount===1){
  const proof=balancedSourcePhoto(item,theme,geometry)
  if(proof)return proof
 }
 if(!forceStacked&&scene&&figureCount<=4&&!geometry.some(image=>image?.analytical)){
  // A new illustration can be composed directly for the half-page frame.
  const target=figureCount===1&&(item.illustration||item.illustrations?.length)&&!item.figure&&!item.figures?.length&&geometry[0]?.unassigned?
   [{ratio:800/900}]:geometry
  const edge=edgeScene(item,theme,target,number)
  if(edge)return edge
 }
 if(!scene&&!shortRoute&&!relation&&!data&&!tableScene&&media.length>0)return null

 const titleSize=Math.min(theme.titleSize,units(item.title)>31?48:60)
 const titleLines=lines(item.title,width-(item.presentation?.icon?titleSize*1.2:0),titleSize)
 if(titleLines>2)return null
 const titleHeight=Math.ceil(titleLines*titleSize*1.16)+9
 const headerTop=58,lede=headerTop+titleHeight+25
 const slots=[slot('title',left,headerTop,width,titleHeight,{fontSize:titleSize,lineHeight:1.16,color:theme.ink,fontWeight:700})]
 const addImage=(x,y,w,h)=>slots.push(slot('image',x,y,w,h,{
  fit:'contain',presentationVersion:1,captionPolicy:'when-present',fontSize:20,columns:figureCount===3?3:Math.min(2,figureCount),
 }))
 let type
 const proof=geometry[0],map=scene&&!forceStacked&&figureCount===1&&proof?.analytical&&Number.isFinite(proof.ratio)&&proof.ratio>=1.65
 const mapCopy=map?measuredText(item,theme,width,{compact:true,multiColumn:true}):[]
 const mapTop=lede+mapCopy.reduce((sum,g)=>sum+g.height+8,0)+14
 const mapWins=map&&mapCopy.length&&bottom-mapTop>=340
  &&containedArea(width,bottom-mapTop,proof.ratio)>=1.18*containedArea(width-474-gutter,bottom-lede,proof.ratio)
 const pair=media.length===0&&!forceStacked?formalDecisionPairSlots(item,theme,{top:lede,left,width,bottom,W:canvasWidth,H:canvasHeight}):null
 const narrative=media.length===0?narrativeSupport(item,theme,lede+14):null
 if(pair){
  slots.push(...pair)
  type='formal-decision-pair'
 }else if(narrative){
  slots.push(...narrative)
  type='text-support'
 }else if(mapWins){
  stack(slots,mapCopy,left,lede,width,8)
  addImage(left,mapTop,width,bottom-mapTop)
  type='scene-map-wide'
 }else if(scene&&!item.paragraphs.length&&!item.points.length&&!item.textBlocks?.length){
  addImage(left,lede,width,bottom-lede)
  type='scene-wide'
 }else if(tableScene){
  const copyWidth=668
  const groups=measuredText(item,{...theme,bodySize:24},copyWidth,{compact:true})
  const body=groups.find(g=>g.role==='body')
  if(body&&item.points.length>=2&&item.points.length<=6){
   const maxLines=Math.max(...item.points.map(t=>lines(t,(copyWidth-36)/2-44,24)))
   if(maxLines<=2){body.style.columns=2;body.height=Math.ceil(Math.ceil(item.points.length/2)*(maxLines*24*1.38+12)+18)}
  }
  const photoTop=stack(slots,groups,left,lede,copyWidth,8)+12
  const dataX=left+copyWidth+gutter,dataWidth=width-copyWidth-gutter
  if(bottom-photoTop>=160){
   addImage(left,photoTop,copyWidth,bottom-photoTop)
   slots.push(slot('table',dataX,lede,dataWidth,bottom-lede,{fontSize:22,tableGrid:true,tableDensity:'compact'}))
  }else{
   // Give long analytical copy its own column. A pair of original photographs shares the opposite column with the comparison.
   slots.splice(1)
   const compactSize=22,lh=1.30
   let y=lede
   for(const group of groups){
    const values=group.role==='claim'?item.paragraphs:group.role==='body'?item.points:[item.textBlocks.find(t=>t.key===group.binding).text]
    const available=copyWidth-(group.role==='body'?52:20)
    const height=Math.ceil(values.reduce((n,t)=>n+lines(t,available,compactSize)*compactSize*lh,0)+values.length*9+10)
    y=stack(slots,[{...group,height,style:{...group.style,...(group.role==='body'?{columns:1}:{}),fontSize:compactSize,lineHeight:lh}}],left,y,copyWidth,8)
   }
   if(y>bottom+8)return null
   const title=slots[0],headerWidth=copyWidth
   title.style.fontSize=Math.min(titleSize,Math.floor(headerWidth/(units(item.title)+(item.presentation?.icon?1.2:0)+.8)))
   if(title.style.fontSize<36)return null
   title.rect.w=headerWidth/canvasWidth
   const imageHeight=176,photoY=32,dataY=photoY+imageHeight+18
   addImage(dataX,photoY,dataWidth,imageHeight)
   slots.push(slot('table',dataX,dataY,dataWidth,bottom-dataY,{fontSize:22,tableGrid:true,tableDensity:'compact'}))
  }
  type='data-side-image'
 }else if(scene&&forceStacked){
  const copyWidth=width-18
  const compactTheme={...theme,bodySize:Math.min(theme.bodySize,26)}
  const copy=measuredText(item,compactTheme,copyWidth,{compact:true,multiColumn:true})
  const end=stack(slots,copy,left,lede,width,8)
  const top=end+15
  if(bottom-top<210)return null
  addImage(left,top,width,bottom-top)
  type='scene-wide-copy'
 }else if(scene||shortRoute){
  const anchored=scene&&figureCount===1&&geometry[0]?.ratio>1.08&&!geometry[0].analytical
  const leftImage=anchored&&number%2===1
  const copyWidth=474,mediaWidth=width-copyWidth-gutter+(anchored?left:0)
  const mediaX=leftImage?0:left+copyWidth+gutter,copyX=leftImage?mediaWidth+gutter:left
  const copy=measuredText(item,theme,copyWidth,{linked:linkedRoute})
  const imageBottom=shortRoute?665:bottom
  if(copy.reduce((sum,group)=>sum+group.height+19,0)>imageBottom-lede||figureCount>4)return null
  const copyHeight=copy.reduce((sum,g)=>sum+g.height+12,0)
  const inset=scene&&copyHeight>0&&imageBottom-lede-copyHeight>160?
   Math.min(118,Math.floor((imageBottom-lede-copyHeight)*.38)):0
  stack(slots,copy,copyX,lede+inset,copyWidth,12)
  addImage(mediaX,lede,mediaWidth,imageBottom-lede)
  if(shortRoute)slots.push(slot('diagram',linkedRoute?mediaX:left,690,linkedRoute?mediaWidth:width,114,{fontSize:24}))
  type=linkedRoute?'scene-route-linked':shortRoute?'scene-route':anchored?'scene-anchored':'scene'
 }else if(relation){
  const simple=item.diagram?.nodes.length<=4&&item.diagram.visualApproach!=='illustrated'
  const copyWidth=simple?472:width
  const copy=measuredText(item,theme,copyWidth,{compact:true})
  const end=stack(slots,copy,left,lede,copyWidth,12)
  const top=simple?lede:end+20,x=simple?left+copyWidth+gutter:left
  if(end>bottom||bottom-top<300)return null
  slots.push(slot(media[0],x,top,width-(x-left),bottom-top,{fontSize:25}))
  type='relation'
 }else{
  const copy=measuredText(item,theme,width,{compact:true})
  const end=stack(slots,copy,left,lede,width,8)
  const top=end+24
  if(end>bottom||data&&bottom-top<250)return null
  if(item.table){
   const fs=item.table.rows.length>8?23:28
   const measure=measureTable(item.table,fs,width)
   if(!measure||measure.minHeight>bottom-top)return null
   slots.push(slot('table',left,top,width,bottom-top,{fontSize:fs,tableColumnWidths:measure.weights}))
  }else if(data){
   slots.push(slot('chart',left,top,width,bottom-top,{fontSize:24}))
  }
  type=data?'data':'text'
 }
 slots.push(slot('source',left,834,width,39,{fontSize:18,fontWeight:500}))
 return {type,slots}
}
