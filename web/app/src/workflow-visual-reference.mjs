import {resolveBrowserExecutable} from '../../../src/report/browser-executable.ts'
import {layoutDiagram} from './layout-library/composition-render.mjs'
import {mediaTheme} from './workflow-visual-theme.mjs'

export const GRAPHIC_CANVAS={width:1280,height:800}

export async function renderGraphicReference(item,kind,scene,{theme=mediaTheme(),signal}={}){
 signal?.throwIfAborted()
 const diagram=kind==='diagram'?item.diagram:{
  direction:'horizontal',
  nodes:item.timeline.events.map((event,index)=>({id:String(index),label:event.label,description:event.description})),
  edges:item.timeline.events.slice(1).map((_,index)=>({from:String(index),to:String(index+1)})),
 }
 const graph=layoutDiagram(diagram,{clearance:2.5,maxNodeHeight:scene?34:23,ranked:true})
 const {chromium}=await import('playwright-core')
 const browser=await chromium.launch({
  executablePath:resolveBrowserExecutable(),headless:true,
  chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1',
  args:['--disable-background-networking','--disable-extensions','--no-first-run'],
 })
 const abort=()=>{void browser.close().catch(()=>{})}
 signal?.addEventListener('abort',abort,{once:true})
 try{
  signal?.throwIfAborted()
  const page=await browser.newPage()
  const data=await page.evaluate(async ({nodes,edges,width,height,scene,theme})=>{
   const canvas=document.createElement('canvas')
   canvas.width=width
   canvas.height=height
   const ctx=canvas.getContext('2d')
   const illustrated=!!scene?.dataUrl
   const innerWidth=.9*width,innerHeight=(illustrated ? .46 : .82)*height
   const x=position=>.05*width+position*innerWidth/100
   const y=position=>(illustrated ? .50 : .09)*height+position*innerHeight/100
   const ink=theme.route
   ctx.fillStyle=theme.background
   ctx.fillRect(0,0,width,height)
   if(scene?.dataUrl){
    const image=new Image()
    image.src=scene.dataUrl
    await image.decode()
    const frameWidth=width*.9,frameHeight=height*.45
    const scale=Math.max(frameWidth/image.width,frameHeight/image.height)
    const sourceWidth=frameWidth/scale,sourceHeight=frameHeight/scale
    ctx.drawImage(image,(image.width-sourceWidth)/2,(image.height-sourceHeight)/2,
     sourceWidth,sourceHeight,width*.05,height*.04,frameWidth,frameHeight)
   }
   ctx.strokeStyle=ink
   ctx.fillStyle=ink
   ctx.lineWidth=5
   ctx.lineJoin='round'
   const splitRoutes=edges.length>=5
   for(const {path,label} of edges){
    const secondary=splitRoutes&&/后勤|作业|物料|搬运|供料/.test(label??'')
    const avoidance=/避让/.test(label??'')
    const pending=avoidance||splitRoutes&&/待验|待定|拟议|拟比较|约束|非路线/.test(label??'')
    const lineColor=secondary||avoidance?theme.secondaryRoute:ink
    ctx.beginPath()
    ctx.moveTo(x(path[0].x),y(path[0].y))
    for(const point of path.slice(1))ctx.lineTo(x(point.x),y(point.y))
    ctx.strokeStyle=lineColor
    ctx.fillStyle=lineColor
    ctx.setLineDash(pending?[17,10]:[])
    ctx.stroke()
    ctx.setLineDash([])
    const end=path.at(-1),before=path.at(-2)
    const ax=x(end.x),ay=y(end.y)
    const angle=Math.atan2(ay-y(before.y),ax-x(before.x))
    ctx.beginPath()
    ctx.moveTo(ax,ay)
    ctx.lineTo(ax-23*Math.cos(angle-.5),ay-23*Math.sin(angle-.5))
    ctx.lineTo(ax-23*Math.cos(angle+.5),ay-23*Math.sin(angle+.5))
    ctx.fill()
    if(avoidance){
     const segments=path.slice(1).map((point,index)=>[path[index],point]).filter(([a,b])=>a.y===b.y)
     segments.sort(([a,b],[c,d])=>Math.abs(d.x-c.x)-Math.abs(b.x-a.x))
     const longest=segments[0]
     if(longest&&Math.abs(x(longest[0].x)-x(longest[1].x))>=52){
      ctx.font=`bold 22px "${theme.font}",sans-serif`
      ctx.textAlign='center'
      ctx.textBaseline='bottom'
      ctx.fillText('避让',x((longest[0].x+longest[1].x)/2),y(longest[0].y)-8)
     }
    }
   }

   function wrap(text,maxWidth){
    const lines=['']
    for(const character of text){
     const last=lines.length-1
     if(character==='\n')lines.push('')
     else if(lines[last]&&ctx.measureText(lines[last]+character).width>maxWidth)lines.push(character)
     else lines[last]+=character
    }
    return lines
   }

   ctx.textAlign='center'
   ctx.textBaseline='middle'
   ctx.strokeStyle=ink
   for(const node of nodes){
    const boxWidth=node.w*innerWidth/100,boxHeight=node.h*innerHeight/100
    ctx.fillStyle=scene?theme.surface:theme.accentSurface
    ctx.beginPath()
    ctx.roundRect(x(node.x)-boxWidth/2,y(node.y)-boxHeight/2,boxWidth,boxHeight,14)
    ctx.fill()
    ctx.stroke()
    const text=node.description?`${node.label}\n${node.description}`:node.label
    let size=24,lines
    while(size>=8){
     ctx.font=`bold ${size}px "${theme.font}",sans-serif`
     lines=wrap(text,boxWidth-20)
     if(lines.length*size*1.28<=boxHeight-16)break
     size--
    }
    if(size<8)throw new Error('图块文字超出作图空间')
    ctx.fillStyle=theme.nodeInk
    lines.forEach((line,index)=>ctx.fillText(line,x(node.x),y(node.y)+(index-(lines.length-1)/2)*size*1.28))
   }
   return canvas.toDataURL('image/png').split(',')[1]
  },{...graph,...GRAPHIC_CANVAS,scene,theme})
  return Buffer.from(data,'base64')
 }finally{
  signal?.removeEventListener('abort',abort)
  await browser.close().catch(error=>{if(!signal?.aborted)throw error})
 }
}
