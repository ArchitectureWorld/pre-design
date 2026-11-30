import {casePublicationTier,preferredCaseSites} from '../src/case-source-priority.mjs'
import {officialPolicyUrl,reportWebSourceRule,verifiedPublicSources} from '../src/policy-evidence.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import test from 'node:test'
import sharp from 'sharp'
import {nativeFigureSchema,resolvePage} from '../src/layout-library/contract.mjs'
import {figureAssetKey} from '../src/layout-library/figure-source.mjs'
import {visualPageMarkup} from '../src/workflow-visual-view.mjs'
import {createLayoutAssetResolver} from '../src/layout-library/assets.mjs'
import {assertPresentationWebFigures,acquirePresentationWebFigure} from '../src/layout-library/presentation-image-sources.mjs'

const web={source:'web',publicationUrl:'https://www.archdaily.com/news/123',evidenceExcerpt:'The plaza has a public pedestrian entrance.',caption:'广场入口案例照片'}
test('网络图以实际读取的发布页逐字证据为准，拒绝任意热链',()=>{
 assert.deepEqual(nativeFigureSchema.parse(web),web)
 assert.equal(nativeFigureSchema.parse({...web,imageUrl:'https://www.archdaily.com/media/plaza.png'}).imageUrl,'https://www.archdaily.com/media/plaza.png')
 const text='Image archive. The plaza has a public pedestrian entrance. See the image below.'
 assert.doesNotThrow(()=>assertPresentationWebFigures([{figure:web}],[{url:web.publicationUrl,text}]))
 for(const bad of [[],[{url:web.publicationUrl,text:'Unrelated article content.'}],[{url:'https://www.archdaily.com/news/999',text}]]){
  assert.throws(()=>assertPresentationWebFigures([{figures:[web]}],bad),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
 }
 assert.throws(()=>assertPresentationWebFigures([{figure:{...web,publicationUrl:'https://127.0.0.1/archive'}}],[{url:'https://127.0.0.1/archive',text}]))
})

test('从可信发布页的实际图像节点下载并核验内容类型，记录完整溯源',async()=>{
 const bitmap=await sharp({create:{width:500,height:300,channels:3,background:'#88aa66'}}).png().toBuffer()
 const requested=[]
 const page='<html><script>hidden</script><article><p>'+web.evidenceExcerpt+'</p><figure><img src="/media/plaza.png"></figure></article></html>'
 const fetcher=async address=>{
  const uri=String(address);requested.push(uri)
  return uri===web.publicationUrl?new Response(page,{headers:{'content-type':'text/html'}}):new Response(bitmap,{headers:{'content-type':'image/png'}})
 }
 const material=await acquirePresentationWebFigure(web,{fetcher})
 assert.deepEqual(requested,[web.publicationUrl,'https://www.archdaily.com/media/plaza.png'])
 await assert.rejects(()=>acquirePresentationWebFigure({...web,imageUrl:'https://outside.example/photo.jpg'},{fetcher}),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
 assert.deepEqual(requested.slice(2),[web.publicationUrl])
 const selected=await acquirePresentationWebFigure({...web,imageUrl:'https://www.archdaily.com/media/plaza.png'},{fetcher})
 assert.equal(selected.provenance.sourceHash,material.provenance.sourceHash)

 assert.equal(material.source,'web')
 assert.equal(material.format,'raster')
 assert.match(material.dataUrl,/^data:image\/webp;base64,/u)
 assert.equal(material.provenance.publicationUrl,web.publicationUrl)
 assert.equal(material.provenance.sourceHash,createHash('sha256').update(bitmap).digest('hex'))
 const pageForExport={id:'page-1',number:1,chapterTitle:'基地分析',item:{title:'公共空间案例',paragraphs:[],points:['广场入口'],figure:web},
  nativeAssets:{images:[{...material,materialId:figureAssetKey(web)}]}}
 const html=visualPageMarkup({...pageForExport,nativeLayout:resolvePage({page:pageForExport})})
 assert.match(html,/<img src="data:image\/webp;base64,/u)
 assert.doesNotMatch(html,/archdaily\.com|pedestrian entrance/u)
 await assert.rejects(()=>acquirePresentationWebFigure({...web,evidenceExcerpt:'This sentence is unrelated to the retrieved article.'},{fetcher}),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
 const deceptive=async address=>String(address)===web.publicationUrl?new Response(page,{headers:{'content-type':'text/html'}}):new Response(bitmap,{headers:{'content-type':'image/jpeg'}})
 await assert.rejects(()=>acquirePresentationWebFigure(web,{fetcher:deceptive}),{code:'WORKFLOW_WEB_IMAGE_UNAVAILABLE'})
})

test('显式选择的原图可以位于同一篇文章的相邻内容，拒绝跨文章图片',async()=>{
 const bitmap=await sharp({create:{width:400,height:300,channels:3,background:'#88aa66'}}).png().toBuffer()
 const page='<article><section><p>'+web.evidenceExcerpt+'</p><img src="/first.png"></section>'
  +'<section><img src="/second.png"></section></article><article><img src="/unrelated.png"></article>'
 const fetcher=async address=>String(address)===web.publicationUrl
  ?new Response(page,{headers:{'content-type':'text/html'}}):new Response(bitmap,{headers:{'content-type':'image/png'}})
 const second=new URL('/second.png',web.publicationUrl).href
 const unrelated=new URL('/unrelated.png',web.publicationUrl).href
 assert.equal((await acquirePresentationWebFigure({...web,imageUrl:second},{fetcher})).provenance.imageUrl,second)
 await assert.rejects(()=>acquirePresentationWebFigure({...web,imageUrl:unrelated},{fetcher}),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
})

test('正文逐字匹配保留行内标签相邻字符，同时分隔独立段落',async()=>{
 const bitmap=await sharp({create:{width:96,height:64,channels:3,background:'#46805a'}}).png().toBuffer()
 const figure={...web,evidenceExcerpt:'这组院落有两处入口：北门、南门。夜间入口不同。',imageUrl:'https://www.archdaily.com/media/plaza.png'}
 const page='<article><p>这组院落有两处入口：<strong>北门、南门</strong>。夜间入口不同。</p><p>另有安静空间。</p><figure><img src="/media/plaza.png"></figure></article>'
 const fetcher=async address=>String(address)===figure.publicationUrl
  ?new Response(page,{headers:{'content-type':'text/html'}})
  :new Response(bitmap,{headers:{'content-type':'image/png'}})
 const result=await acquirePresentationWebFigure(figure,{fetcher})
 assert.equal(result.provenance.imageUrl,figure.imageUrl)
 await assert.rejects(()=>acquirePresentationWebFigure({...figure,evidenceExcerpt:'夜间入口不同。另有安静空间。'},{fetcher}),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
 await assert.rejects(()=>acquirePresentationWebFigure({...figure,evidenceExcerpt:'这组院落有三处入口：北门、南门。'},{fetcher}),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
})

test('发布页中的私有地址及跳向私网的重定向不能成为插图',async()=>{
 const sourceMarkup=address=>`<article><p>${web.evidenceExcerpt}</p><img src="${address}"></article>`
 const called=[]
 const privateImage=async address=>{
  called.push(String(address))
  return new Response(sourceMarkup('https://127.0.0.1/internal.png'),{headers:{'content-type':'text/html'}})
 }
 await assert.rejects(()=>acquirePresentationWebFigure(web,{fetcher:privateImage}),{code:'WORKFLOW_WEB_IMAGE_UNVERIFIED'})
 assert.deepEqual(called,[web.publicationUrl])
 const redirect=async address=>{
  const uri=String(address);called.push(uri)
  if(uri===web.publicationUrl)return new Response(sourceMarkup('https://cdn.example.org/image.png'),{headers:{'content-type':'text/html'}})
  return new Response('',{status:302,headers:{location:'https://[::1]/internal.png'}})
 }
 await assert.rejects(()=>acquirePresentationWebFigure(web,{fetcher:redirect}),{code:'WORKFLOW_WEB_IMAGE_UNAVAILABLE'})
 assert.deepEqual(called.slice(1),[web.publicationUrl,'https://cdn.example.org/image.png'])
})

test('原件 SVG 保留矢量类型和内容指纹，危险内容不能嵌入成图',async t=>{
 const workspace=await mkdtemp(join(tmpdir(),'presentation-figure-'))
 t.after(()=>rm(workspace,{recursive:true,force:true}))
 const dir=join(workspace,'原始资料')
 await mkdir(dir)
 const path=join(dir,'boundary.svg'),id='cc2c362d-ce1e-4d70-9b51-2a16be17b054'
 const request=[{id:'page-1',item:{figure:{materialId:id,caption:'原图边界'}}}]
 async function resolve(svg){
  await writeFile(path,svg)
  const f={id,filename:'boundary.svg',path,bytes:Buffer.byteLength(svg),sha256:createHash('sha256').update(svg).digest('hex')}
  return createLayoutAssetResolver({query:async()=>({rows:[f]})})(request,{id:'project-1',workspace})
 }
 const [page]=await resolve('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M1 1 L10 10" stroke="#112233"/></svg>')
 const asset=page.nativeAssets.images[0]
 assert.equal(asset.format,'svg')
 assert.equal(asset.provenance.source,'project')
 assert.match(asset.dataUrl,/^data:image\/svg\+xml;base64,/u)
 assert.match(Buffer.from(asset.dataUrl.split(',')[1],'base64').toString(),/stroke="#112233"/u)
 const svgPage={...page,item:{...page.item,title:'场地原图',paragraphs:[],points:['沿道路分布']}}
 const html=visualPageMarkup({...svgPage,nativeLayout:resolvePage({page:svgPage})})
 assert.match(html,/<img src="data:image\/svg\+xml;base64,/u)
 assert.doesNotMatch(html,/<svg\b/u)
 await assert.rejects(()=>resolve('<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>'),{code:'SVG_PROTOTYPE_INVALID'})
})

test('案例首选设计站，已登记媒体可补充案例，同一媒体不能用于政策原文',()=>{
 assert.deepEqual(preferredCaseSites.map(site=>site.name),['ArchDaily','gooood','Dezeen'])
 for(const address of ['https://www.archdaily.com/zh/123','https://www.archdaily.cn/zh/456','https://www.gooood.cn/project.htm','https://www.dezeen.com/example/']){
  assert.equal(casePublicationTier(address),'design')
  assert.doesNotThrow(()=>assertPresentationWebFigures([{figure:{...web,publicationUrl:address}}],[{url:address,text:web.evidenceExcerpt}]))
 }
 const url='https://www.news.cn/example'
 assert.equal(casePublicationTier(url),'supplementary')
 assert.equal(officialPolicyUrl(url),false)
 assert.equal(casePublicationTier('https://www.news.cn.unregistered.example/story'),null)
 assert(reportWebSourceRule.indexOf('site:dezeen.com')<reportWebSourceRule.indexOf('权威媒体'))
 const quote='旧厂房改造后为居民提供了日常阅读活动。'
 const source={url,title:'公共设施改造记录',topic:'benchmark',publisher:'新华网',publishedDate:'2026年',scope:'建成案例',quote,summary:'记录实际使用情况',status:'原文已读取'}
 const reads=[{url,text:quote,contentHash:createHash('sha256').update(quote).digest('hex')}]
 assert.equal(verifiedPublicSources([source],reads)[0].sourceTier,'supplementary')
 assert.throws(()=>verifiedPublicSources([{...source,topic:'market'}],reads),{code:'WORKFLOW_POLICY_INVALID'})
})
