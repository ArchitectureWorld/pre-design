import sharp from 'sharp'

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const round=n=>Math.round(n*1000)/1000
const rgb=color=>color.slice(1).match(/../gu).map(n=>parseInt(n,16))
const distance=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])))
const average=colors=>[0,1,2].map(c=>colors.reduce((n,a)=>n+a[c],0)/colors.length)
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]
const luminance=([r,g,b])=>.2126*r+.7152*g+.0722*b
function spans(length,on){
 const result=[]
 let start=-1
 for(let pos=0;pos<=length;pos++){
  if(pos<length&&on(pos)){if(start<0)start=pos}
  else if(start>=0){result.push([start,pos]);start=-1}
 }
 return result
}

export async function sourceTextOptics(bytes,plan,surfaces=[]){
 const {data,info:{width,height}}=await sharp(bytes,{limitInputPixels:40000000}).resize({width:1500,height:1500,fit:'inside',withoutEnlargement:true})
  .toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true})
 const pixel=(x,y)=>{const i=3*(y*width+x);return [data[i],data[i+1],data[i+2]]}
 const text={},anchors={}
 for(const [index,element] of plan.elements.entries()){
  if(!element.size||element.kind==='image'||element.kind==='panel')continue
  const [left,top,w,h]=element.rect,foreground=rgb(element.color??plan.ink)
  const panel=surfaces.find(({rect:[px,py,pw,ph],color})=>left+w/2>=px&&left+w/2<=px+pw&&top+h/2>=py&&top+h/2<=py+ph&&distance(rgb(color),foreground)>=106)
  const l=panel?Math.max(left,panel.rect[0]+.008):left
  const x=Math.floor(l*width),y=Math.floor(top*height),cols=Math.min(width-x,Math.round((left+w-l)*width)),rows=Math.min(height-y,Math.round(h*height))
  const em=element.size*height/1000
  if(cols<20||rows<6||em<8)continue
  const corners=[pixel(x,y),pixel(x+cols-1,y),pixel(x,y+rows-1),pixel(x+cols-1,y+rows-1)]
  const backdrop=panel?rgb(panel.color):average(corners)
  // Optical spacing is measured only on a locally uniform surface. Photos
  // and severely downsampled labels do not yield trustworthy letter metrics.
  if((!panel&&corners.some(color=>distance(color,backdrop)>32))||distance(backdrop,foreground)<90)continue
  const line=new Uint16Array(rows),mask=new Uint8Array(rows*cols)
  for(let cy=0;cy<rows;cy++)for(let cx=0;cx<cols;cx++){
   const sample=pixel(x+cx,y+cy)
   if(distance(sample,foreground)<48&&distance(sample,backdrop)>66){mask[cy*cols+cx]=1;line[cy]++}
  }
  const gaps=[]
  for(const [start,end] of spans(rows,row=>line[row]>=2)){
   if(end-start<em*.35||end-start>em*1.35)continue
   const glyphs=spans(cols,col=>{
    for(let row=start;row<end;row++)if(mask[row*cols+col])return true
    return false
   })
   if(glyphs.length<5)continue
   if(element.kind==='title'&&(glyphs.at(-1)[1]-glyphs[0][0])>=em*1.55){
    const leftMost=round((x+glyphs[0][0])/width),topMost=round((y+start-em*.16)/height)
    const prior=anchors[index+1]
    if(!prior||topMost<prior.y)anchors[index+1]={x:leftMost,y:clamp(topMost,0,1)}
   }
   for(let i=1;i<glyphs.length;i++){
    const gap=(glyphs[i][0]-glyphs[i-1][1])/em
    if(gap>=.025&&gap<=.28)gaps.push(gap)
   }
  }
  if(gaps.length>=4){
   const opticalGap=median(gaps)
   // The original font is unavailable. Estimate extra tracking relative to
   // ordinary sans side bearings; retain the observed optical gap as evidence.
   text[index+1]={opticalGap:round(opticalGap),tracking:round(clamp(opticalGap-.095,-.025,.16)),samples:gaps.length}
  }
 }
 // Fine rules are easily lost by the coarse color-panel detector. Detect
 // straight strokes only where both sides are the same light substrate.
 const rules=[]
 const scan=(cross,along,at,vertical)=>{
  const flank=Math.max(3,Math.round(cross*.004))
  for(let i=flank;i<cross-flank;i++){
   const labeled=spans(along,j=>{
    const v=at(i,j),a=at(i-flank,j),b=at(i+flank,j),light=Math.min(luminance(a),luminance(b))
    return light>204&&distance(a,b)<18&&light-luminance(v)>23
   })
   for(const [start,end] of labeled){
    if((end-start)/along<.15||(end-start)/along>.82)continue
    const sampled=at(i,Math.floor((start+end)/2))
    if(rules.some(({vertical:dir,position})=>dir===vertical&&Math.abs(position-i)<=3))continue
    const pos=i/cross,t=start/along,length=(end-start)/along,stroke=Math.min(.003,2/cross)
    rules.push({vertical,position:i,rect:vertical?[pos,t,stroke,length]:[t,pos,length,stroke],
     color:'#'+sampled.map(n=>n.toString(16).padStart(2,'0')).join('')})
   }
  }
 }
 scan(width,height,pixel,true)
 scan(height,width,(y,x)=>pixel(x,y),false)
 return {text,anchors,rules:rules.slice(0,18).map(({rect,color})=>({rect:rect.map(n=>Math.round(n*100000)/100000),color}))}
}
