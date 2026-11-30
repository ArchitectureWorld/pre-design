import sharp from 'sharp'

const rounded=n=>Math.round(n*10000)/10000
const hex=n=>Math.round(n).toString(16).padStart(2,'0')
const rgb=value=>value.slice(1).match(/../gu).map(part=>parseInt(part,16))
const near=(a,b)=>Math.max(...rgb(a).map((v,i)=>Math.abs(v-rgb(b)[i])))<=30

// Find substantial near-uniform rectangles from actual original pixels.
// Pictures are intentionally not compared pixel-for-pixel to color blocks.
export async function detectReferencePanels(bytes){
 const {data,info:{width:w,height:h}}=await sharp(bytes,{limitInputPixels:40000000}).resize({width:240,height:240,fit:'inside'})
  .toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true})
 const size=w*h,values=new Uint16Array(size),seen=new Uint8Array(size),panels=[]
 for(let i=0;i<size;i++)values[i]=((data[i*3]>>3)<<10)+((data[i*3+1]>>3)<<5)+(data[i*3+2]>>3)
 for(let i=0;i<size;i++){
  if(seen[i])continue
  const sample=values[i],queue=[i],sum=[0,0,0]
  seen[i]=1
  let left=w,top=h,right=0,bottom=0
  for(let j=0;j<queue.length;j++){
   const a=queue[j],x=a%w,y=Math.floor(a/w)
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)
   for(let c=0;c<3;c++)sum[c]+=data[a*3+c]
   for(const n of [x>0?a-1:-1,x+1<w?a+1:-1,y>0?a-w:-1,y+1<h?a+w:-1])
    if(n>=0&&!seen[n]&&values[n]===sample){seen[n]=1;queue.push(n)}
  }
  const width=right-left+1,height=bottom-top+1,area=width*height
  if(area/size<.045||width/w<.025||height/h<.08||queue.length/area<.72)continue
  panels.push({rect:[left/w,top/h,width/w,height/h].map(rounded),color:'#'+sum.map(v=>hex(v/queue.length)).join(''),area:area/size})
 }
 return panels.sort((a,b)=>b.area-a.area).slice(0,8).map(({rect,color})=>({rect,color}))
}
function iou(a,b){
 const overlap=Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]))*
  Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]))
 return overlap/(a[2]*a[3]+b[2]*b[3]-overlap)
}
export function compareReferencePanels(source,layout,canvas){
 const paint=[...(layout.colorPanels??[]).map(({rect:r,color})=>({rect:[r.x,r.y,r.w,r.h],color}))]
 for(const match of (layout.prototypeSvg??'').matchAll(/<rect\s[^>]*>/giu)){
  const attrs=Object.fromEntries([...match[0].matchAll(/\b(x|y|width|height|fill)="([^"]+)"/gu)].map(([,key,value])=>[key,value]))
  if(!/^#[0-9a-f]{6}$/i.test(attrs.fill??''))continue
  const rect=[Number(attrs.x??0)/canvas.width,Number(attrs.y??0)/canvas.height,Number(attrs.width)/canvas.width,Number(attrs.height)/canvas.height]
  if(!rect.every(Number.isFinite)||rect[2]<=0||rect[3]<=0)continue
  paint.push({rect,color:attrs.fill})
 }
 const missing=source.filter(panel=>!paint.some(shape=>near(panel.color,shape.color)&&iou(panel.rect,shape.rect)>=.80))
 return {sourceCount:source.length,missing}
}

const intersection=(a,b)=>Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]))*
 Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]))
const area=r=>r[2]*r[3]

function intersectRect(a,b){
 const x=Math.max(a[0],b[0]),y=Math.max(a[1],b[1])
 const w=Math.min(a[0]+a[2],b[0]+b[2])-x,h=Math.min(a[1]+a[3],b[1]+b[3])-y
 return w>0&&h>0?[x,y,w,h]:null
}
function snapBorders([x,y,w,h]){
 const left=x<.017?0:x,top=y<.017?0:y
 const right=x+w>.983?1:x+w,bottom=y+h>.983?1:y+h
 return [left,top,right-left,bottom-top].map(rounded)
}
export async function referenceSurfaceWitness(bytes,source,panels){
 const {data,info:{width,height}}=await sharp(bytes).resize({width:280,height:280,fit:'inside'}).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true})
 const sample=([x,y,w,h])=>{
  const pixels=[]
  for(let r=0;r<24;r++)for(let c=0;c<24;c++){
   const left=Math.min(width-1,Math.floor((x+(c+.5)*w/24)*width)),top=Math.min(height-1,Math.floor((y+(r+.5)*h/24)*height))
   const i=3*(top*width+left);pixels.push([data[i],data[i+1],data[i+2]])
  }
  return pixels
 }
 const sameColor=(a,b,threshold)=>a.every((v,i)=>Math.abs(v-b[i])<=threshold)
 const photos=source.elements.filter(el=>el.kind==='image').map(el=>el.rect)
 const decorate=panel=>{
  const color=rgb(panel.color),rect=snapBorders(panel.rect)
  const overlap=photos.some(photo=>{
   const region=intersectRect(rect,photo)
   if(!region||area(region)<Math.min(area(rect),area(photo))*.055)return false
   const pixels=sample(region)
   return pixels.filter(p=>sameColor(p,color,26)).length/pixels.length>=.68
  })
  return {rect,color:panel.color,placement:overlap?'over-image':'background'}
 }
 const output=panels.filter(panel=>area(panel.rect)<.94).map(decorate)
 for(const candidate of source.elements.filter(el=>el.kind==='panel'&&area(el.rect)>=.015)){
  if(output.some(panel=>intersection(panel.rect,candidate.rect)>.64*Math.min(area(panel.rect),area(candidate.rect))))continue
  const pixels=sample(candidate.rect),hist=new Map()
  for(const p of pixels){
   const key=p.map(v=>Math.round(v/24)).join(',')
   const bucket=hist.get(key)??[];bucket.push(p);hist.set(key,bucket)
  }
  const peak=[...hist.values()].sort((a,b)=>b.length-a.length)[0]?.[0]
  if(!peak)continue
  const similar=pixels.filter(p=>sameColor(p,peak,19))
  const matches=similar.length/pixels.length
  if(matches<.59||output.length>=8)continue
  const color='#'+[0,1,2].map(i=>hex(similar.reduce((sum,p)=>sum+p[i],0)/similar.length)).join('')
  // A virtual full-page white plane belongs behind the pictures.
  output.push(decorate({rect:candidate.rect,color}))
 }
 return output
}

export function retainMeasuredSurfaces(plan,source,panels,rules=[],witness,anchors={}){
 const originalImages=source.elements.filter(e=>e.kind==='image')
 const authoredImages=plan.elements.filter(e=>e.kind==='image')
 const duplicated=authoredImages.some((image,i)=>authoredImages.some((other,j)=>i<j&&iou(image.rect,other.rect)>.78))
 const images=duplicated||authoredImages.length!==originalImages.length?originalImages:authoredImages
 const intersectsPhoto=rect=>images.some(photo=>intersection(photo.rect,rect)>Math.min(area(rect),area(photo.rect))*.08)
 const surfaces=(witness??panels.filter(panel=>area(panel.rect)<.94).map(panel=>({
  ...panel,placement:intersectsPhoto(panel.rect)?'over-image':'background',
 }))).map(panel=>({kind:'panel',...panel}))
 const base=panels.find(panel=>area(panel.rect)>=.94)?.color??plan.background
 const retained=plan.elements.filter(el=>el.kind!=='image'&&(el.kind!=='panel'||
  !surfaces.some(panel=>intersection(panel.rect,el.rect)>.55*Math.min(area(panel.rect),area(el.rect)))&&
  !(area(el.rect)>=.045&&intersectsPhoto(el.rect))))
 const realImages=images.filter(image=>!surfaces.some(panel=>panel.placement==='over-image'&&intersection(panel.rect,image.rect)>.70*area(image.rect)))
 // Photo placeholders meet a shared measured color boundary when the
 // source's two regions sit side by side on the same vertical band.
 const aligned=realImages.map(image=>{
  const [x,y,w,h]=image.rect
  const adjacent=surfaces.find(({rect:[px,py,,ph]})=>px>=x+w&&px-(x+w)<.055&&Math.abs(py-y)<.035&&Math.abs(py+ph-y-h)<.04)
  return adjacent?{...image,rect:[x,y,rounded(adjacent.rect[0]-x),h]}:image
 })
 const originalText=source.elements.map((element,i)=>({element,anchor:anchors[i+1]})).filter(({element})=>element.kind!=='panel'&&element.kind!=='image')
 let textIndex=0
 const elements=retained.map(e=>{
  if(e.kind==='panel')return e
  const {element:original,anchor}=originalText[textIndex++]??{}
  if(!original||original.kind!==e.kind)return e
  const size=original.size&&(!e.size||Math.abs(e.size-original.size)/original.size>.18)?original.size:e.size
  let rect=e.kind==='title'&&Math.max(...e.rect.map((v,i)=>Math.abs(v-original.rect[i])))>.065?original.rect:e.rect
  if(anchor&&e.kind==='title'&&(e.align??'left')==='left'){
   const [x,y,w,h]=rect
   if(anchor.x-x>.014&&anchor.x-x<=.12&&anchor.y-y>=-.035&&anchor.y-y<.12)
    rect=[anchor.x,anchor.y,Math.min(w,1-anchor.x),Math.min(h,1-anchor.y)]
  }
  return {...e,...(size?{size}:{}),rect}
 })
 return {...plan,background:base,elements:[...elements,...surfaces,...(realImages.length?aligned:images)],sourceRules:rules}
}
