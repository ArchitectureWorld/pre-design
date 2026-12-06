import {createHash} from 'node:crypto'
import ELK from 'elkjs/lib/elk.bundled.js'
import {mediaTheme} from './workflow-visual-theme.mjs'

const elk=new ELK()
const fontSize=24
const lineHeight=31
const escape=value=>String(value??'').replace(/[<>&"']/g,char=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'})[char])
const charWidth=char=>/[\u0020-\u007e]/u.test(char)?fontSize*.72:fontSize
const textWidth=text=>Array.from(text).reduce((width,char)=>width+charWidth(char),0)
const point=({x,y})=>`${x},${y}`

// Group numeric quantities, dates and attached units before visual line breaks.
const nodeParts=/\p{Nd}{4}年(?:\p{Nd}{1,2}月(?:\p{Nd}{1,2}日)?)?|[+−-]?\p{Nd}(?:\p{Nd}|[.,，．]\p{Nd})*(?:[–—~～/-][+−-]?\p{Nd}(?:\p{Nd}|[.,，．]\p{Nd})*)*(?: ?(?:℃|°[CF]|[%％㎡㎥]|平方(?:千米|公里|米)|立方米|[年月日米亩吨秒分度]|(?:km|mm|cm|m|kg|t|ha)(?:[²³23]|\/s)?)(?![A-Za-z]))?|[\s\S]/gu
function nodeText(label,preserveNumbers){
 const lines=['']
 const normalized=label.replace(/\s+/g,' ')
 for(const char of preserveNumbers?normalized.match(nodeParts)??[]:normalized){
  const measured=textWidth(char)
  if(preserveNumbers&&measured>352)throw Object.assign(new Error('图谱内的连续数值超出版式宽度。'),{statusCode:409,code:'WORKFLOW_LOGIC_NUMBER_UNFIT'})
  const last=lines.length-1
  if(lines[last]&&textWidth(lines[last])+measured>280)lines.push(char)
  else lines[last]+=char
 }
 return lines
}

export function logicCanvasFit(nativeLayout){
 const manual=nativeLayout?.manual
 const emptyTheme=manual&&Object.keys(manual).length===1&&manual.theme&&!Array.isArray(manual.theme)
  &&typeof manual.theme==='object'&&Object.keys(manual.theme).length===0
 if(nativeLayout?.platformReportLayout!=='relation'||(manual&&!emptyTheme))return
 const slots=nativeLayout.layout?.slots
 if(!Array.isArray(slots))return
 const diagrams=slots.filter(s=>s.role==='diagram')
 if(diagrams.length!==1)return
 const r=diagrams[0].rect,c=nativeLayout.canvas
 const width=c?.width*r?.w,height=c?.height*r?.h
 return width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height)
  ?{width,height,allowDirectionChange:true}:undefined
}

export async function createLogicGraphic(diagram,theme=mediaTheme(),sceneGrid,fit,{edgeLabels=false,preserveNumbers=false}={}){
 const relationLabels=new Map(edgeLabels?diagram.edges.filter(e=>typeof e.label==='string'&&e.label.trim()).map(e=>[e.from+':'+e.to,e.label.trim()]):[])
 const labelFont=18
 const nodeLines=new Map(diagram.nodes.map(node=>[node.id,nodeText(node.label,preserveNumbers)]))
 const nodeWidth=node=>Math.max(160,Math.max(...nodeLines.get(node.id).map(textWidth))+44)
 const widest=Math.max(...diagram.nodes.map(nodeWidth))
 const step=sceneGrid&&(sceneGrid.width+sceneGrid.gap)/diagram.nodes.length
 const aligned=step&&step-sceneGrid.gap-widest>=24
 const side=aligned?(step-sceneGrid.gap-widest)/2:20
 const makeLayout=vertical=>elk.layout({
  id:'diagram',
  layoutOptions:{
   'elk.algorithm':'layered',
   'elk.direction':vertical?'DOWN':'RIGHT',
   'elk.edgeRouting':'ORTHOGONAL',
   'elk.spacing.nodeNode':'25',
   'elk.layered.spacing.nodeNodeBetweenLayers':String(aligned?step-widest:42),
   'elk.layered.spacing.edgeNodeBetweenLayers':'13',
   'elk.layered.considerModelOrder.strategy':'NODES_AND_EDGES',
   'elk.padding':'[top=16,left='+side+',bottom=16,right='+side+']',
  },
  children:diagram.nodes.map(node=>{
   const lines=nodeLines.get(node.id)
   return {
    id:node.id,
    width:aligned?widest:nodeWidth(node),
    height:Math.max(64,lines.length*lineHeight+20),
    layoutOptions:{'elk.portConstraints':'FIXED_SIDE'},
    ports:[
     {id:`${node.id}-in`,layoutOptions:{'elk.port.side':vertical?'NORTH':'WEST'}},
     {id:`${node.id}-out`,layoutOptions:{'elk.port.side':vertical?'SOUTH':'EAST'}},
    ],
   }
  }),
  edges:diagram.edges.map(({from,to})=>{
   const id=from+':'+to,label=relationLabels.get(id);
   return {id,sources:[from+'-out'],targets:[to+'-in'],
    ...(label?{labels:[{id:'label-'+id,text:label,width:Math.ceil(textWidth(label)*labelFont/fontSize)+14,height:28,
     layoutOptions:{'elk.edgeLabels.placement':'CENTER'}}]}:{})}
  }),
 })
 const valid=layout=>layout.width>0&&layout.height>0
  &&(layout.edges??[]).length===diagram.edges.length
  &&(layout.edges??[]).every(edge=>edge.sections?.length)
 const vertical=diagram.direction==='vertical'
 let layout=await makeLayout(vertical)
 if(!valid(layout)){
  throw Object.assign(new Error('流程图布局未覆盖全部连线，请核对流程节点。'),{statusCode:409,code:'WORKFLOW_LOGIC_LAYOUT_INCOMPLETE'})
 }
 // Only explicitly flexible, non-scene diagrams may rotate. Use the actual
 // letterboxed print scale, not the rectangle area, to compare candidates.
 if(!sceneGrid&&fit?.allowDirectionChange===true&&Number.isFinite(fit.width)
  &&Number.isFinite(fit.height)&&fit.width>0&&fit.height>0
  &&Math.abs(Math.log((fit.width/fit.height)/(layout.width/layout.height)))>=Math.log(1.5)){
  const scale=l=>Math.min(fit.width/l.width,fit.height/l.height)
  const candidate=await makeLayout(!vertical).catch(()=>null)
  if(candidate&&valid(candidate)&&scale(candidate)>scale(layout)*1.15)layout=candidate
 }
 const targets=new Set(diagram.edges.map(edge=>edge.to))
 const edges=(layout.edges??[]).flatMap(edge=>edge.sections.map(section=>{
  const d=[section.startPoint,...(section.bendPoints??[]),section.endPoint].map(point).join(' L')
  return `<path data-relation="${escape(edge.id)}" d="M${d}" marker-end="url(#arrow)"/>`
 })).join('')
 const rect=(x,y,width,height)=>({x,y,width,height})
 const overlaps=(a,b)=>Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>.1
  && Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>.1
 const labelBounds=[]
 const annotations=(layout.edges??[]).flatMap(edge=>{
  const label=relationLabels.get(edge.id);
  if(!label)return [];
  const l=edge.labels?.[0];
  if(!l||![l.x,l.y,l.width,l.height].every(Number.isFinite)||l.x<0||l.y<0||
     l.x+l.width>layout.width+.1||l.y+l.height>layout.height+.1||
     [...layout.children,...labelBounds].some(box=>overlaps(box,l)))
   throw Object.assign(new Error('关系说明与节点或图框重叠，请调整图稿后再试。'),{code:'WORKFLOW_LOGIC_LABEL_UNFIT',statusCode:409})
  labelBounds.push(rect(l.x,l.y,l.width,l.height));
  return [`<g data-relation-label="${escape(edge.id)}"><rect x="${l.x}" y="${l.y}" width="${l.width}" height="${l.height}" rx="4" fill="${theme.surface}"/><text x="${l.x+l.width/2}" y="${l.y+l.height/2}" dominant-baseline="central" text-anchor="middle" font-size="${labelFont}" fill="${theme.nodeInk}">${escape(label)}</text></g>`]
 }).join('')
 const nodes=layout.children.map(node=>{
  const root=!targets.has(node.id),lines=nodeLines.get(node.id),x=node.x+node.width/2,y=node.y+node.height/2
  const labels=lines.map((line,i)=>`<text x="${x}" y="${y+(i-(lines.length-1)/2)*lineHeight}" dominant-baseline="central">${escape(line)}</text>`).join('')
  return `<g><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" fill="${root?theme.accentSurface:theme.surface}" stroke="${root?theme.route:theme.secondaryRoute}" stroke-width="1.5"/>${labels}</g>`
 }).join('')
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" role="img" font-family="${theme.font}, Microsoft YaHei, sans-serif"><title>${escape(diagram.title??'流程图')}</title><defs><marker id="arrow" viewBox="0 0 10 10" markerWidth="8" markerHeight="8" refX="9" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10Z" fill="${theme.route}"/></marker></defs><g stroke="${theme.route}" stroke-width="2.1" fill="none" stroke-linejoin="round">${edges}</g><g font-size="${fontSize}" font-weight="600" fill="${theme.nodeInk}" text-anchor="middle">${nodes}</g>${annotations}</svg>`
 return {
  presentation:'elk-logic-diagram-v1',
  engine:'elkjs',
  theme,
  dataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'),
  sha256:createHash('sha256').update(svg).digest('hex'),
 }
}
