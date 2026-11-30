import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {resolveBrowserExecutable} from '../../../src/report/browser-executable.ts'
import sharp from 'sharp'
import {createPackage,exportReusable,resolvePage} from '../src/layout-library/contract.mjs'
import {renderNativeDocument,RENDERER_V2} from '../src/layout-library/render.mjs'
import {measureHtml} from '../src/layout-library/validation.mjs'
import {compositionPackage,compositionPage,firstFigure} from './fixtures/composition.mjs'

test('真实 Chromium：长中文、多图、表格完整呈现，实际画布保留 6:5 比例',async()=>{
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1'})
 try{
  const page=compositionPage();page.nativeLayout=resolvePage({page,globalPackage:compositionPackage()})
  const tab=await browser.newPage({viewport:{width:1320,height:1100}})
  await tab.setContent(renderNativeDocument([page]),{waitUntil:'load'})
  await tab.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()))})
  const actual=await tab.evaluate(()=>{
   const article=document.querySelector('[data-native-page]'),box=article.getBoundingClientRect()
   return {width:box.width,height:box.height,font:getComputedStyle(article).fontFamily,text:article.textContent,images:[...document.images].map(i=>({width:i.naturalWidth,box:i.getBoundingClientRect().height})),overflow:[...article.querySelectorAll('[data-layout-slot]')].filter(s=>s.scrollWidth>s.clientWidth+2||s.scrollHeight>s.clientHeight+2).map(s=>({slot:s.dataset.layoutSlotId,actual:s.scrollHeight,available:s.clientHeight}))}
  })
  assert.equal(actual.width,1200);assert.equal(actual.height,1000)
  assert.match(actual.font,/Noto Sans CJK SC/)
  for(const text of [...page.item.paragraphs,...page.item.points,...page.item.figures.map(f=>f.caption),'服务设施'])assert(actual.text.includes(text),text)
  assert(actual.images.every(image=>image.width>0&&image.box>80))
  assert.deepEqual(actual.overflow,[])
 }finally{await browser.close()}
})

test('真实 Chromium：图表值与关系节点为可量测 DOM，过量文字会触发溢出',async()=>{
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1'})
 try{
  const p=compositionPackage(),page=compositionPage()
  page.item={title:'合成数据组合试排',paragraphs:[],points:[],evidenceIndexes:[0],chart:{type:'line',categories:['第一阶段','第二阶段','第三阶段'],series:[{name:'合成设施数量',values:[2,5,3]}]},timeline:{events:[{label:'前期准备',description:'核对基础条件'},{label:'分期实施',description:'组织建设时序'}]},diagram:{direction:'horizontal',nodes:[{id:'service',label:'公共服务'},{id:'operation',label:'运营管理'}],edges:[{from:'service',to:'operation',label:'协同'}]}}
  const s=(id,role,x,y,w,h)=>({id,role,rect:{x,y,w,h}})
  p.layouts[0].slots=[s('title','title',.04,.04,.92,.13),s('chart','chart',.04,.22,.43,.56),s('timeline','timeline',.54,.22,.42,.23),s('diagram','diagram',.54,.53,.42,.25),s('source','source',.04,.91,.92,.05)]
  page.nativeLayout=resolvePage({page,globalPackage:p})
  const tab=await browser.newPage({viewport:{width:1320,height:1100}})
  await tab.setContent(renderNativeDocument([page]),{waitUntil:'load'})
  await tab.evaluate(()=>document.fonts.ready)
  assert.equal(await tab.locator('[data-chart-series] span').count(),3)
  assert.equal(await tab.locator('[data-diagram-node]').count(),2)
  const overflow=await tab.locator('[data-layout-slot]').evaluateAll(slots=>slots.filter(s=>s.scrollHeight>s.clientHeight+2||s.scrollWidth>s.clientWidth+2).map(s=>s.dataset.layoutSlotId))
  assert.deepEqual(overflow,[])
  page.item.title='超出容量检查'.repeat(600)
  await tab.setContent(renderNativeDocument([page]),{waitUntil:'load'})
  assert(await tab.locator('[data-layout-slot="title"]').evaluate(s=>s.scrollHeight>s.clientHeight+2))
 }finally{await browser.close()}
})

test('Chromium：图注沿实际图面左、右或居中，通高与通栏图不为图注减高',async()=>{
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1'})
 try{
  const make=async(width,height)=>({
   width,height,dataUrl:'data:image/png;base64,'+(await sharp({create:{width,height,channels:3,background:'#537b69'}}).png().toBuffer()).toString('base64'),
  })
  const portrait=await make(120,180),landscape=await make(800,180)
  const materialId='00000000-0000-4000-8000-000000000001'
  const definitions=[
   {id:'left',x:.05,y:.15,w:.40,h:.62,align:'left'},
   {id:'center',x:.30,y:.15,w:.40,h:.62,align:'center'},
   {id:'right',x:.55,y:.15,w:.40,h:.62,align:'right'},
   {id:'bleed-right',x:.57,y:0,w:.43,h:1,align:'right',overlay:true},
   {id:'bleed-left',x:0,y:0,w:.43,h:1,align:'left',overlay:true},
   {id:'contained-original',x:.57,y:0,w:.43,h:1,align:'right',landscape:true},
   {id:'strip',x:0,y:.6,w:1,h:.4,align:'center',overlay:true,landscape:true},
  ]
  const {theme,canvas,layouts}=createPackage()
  const pages=definitions.map(({id,x,y,w,h,landscape:wide})=>({
   id,item:{title:'图注定位',paragraphs:[],points:[],evidenceIndexes:[],figure:{materialId,caption:'林下休息区'}},
   nativeAssets:{images:[{materialId,...(wide?landscape:portrait)}]},
   nativeLayout:{renderer:RENDERER_V2,theme,canvas,layout:{kind:'composition',id:'image',
    slots:[{id:'title',role:'title',rect:{x:.1,y:.01,w:.6,h:.07}},{id:'image',role:'image',rect:{x,y,w,h},style:{fontSize:20}}],
   }},
  }))
  const legacy={...pages[0],id:'legacy'}
  legacy.nativeLayout=resolvePage({page:legacy,globalPackage:{...createPackage(),layouts},manual:{layoutId:'image-left'}})
  const tab=await browser.newPage({viewport:{width:1640,height:950}})
  await tab.setContent(renderNativeDocument([...pages,legacy],{visualOutput:true}),{waitUntil:'load'})
  await tab.evaluate(()=>document.fonts.ready)
  for(const {id,align,overlay} of [...definitions,{id:'legacy',align:'left'}]){
   const geometry=await tab.locator('[data-native-page="'+id+'"]').evaluate(page=>{
    const img=page.querySelector('img'),caption=page.querySelector('figcaption')
    const frame=page.querySelector('[data-layout-slot="image"]').getBoundingClientRect()
    const box=img.getBoundingClientRect(),style=getComputedStyle(img)
    const scale=Math.min(box.width/img.naturalWidth,box.height/img.naturalHeight)
    const w=img.naturalWidth*scale,h=img.naturalHeight*scale
    const part={left:0,center:.5,right:1,bottom:1,top:0}
    const [x,y]=style.objectPosition.split(' ').map(p=>part[p]??parseFloat(p)/100)
    const image={left:box.left+(box.width-w)*x,top:box.top+(box.height-h)*y,width:w,height:h}
    image.right=image.left+w
    image.bottom=image.top+h
    const range=document.createRange()
    range.selectNodeContents(caption)
    const text=range.getBoundingClientRect()
    return {image,text:text.toJSON(),frame:frame.toJSON(),imageBox:box.toJSON(),label:caption.getBoundingClientRect().toJSON(),
     invalid:[...page.querySelectorAll('[data-layout-slot]')].some(s=>s.scrollHeight>s.clientHeight+2||s.scrollWidth>s.clientWidth+2)}
   })
   const {image,text,frame,imageBox,label}=geometry
   if(overlay){
    assert(Math.abs(imageBox.height-frame.height)<1,id+' 图片占满原槽位高度')
    assert(label.top>=image.top&&label.bottom<=image.bottom+1,id+' 图注浮于图内底部')
    assert(Math.abs(label.bottom-frame.bottom)<1,id+' 图注底部位置')
    assert(label.left>=image.left-1&&label.right<=image.right+1,id+' 整条图注位于实际图面')
   }else{
    assert(text.top>=image.bottom&&text.top-image.bottom<14,id+' 图注紧贴实际图下沿')
   }
   const imageEdge=align==='center'?(image.left+image.right)/2:image[align]
   const textEdge=align==='center'?(text.left+text.right)/2:text[align]
   assert(Math.abs(textEdge-imageEdge)<(overlay?14:1.5),id+' 图注与实际图面同向对齐')
   assert.equal(geometry.invalid,false,id+' 槽位无溢出')
  }
 }finally{await browser.close()}
})

test('Chromium：四项比较与原比例插图同页可读，正文及比较项完整显示',async()=>{
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1'})
 try{
  const page=compositionPage()
  page.item={
   title:'公共设施平面组合比较',paragraphs:['两个备选概念均强调可达性和服务分离，差异主要在空间组织方式和沿街活动衔接。'],
   points:['两个动线允许不同的使用者同时到达。','门厅入口和沿街活动面的先后关系有待深化。','服务交通与居民步行保持清晰的分隔。'],evidenceIndexes:[0],
   figures:[firstFigure],table:{columns:['比较维度','概念一的中心大厅安排','概念二的线性公共界面','取决于尺度与功能安排'],
    rows:['入口组织','街道公共连贯性','后勤补给','高峰转换'].map(label=>[
     label,'公共厅与外部社区街道相接','面向人群布置多处活动空间','按照用地规模调整转折与停留区域',
    ])},
  }
  page.nativeLayout=resolvePage({page})
  const tab=await browser.newPage({viewport:{width:1640,height:950}})
  await tab.setContent(renderNativeDocument([page],{visualOutput:true}),{waitUntil:'load'})
  await tab.evaluate(()=>document.fonts.ready)
  const slot=tab.locator('[data-layout-slot="table"]')
  assert.equal(await slot.locator('.ln-reading-group').count(),4)
  assert.equal(await slot.locator('.ln-reading-group dd').count(),12)
  assert.equal(await tab.locator('.ln-image img').count(),1)
  const overflow=await tab.locator('[data-layout-slot]').evaluateAll(slots=>slots.filter(s=>s.scrollHeight>s.clientHeight+2||s.scrollWidth>s.clientWidth+2).map(s=>({id:s.dataset.layoutSlotId,height:s.clientHeight,actual:s.scrollHeight,width:s.clientWidth})))
  assert.deepEqual(overflow,[])
 }finally{await browser.close()}
})

test('Chromium：十一章目录和双层报告题名可阅读，目录锚点跳到真实内容页',async()=>{
 const {renderVisualDeck}=await import('../src/workflow-visual-view.mjs')
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1'})
 try{
  const chapters=Array.from({length:11},(_,i)=>({id:String(i+1).padStart(2,'0'),heading:'滨水资源与步行服务'+(i+1),lead:'北侧街巷连接主要入口，沿岸停留空间结合场地坡度与服务范围组织，并与周边活动时段衔接。'}))
  const pages=chapters.map(chapter=>{
   const page={id:'visual-page-'+chapter.id,chapterId:chapter.id,chapterTitle:'专题',item:{title:'街巷连接公共空间',paragraphs:[chapter.lead],points:[],evidenceIndexes:[0]}}
   return {...page,nativeLayout:resolvePage({page})}
  })
  const editorial={title:'青榆片区保留建筑与共享窄巷使用建议',subtitle:'从街巷到河岸的到达条件、活动场景和实施优先顺序',chapters}
  const tab=await browser.newPage({viewport:{width:1640,height:950}})
  await tab.setContent(renderVisualDeck({projectName:'滨水空间',version:1,pages,editorial}),{waitUntil:'load'})
  await tab.evaluate(()=>document.fonts.ready)
  assert.equal(await tab.locator('.report-cover h1').innerText(),editorial.title)
  assert.equal(await tab.locator('.report-cover p').innerText(),editorial.subtitle)
  assert.equal(await tab.locator('nav[aria-label="目录"] a').count(),11)
  assert.equal(await tab.locator('[data-visual-page]').count(),14)
  assert.deepEqual(await tab.locator('.report-chapter-number').allTextContents(),Array.from({length:11},(_,i)=>String(i+1).padStart(2,'0')))
  assert.deepEqual(await tab.locator('nav[aria-label="目录"] strong').allTextContents(),chapters.map(chapter=>chapter.heading))
  assert.equal(await tab.locator('nav[aria-label="目录"] p').count(),0)
  const titleLines=await tab.locator('.report-cover h1').evaluate(el=>{
   const range=document.createRange()
   range.selectNodeContents(el)
   return new Set([...range.getClientRects()].map(rect=>rect.top)).size
  })
  assert.equal(titleLines,1)
  const measurements=await tab.evaluate(()=>{
   const nav=[...document.querySelectorAll('.report-contents nav')]
   return {overflow:nav.some(item=>item.scrollHeight>item.clientHeight+2),anchors:nav.flatMap(item=>[...item.querySelectorAll('a')]).every(a=>document.querySelector(a.hash)?.dataset.visualPage)}
  })
  assert.deepEqual(measurements,{overflow:false,anchors:true})
 }finally{await browser.close()}
})

test('Chromium：并排场景图的单系列读数共用指标和单位，分类与完整数值可见',async()=>{
 const categories=['周一','周二','周三','周四','周五','周六','周日']
 const charts=[
  {title:'每日设备运转时间',unit:'小时',type:'bar',categories,series:[{name:'设备时长',values:[0,7,7,7,7,6,5]}]},
  {title:'每天可约的巡检时间',unit:'小时',type:'bar',categories,series:[{name:'预约巡检时长',values:[0,2,2,2,1,0,0]}]},
 ]
 const chartPage=(id,chart)=>{
  const page=compositionPage()
  page.id=id
  page.item={title:'设备运行安排',paragraphs:['管理人员按日期安排服务。'],points:['每天更新一次。'],evidenceIndexes:[0],figure:firstFigure,chart}
  page.nativeLayout=resolvePage({page})
  return page
 }
 const pages=charts.map((chart,i)=>chartPage('weekly-'+i,chart))
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1'})
 try{
  const tab=await browser.newPage({viewport:{width:1680,height:1000}})
  const show=async(pages,visualOutput=true)=>{
   await tab.setContent(renderNativeDocument(pages,{visualOutput}),{waitUntil:'load'})
   await tab.evaluate(()=>document.fonts.ready)
  }
  await show(pages)
  const sizes=await tab.locator('[data-layout-slot="chart"]').evaluateAll(slots=>slots.map(s=>({
   width:s.clientWidth,height:s.clientHeight,actualWidth:s.scrollWidth,actualHeight:s.scrollHeight,
  })))
  assert.deepEqual(sizes.map(s=>[s.width,s.height]),[[717,374],[717,374]])
  assert.deepEqual(sizes.filter(s=>s.actualHeight>s.height+2||s.actualWidth>s.width+2),[])
  const changes={type:'line',categories:['东区','西区','南区'],series:[{name:'客流净变化',values:[-1.5,0,2.75]}]}
  const short=chartPage('change',changes)
  await show([...pages,short])
  for(const page of [...pages,short]){
   const article=tab.locator('[data-native-page="'+page.id+'"]')
   const chart=page.item.chart
   const slot=article.locator('[data-layout-slot="chart"]')
   assert.equal(await article.locator('[data-layout-slot="image"] img').count(),1)
   const label=chart.series[0].name+(chart.unit?'（'+chart.unit+'）':'')
   assert.equal(await slot.getByText(label,{exact:true}).count(),1)
   if(chart.title)assert.equal(await slot.getByRole('heading',{name:chart.title}).count(),1)
   const readings=await slot.locator('dl > div').evaluateAll(pairs=>pairs.map(pair=>{
    const term=pair.querySelector('dt'),value=pair.querySelector('dd')
    const box=pair.closest('[data-layout-slot]').getBoundingClientRect()
    const visible=[term,value].every(el=>{
     const range=document.createRange()
     range.selectNodeContents(el)
     return parseFloat(getComputedStyle(el).fontSize)>=22&&[...range.getClientRects()].every(r=>
      r.width>0&&r.height>0&&r.left>=box.left-1&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1)
    })
    return [term.textContent,value.textContent,visible]
   }))
   assert.deepEqual(readings,chart.categories.map((category,i)=>[category,String(chart.series[0].values[i]),true]))
  }
  await show([short],false)
  assert.equal(await tab.locator('.ln-chart-css-line .ln-chart-dot').count(),3)
  const reference=exportReusable(short,'自选参考版式')
  reference.layouts[0].slots.find(s=>s.role==='chart').style.align='right'
  const bound={...short,nativeLayout:resolvePage({page:short,globalPackage:reference})}
  await show([bound])
  assert.equal(await tab.locator('[data-layout-slot="chart"]').evaluate(el=>getComputedStyle(el).textAlign),'right')
  assert.equal(await tab.locator('.ln-reading-group dt').count(),3)
 }finally{await browser.close()}
})

test('Chromium：少量系列保留读数，四类四系列可作配图，窄槽照常报告溢出',async()=>{
 const makePage=(id,categoryCount,seriesCount)=>{
  const categories=['春季','夏季','秋季','冬季'].slice(0,categoryCount)
  const series=['一区','二区','三区','四区'].slice(0,seriesCount).map((name,j)=>({name,values:categories.map((_,i)=>i*4+j)}))
  const item={title:'分季客流量',paragraphs:[],points:[],evidenceIndexes:[],chart:{type:'bar',unit:'人次',categories,series}}
  const page={id,number:1,item}
  return {...page,nativeLayout:resolvePage({page})}
 }
 const fewCategories=makePage('three-categories',3,4),fewSeries=makePage('three-series',4,3)
 const dense=makePage('four-series',4,4),single=makePage('single-series',4,1),cramped=makePage('cramped',4,1)
 cramped.nativeLayout.layout.slots.find(slot=>slot.role==='chart').rect.h=.04
 const pages=[fewCategories,fewSeries,dense,single,cramped]
 const qa=await measureHtml(renderNativeDocument(pages,{visualOutput:true}),{
  requiredVisualPageIds:[fewCategories.id,fewSeries.id,dense.id,single.id],
  contentSelectors:{
   fewCategories:'#three-categories .ln-reading-group dd',fewSeries:'#three-series .ln-reading-group dd',
   dense:'#four-series td[data-chart-series] > span',
  },
 })
 assert.deepEqual(qa.content.fewCategories,'0 1 2 3 4 5 6 7 8 9 10 11'.split(' '))
 assert.deepEqual(qa.content.fewSeries,'0 1 2 4 5 6 8 9 10 12 13 14'.split(' '))
 assert.deepEqual(qa.content.dense,'0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15'.split(' '))
 assert.deepEqual(qa.issues.map(issue=>[issue.pageId,issue.code,issue.slot]),[
  ['cramped','overflow','chart'],['three-categories','page-visual-missing',undefined],
  ['three-series','page-visual-missing',undefined],['single-series','page-visual-missing',undefined],
 ])
})
