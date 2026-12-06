import {extname} from 'node:path'
const LEGACY_MAX=10*1024*1024
export const VERIFIED_RASTER_MAX=32*1024*1024
const raster=/^\.(?:jpe?g|png|webp)$/iu
// Treat file identification and content understanding as separate operations.
// Keep small-file behavior; serialize the additional larger full validations.
export function createBinaryRasterIndexer(inspect,{maxLargePending=4}={}){
 let tail=Promise.resolve(),pending=0
 const decoded=async(stored,name)=>{
  try{return await inspect(stored.path,name)}catch{return null}
 }
 return async(stored,name)=>{
  if(!raster.test(extname(name))||!Number.isSafeInteger(stored?.bytes)||stored.bytes<1||stored.bytes>VERIFIED_RASTER_MAX)return null
  if(stored.bytes<=LEGACY_MAX)return decoded(stored,name)
  if(pending>=maxLargePending)throw Object.assign(new Error('高清图像正在校验，请稍后重试上传。'),{statusCode:503,code:'MATERIAL_RASTER_QUEUE_BUSY'})
  pending++
  const step=tail.then(()=>decoded(stored,name)).finally(()=>{pending--})
  tail=step.catch(()=>{})
  return step
 }
}
