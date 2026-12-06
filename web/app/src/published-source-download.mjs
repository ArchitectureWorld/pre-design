// Original asset links live in the authenticated parent UI, not user-controlled report HTML.
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const shaPattern=/^[0-9a-f]{64}$/
const maxBytes=20*1024*1024
function figureURL(project,id){
 return idPattern.test(project??'')&&idPattern.test(id??'')?'/api/projects/'+project+'/materials/'+id:null
}
export function projectFigureDownloads(project,page,materials){
 if(!idPattern.test(project??'')||!Array.isArray(materials))return []
 const refs=new Set([page?.item?.figure,...(Array.isArray(page?.item?.figures)?page.item.figures:[])].map(f=>f?.materialId).filter(Boolean))
 const found=new Map()
 for(const asset of [...(Array.isArray(page?.nativeAssets?.images)?page.nativeAssets.images:[]),page?.nativeAssets?.image]){
  const id=asset?.materialId, url=figureURL(project,id), proof=asset?.provenance
  if(!url||!refs.has(id)||asset.source!=='project'||asset.format!=='raster'||proof?.source!=='project'||proof.materialId!==id||
      !shaPattern.test(asset.sourceHash??'')||proof.sourceHash!==asset.sourceHash)continue
  const material=materials.find(v=>v.id===id&&v.image&&['jpeg','png','webp'].includes(v.image.format)&&Number.isInteger(v.image.width)&&v.image.width>0&&Number.isInteger(v.image.height)&&v.image.height>0&&v.sha256===asset.sourceHash)
  const size=material?.bytes
  if(!Number.isSafeInteger(size)||size<1||size>maxBytes)continue
  const filename=String(material.filename??'资料图片').replace(/[\\/\u0000-\u001f\u007f]/g,'_').slice(0,150)||'资料图片'
  found.set(id,{id,filename,size,url})
 }
 return [...found.values()].slice(0,4)
}
export async function fetchProjectFigure(project,entry,token,request=fetch){
 const url=figureURL(project,entry?.id)
 if(!url||entry.url!==url||!token||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>maxBytes)throw Error('无法定位本项目的资料图。')
 const response=await request(url,{redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+token}})
 if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/octet-stream'||
   !/^attachment(?:;|$)/i.test(response.headers.get('content-disposition')??'')||
   (response.headers.has('content-length')&&Number(response.headers.get('content-length'))!==entry.size))throw Error('资料图读取失败，请刷新后重试。')
 const blob=await response.blob()
 if(blob.size!==entry.size)throw Error('资料图版本已变化，请刷新后重试。')
 return blob
}

// Downloads are served as octet-stream. Only re-label a verified file for an
// inline raster image; no SVG, HTML, inferred URL, or recompression.
export async function previewProjectFigure(project,entry,token,request=fetch){
 const blob=await fetchProjectFigure(project,entry,token,request)
 const bytes=new Uint8Array(await blob.slice(0,16).arrayBuffer())
 const has=(offset,signature)=>signature.every((b,i)=>bytes[offset+i]===b)
 const mime=has(0,[255,216,255])?'image/jpeg':
  has(0,[137,80,78,71,13,10,26,10])?'image/png':
  has(0,[82,73,70,70])&&has(8,[87,69,66,80])&&has(12,[86,80,56])?'image/webp':''
 if(!mime)throw Error('在线查看仅支持已验证的 JPEG、PNG 或 WebP 原图。')
 return blob.slice(0,blob.size,mime)
}
