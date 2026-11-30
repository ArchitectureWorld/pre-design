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

function nodeText(label){
 const lines=['']
 for(const char of label.replace(/\s+/g,' ')){
  const last=lines.length-1
  if(lines[last]&&textWidth(lines[last])+charWidth(char)>280)lines.push(char)
  else lines[last]+=char
 }
 return lines
}

export async function createLogicGraphic(diagram,theme=mediaTheme(),sceneGrid){
 const nodeLines=new Map(diagram.nodes.map(node=>[node.id,nodeText(node.label)]))
 const vertical=diagram.direction==='vertical'
 const nodeWidth=node=>Math.max(160,Math.max(...nodeLines.get(node.id).map(textWidth))+44)
 const widest=Math.max(...diagram.nodes.map(nodeWidth))
 const step=sceneGrid&&(sceneGrid.width+sceneGrid.gap)/diagram.nodes.length
 const aligned=step&&step-sceneGrid.gap-widest>=24
 const side=aligned?(step-sceneGrid.gap-widest)/2:20
 const layout=await elk.layout({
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
  edges:diagram.edges.map(({from,to})=>({id:`${from}:${to}`,sources:[`${from}-out`],targets:[`${to}-in`]})),
 })
 if(!layout.width||!layout.height||(layout.edges??[]).length!==diagram.edges.length||(layout.edges??[]).some(edge=>!edge.sections?.length)){
  throw Object.assign(new Error('流程图布局未覆盖全部连线，请核对流程节点。'),{statusCode:409,code:'WORKFLOW_LOGIC_LAYOUT_INCOMPLETE'})
 }
 const targets=new Set(diagram.edges.map(edge=>edge.to))
 const edges=(layout.edges??[]).flatMap(edge=>edge.sections.map(section=>{
  const d=[section.startPoint,...(section.bendPoints??[]),section.endPoint].map(point).join(' L')
  return `<path data-relation="${escape(edge.id)}" d="M${d}" marker-end="url(#arrow)"/>`
 })).join('')
 const nodes=layout.children.map(node=>{
  const root=!targets.has(node.id),lines=nodeLines.get(node.id),x=node.x+node.width/2,y=node.y+node.height/2
  const labels=lines.map((line,i)=>`<text x="${x}" y="${y+(i-(lines.length-1)/2)*lineHeight}" dominant-baseline="central">${escape(line)}</text>`).join('')
  return `<g><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" fill="${root?theme.accentSurface:theme.surface}" stroke="${root?theme.route:theme.secondaryRoute}" stroke-width="1.5"/>${labels}</g>`
 }).join('')
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" role="img" font-family="${theme.font}, Microsoft YaHei, sans-serif"><title>${escape(diagram.title??'流程图')}</title><defs><marker id="arrow" viewBox="0 0 10 10" markerWidth="8" markerHeight="8" refX="9" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10Z" fill="${theme.route}"/></marker></defs><g stroke="${theme.route}" stroke-width="2.1" fill="none" stroke-linejoin="round">${edges}</g><g font-size="${fontSize}" font-weight="600" fill="${theme.nodeInk}" text-anchor="middle">${nodes}</g></svg>`
 return {
  presentation:'elk-logic-diagram-v1',
  engine:'elkjs',
  theme,
  dataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'),
  sha256:createHash('sha256').update(svg).digest('hex'),
 }
}
