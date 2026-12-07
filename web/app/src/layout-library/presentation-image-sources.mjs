import {casePublicationHosts,casePublicationTier} from '../case-source-priority.mjs'
import {figureAssetKey} from './figure-source.mjs'
import {createHash} from 'node:crypto'
import {lookup} from 'node:dns/promises'
import {BlockList,isIP} from 'node:net'
import {parse as parseHtml} from 'parse5'
import sharp from 'sharp'
import {Agent,fetch as undiciFetch} from '../../../worker/node_modules/undici/index.js'
import {sanitizePrototypeSvg} from './svg-prototype.mjs'

const TRUSTED_PUBLISHERS=[...casePublicationHosts,'edu.cn','commons.wikimedia.org']
const HTML_BYTES=5*1024*1024
const IMAGE_BYTES=16*1024*1024
const sha256=value=>createHash('sha256').update(value).digest('hex')
const prose=value=>String(value??'').replace(/\s+/gu,' ').trim()
const sourceError=(message,code='WORKFLOW_WEB_IMAGE_UNVERIFIED')=>Object.assign(new Error(message),{statusCode:409,code})
const privateAddress=new BlockList()
for(const [addr,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]])privateAddress.addSubnet(addr,prefix,'ipv4')
for(const [addr,prefix] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]])privateAddress.addSubnet(addr,prefix,'ipv6')
const globallyRoutableV6=new BlockList()
globallyRoutableV6.addSubnet('2000::',3,'ipv6')

export function presentationImageUrl(value,{publication=false}={}){
 let url
 try{url=new URL(value)}catch{throw sourceError('网络图片发布页地址无效。')}
 if(url.protocol!=='https:'||url.username||url.password||url.port||isIP(url.hostname.replace(/^\[|\]$/g,''))||
  !url.hostname.includes('.')||/\.(?:localhost|local|internal|test)$/i.test(url.hostname)){
  throw sourceError('网络图片必须来自公开 HTTPS 发布页。')
 }
 if(publication&&!TRUSTED_PUBLISHERS.some(host=>url.hostname===host||url.hostname.endsWith('.'+host))){
  throw sourceError('网络图片发布页不在平台的可信图片来源内。')
 }
 url.hash=''
 return url
}

export function assertPresentationWebFigures(items,webReads=[],previousItems=[]){
 const reads=new Map()
 const figures=item=>item.figures??(item.figure?[item.figure]:[])
 const verified=new Set(previousItems.flatMap(figures).filter(figure=>figure.source==='web').map(figureAssetKey))
 const web=items.flatMap(figures).filter(figure=>figure.source==='web'&&!verified.has(figureAssetKey(figure)))
 if(!web.length)return
 for(const receipt of webReads){
  if(typeof receipt?.text!=='string')continue
  let url
  try{url=presentationImageUrl(receipt.url,{publication:true}).href}catch{continue}
  const snippets=reads.get(url)??[]
  snippets.push(prose(receipt.text))
  reads.set(url,snippets)
 }
 for(const figure of web){
  const url=presentationImageUrl(figure.publicationUrl,{publication:true}).href
  const excerpt=prose(figure.evidenceExcerpt)
  if(excerpt.length<8||!reads.get(url)?.some(text=>text.includes(excerpt))){
   throw sourceError('网络图必须引用本轮已成功读取的发布页和可逐字核查的原文。')
  }
 }
}

function publicLookup(host,options,callback){
 lookup(host,{all:true,family:options.family??0}).then(addresses=>{
  const safe=addresses.length&&addresses.every(({address,family})=>
   (family===4?!privateAddress.check(address,'ipv4'):
    family===6&&globallyRoutableV6.check(address,'ipv6')&&!privateAddress.check(address,'ipv6')))
  if(!safe)return callback(sourceError('网络图片地址无法验证为公网站点。'))
  if(options.all)callback(null,addresses)
  else callback(null,addresses[0].address,addresses[0].family)
 },callback)
}

async function download(value,{fetcher,signal,limit,publication=false}){
 let url=presentationImageUrl(value,{publication})
 for(let redirects=0;redirects<=3;redirects++){
  signal.throwIfAborted()
  const response=await fetcher(url,{signal,redirect:'manual',headers:{'user-agent':'PreDesign-ImageEvidence/1.0'}})
  if([301,302,303,307,308].includes(response.status)){
   await response.body?.cancel()
   const location=response.headers.get('location')
   if(!location||redirects===3)throw sourceError('网络图片发布页或原图重定向无效。')
   url=presentationImageUrl(new URL(location,url),{publication})
   continue
  }
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit){
   await response.body?.cancel()
   throw Object.assign(sourceError('网络图片发布页或原图无法读取。'),{httpStatus:response.status})
  }
  const reader=response.body.getReader(),chunks=[]
  let size=0
  try{
   for(;;){
    const chunk=await reader.read()
    if(chunk.done)break
    size+=chunk.value.byteLength
    if(size>limit)throw sourceError('网络图片发布页或原图超过读取上限。')
    chunks.push(chunk.value)
   }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  return {bytes:Buffer.concat(chunks),url:url.href,type:response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()??''}
 }
 throw sourceError('网络图片重定向失败。')
}

const ignoredTags=new Set(['script','style','head','template','noscript','iframe'])
const textBreakTags=new Set(['address','article','aside','blockquote','br','dd','div','dl','dt','figcaption','figure','footer','h1','h2','h3','h4','h5','h6','header','hr','li','main','nav','ol','p','section','table','td','th','tr','ul'])
function publicationCandidates(page,excerpt,selected){
 const doc=parseHtml(page.bytes.toString('utf8'))
 const matches=[]
 let visited=0
 const visit=(node,depth=0,inArticle=false)=>{
  if(++visited>75000||depth>100)throw sourceError('网络图片发布页的文档结构超出读取限制。')
  if(ignoredTags.has(node.tagName))return {text:'',images:[]}
  if(node.nodeName==='#text')return {text:node.value,images:[]}
  const article=inArticle||node.tagName==='article'
  const children=(node.childNodes??[]).map(child=>visit(child,depth+1,article))
  const text=children.map(v=>v.text).join('')
  const images=children.flatMap(v=>v.images)
  if(node.tagName==='a'&&images.length){
   const href=node.attrs?.find(attr=>attr.name==='href')?.value
   if(href){
    try{
     const original=presentationImageUrl(new URL(href,page.url))
     if(/\.(?:jpe?g|png|webp|svg)$/i.test(original.pathname))images.unshift(original.href)
    }catch{/* A linked original must still be public. */}
   }
  }
  if(node.tagName==='img'){
   const attrs=new Map(node.attrs?.map(a=>[a.name,a.value]))
   for(const name of ['data-original','data-src','src']){
    if(!attrs.get(name))continue
    try{images.push(presentationImageUrl(new URL(attrs.get(name),page.url)).href)}catch{/* Unverified or non-public images are not candidates. */}
   }
  }
  if(images.length&&prose(text).includes(prose(excerpt)))matches.push({size:prose(text).length,images:[...new Set(images)],article})
  return {text:textBreakTags.has(node.tagName)?' '+text+' ':text,images}
 }
 visit(doc)
 matches.sort((a,b)=>a.size-b.size||a.images.length-b.images.length)
 const nearest=matches[0]?.images??[]
 if(!selected||nearest.includes(selected))return nearest
 // An explicitly selected original may be in an adjacent part of the same article.
 // It still needs to appear in an article container that carries the verified excerpt.
 return matches.find(match=>match.article&&match.images.includes(selected))?.images??[]
}

const svgError=()=>Object.assign(new Error('SVG 原件必须是经过校验的静态矢量图。'),{code:'SVG_PROTOTYPE_INVALID',statusCode:422})
export function prepareStaticSvg(input){
 const source=Buffer.from(input).toString('utf8').trim()
 const doc=/^<svg\b([^<>]*)>([\s\S]*)<\/svg>$/u.exec(source)
 if(!doc||source.length>262144)throw svgError()
 const attrs=new Map(),pattern=/\s+([A-Za-z][A-Za-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y
 let i=0
 while(doc[1].slice(i).trim()){
  pattern.lastIndex=i
  const m=pattern.exec(doc[1])
  if(!m||attrs.has(m[1]))throw svgError()
  attrs.set(m[1],m[2]??m[3]);i=pattern.lastIndex
 }
 if(attrs.has('xmlns')&&attrs.get('xmlns')!=='http://www.w3.org/2000/svg')throw svgError()
 if(attrs.has('preserveAspectRatio')&&!['xMidYMid','xMidYMid meet'].includes(attrs.get('preserveAspectRatio')))throw svgError()
 const plainLength=value=>/^(?:\d+(?:\.\d+)?)(?:px)?$/.test(value??'')?Number.parseFloat(value):NaN
 const view=attrs.has('viewBox')?attrs.get('viewBox').trim().split(/[\s,]+/u).map(Number):[0,0,plainLength(attrs.get('width')),plainLength(attrs.get('height'))]
 const [left,top,width,height]=view
 if(view.length!==4||view.some(n=>!Number.isFinite(n)||Math.abs(n)>100000)||width<1||height<1)throw svgError()
 const scale=Math.min(1600/width,1600/height)
 const canvas={width:Math.max(240,Math.ceil(width*scale)),height:Math.max(240,Math.ceil(height*scale))}
 for(const name of ['xmlns','viewBox','width','height','preserveAspectRatio'])attrs.delete(name)
 const transform=attrs.get('transform');attrs.delete('transform')
 const inherit=[...attrs].map(([name,value])=>{
  if(/["'&<>]/u.test(value))throw svgError()
  return ` ${name}="${value}"`
 }).join('')
 const shift=`translate(${(canvas.width-width*scale)/2} ${(canvas.height-height*scale)/2}) scale(${scale}) translate(${-left} ${-top})`
 if(/["'&<>]/u.test(transform??''))throw svgError()
 const svg=sanitizePrototypeSvg(`<svg><g transform="${shift}"><g${inherit}${transform?` transform="${transform}"`:''}>${doc[2]}</g></g></svg>`,{canvas})
 return {dataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'),format:'svg',transform:'verified-static-svg'}
}

export async function prepareRasterFigure(bytes,expected,registered){
 const image=sharp(bytes,{limitInputPixels:40_000_000,failOn:'error'})
 const info=await image.metadata()
 if(info.format!==expected||!info.width||!info.height||(info.pages??1)!==1||registered&&(info.width!==registered.width||info.height!==registered.height))
  throw sourceError('实际图片格式、尺寸或帧数与来源声明不符。')
 const {data,info:{width,height}}=await image.rotate().resize({width:1800,height:1200,fit:'inside',withoutEnlargement:true}).webp({quality:88}).toBuffer({resolveWithObject:true})
 return {dataUrl:'data:image/webp;base64,'+data.toString('base64'),width,height,format:'raster',transform:'webp-88-inside-1800x1200-no-enlargement'}
}

export async function acquirePresentationWebFigure(figure,{fetcher,signal:abort}={}){
 const signal=AbortSignal.any([...(abort?[abort]:[]),AbortSignal.timeout(22_000)])
 const dispatcher=fetcher?null:new Agent({connect:{lookup:publicLookup}})
 const request=fetcher??((address,options)=>undiciFetch(address,{...options,dispatcher}))
 try{
  const page=await download(figure.publicationUrl,{fetcher:request,signal,limit:HTML_BYTES,publication:true})
  if(page.type!=='text/html')throw sourceError('网络图片来源不是可以核对的发布页。')
  const selected=figure.imageUrl?presentationImageUrl(figure.imageUrl).href:null
  const available=publicationCandidates(page,figure.evidenceExcerpt,selected)
  const candidates=selected?available.filter(url=>presentationImageUrl(url).href===selected):available
  if(!candidates.length)throw sourceError('发布页原文未能验证摘录或未包含对应图片。')
  let lastHttpStatus
  for(const candidate of candidates.slice(0,6)){
   try{
    const image=await download(candidate,{fetcher:request,signal,limit:IMAGE_BYTES})
    const nativeFormat={'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'}[image.type]
    const asset=image.type==='image/svg+xml'?prepareStaticSvg(image.bytes):nativeFormat?await prepareRasterFigure(image.bytes,nativeFormat):null
    if(!asset)continue
    const sourceHash=sha256(image.bytes)
    return {...asset,source:'web',sourceHash,provenance:{
     source:'web',publicationUrl:page.url,imageUrl:image.url,sourceTier:casePublicationTier(page.url),evidenceExcerpt:figure.evidenceExcerpt,
     publicationHash:sha256(page.bytes),sourceHash,retrievedAt:new Date().toISOString(),
    }}
   }catch(error){signal.throwIfAborted();lastHttpStatus=error.httpStatus??lastHttpStatus}
  }
  throw Object.assign(sourceError('未取得可安全嵌入的原始网络图片。','WORKFLOW_WEB_IMAGE_UNAVAILABLE'),{httpStatus:lastHttpStatus})
 }finally{await dispatcher?.destroy()}
}

// Enumerate the same public HTML candidates the final media verifier will accept. Downloads
// and source-hash verification still happen for the image the report agent actually selects.
export async function caseFigureOptions(sources,{fetcher,signal:abort}={}){
 const byUrl=new Map()
 for(const source of sources){
  if(!source.url||!source.quote)continue
  let url
  try{url=presentationImageUrl(source.url,{publication:true}).href}catch{continue}
  if(!byUrl.has(url))byUrl.set(url,[])
  byUrl.get(url).push(source)
 }
 const dispatcher=fetcher?null:new Agent({connect:{lookup:publicLookup}})
 const request=fetcher??((address,options)=>undiciFetch(address,{...options,dispatcher}))
 try{
  const found=await Promise.all([...byUrl].map(async ([url,items])=>{
   const signal=AbortSignal.any([...(abort?[abort]:[]),AbortSignal.timeout(18000)])
   try{
    const page=await download(url,{fetcher:request,signal,limit:HTML_BYTES,publication:true})
    if(page.type!=='text/html')return []
    return items.flatMap(({index,quote})=>{
     const links=publicationCandidates(page,quote).filter(link=>!/(?:favicon|qrcode|qr-code|\/logo[-_.]|\/icons?\/)/iu.test(link))
     return links.length?[{index,publicationUrl:url,evidenceExcerpt:quote,imageUrls:links.slice(0,8)}]:[]
    })
   }catch{abort?.throwIfAborted();return []}
  }))
  return found.flat()
 }finally{await dispatcher?.destroy()}
}
