import {createHash} from 'node:crypto'
import {extname} from 'node:path'
import {openVerifiedMaterial} from '../material-storage.mjs'
import {fail,nativeFigures,nativeFigureSchema,nativeFiguresSchema} from './contract.mjs'
import {acceptEmbeddedFigure,figureAssetKey} from './figure-source.mjs'
import {acquirePresentationWebFigure,prepareRasterFigure,prepareStaticSvg} from './presentation-image-sources.mjs'

const MAX_IMAGE_BYTES=16*1024*1024
const MAX_REGISTERED_RASTER_BYTES=32*1024*1024
const MAX_RASTER_PIXELS=40_000_000
const rasterExt={'.png':'png','.jpeg':'jpeg','.jpg':'jpeg','.webp':'webp'}

async function originalFigure(f,workspace){
 const suffix=extname(f?.filename??'').toLowerCase()
 const format=rasterExt[suffix]
 const registeredRaster=format&&f?.image?.format===format&&Number.isSafeInteger(f.image.width)&&f.image.width>0&&
  Number.isSafeInteger(f.image.height)&&f.image.height>0&&f.image.width*f.image.height<=MAX_RASTER_PIXELS
 const maxBytes=registeredRaster?MAX_REGISTERED_RASTER_BYTES:MAX_IMAGE_BYTES
 if(!f||!Number.isSafeInteger(f.bytes)||f.bytes<=0||f.bytes>maxBytes||!(format||suffix==='.svg'))
  throw fail('页脚本图片不存在、未核验或超过对应原件容量，未生成页面。',409)
 const handle=await openVerifiedMaterial(workspace,f)
 let input
 try{
  const chunks=[]
  let bytes=0
  for await(const chunk of handle.createReadStream({start:0,autoClose:false})){
   bytes+=chunk.length
   if(bytes>maxBytes||bytes>f.bytes)throw fail('图片大小与核验记录不符或超过上限。',413)
   chunks.push(chunk)
  }
  input=Buffer.concat(chunks)
  if(input.length!==f.bytes||createHash('sha256').update(input).digest('hex')!==f.sha256)throw fail('图片读取期间原件发生变化。',409)
 }finally{await handle.close()}
 const a=suffix==='.svg'?prepareStaticSvg(input):await prepareRasterFigure(input,format,f.bytes>MAX_IMAGE_BYTES?f.image:undefined)
 return {...a,source:'project',materialId:f.id,sourceHash:f.sha256,provenance:{source:'project',materialId:f.id,sourceHash:f.sha256}}
}

export function createLayoutAssetResolver(db){
 return async(pages,project,connection=db,options={})=>{
  const cache=new Map(),out=[]
  for(const page of pages){
   options.signal?.throwIfAborted()
   const figures=nativeFigures(page.item).filter(figure=>!figure.generated)
   if(page.item.figure!==undefined)nativeFigureSchema.parse(page.item.figure)
   if(page.item.figures!==undefined)nativeFiguresSchema.parse(page.item.figures)
   if(!figures.length){out.push(page);continue}
   const images=[]
   for(const figure of figures){
    const key=figureAssetKey(figure)
    let image=cache.get(key)
    if(!image){
     if(figure.source==='web'){
      const saved=page.nativeAssets?.images?.find(a=>a.source==='web'&&a.materialId===key&&a.provenance?.source==='web'&&acceptEmbeddedFigure(a))
      image=saved??{...await acquirePresentationWebFigure(figure,{signal:options.signal}),materialId:key}
     }else{
      const {rows:[file]}=await connection.query('SELECT * FROM materials WHERE project_id=$1 AND id=$2',[project.id,figure.materialId])
      image=await originalFigure(file,project.workspace)
     }
     cache.set(key,image)
    }
    images.push(image)
   }
   out.push({...page,nativeAssets:{...page.nativeAssets,images,...(images.length===1?{image:images[0]}:{})}})
  }
  return out
 }
}
