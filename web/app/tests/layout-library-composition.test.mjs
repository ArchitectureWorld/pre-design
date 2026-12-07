import test from 'node:test'
import assert from 'node:assert/strict'
import {createPackage,validatePackage,resolvePage,exportReusable,assertInstanceContent,nativeIllustrationsSchema} from '../src/layout-library/contract.mjs'
import {renderNativePage,renderNativeDocument} from '../src/layout-library/render.mjs'
import {JSDOM} from 'jsdom'
import {compositionPackage,compositionPage,firstFigure,secondFigure} from './fixtures/composition.mjs'

test('V2 保留参考画布，分区正文、多图和表格在同一原生页完整呈现',()=>{
 const pkg=validatePackage(compositionPackage()),page=compositionPage()
 const spec=resolvePage({page,globalPackage:pkg})
 assert.equal(spec.renderer,'pre-design-native-html-v2.0')
 assert.deepEqual(spec.canvas,{width:1200,height:1000})
 const html=renderNativePage(page,spec)
 assert.match(html,/aspect-ratio:1200\/1000/)
 assert.equal((html.match(/<img /g)??[]).length,2)
 assert.equal((html.match(/<table/g)??[]).length,1)
 for(const value of [...page.item.paragraphs,...page.item.points,...page.item.figures.map(f=>f.caption),'服务设施'])assert(html.includes(value),value)
 for(const value of page.item.points)assert.equal(html.split(value).length-1,1)
 assert.match(html,/data-layout-slot-id="body-right"/)
 const document=renderNativeDocument([{...page,nativeLayout:spec}])
 assert.match(document,/@page[^}]*120mm 100mm/)
})

test('组合选择拒绝遗漏、重复、越界以及手动指定的不兼容版式',()=>{
 const page=compositionPage(),p=compositionPackage()
 for(const transform of [
  l=>{l.slots=l.slots.filter(s=>s.id!=='photo')},
  l=>{l.slots.find(s=>s.id==='body-right').range={start:1,end:4}},
  l=>{l.slots.find(s=>s.id==='map').index=2},
  l=>{l.slots=l.slots.filter(s=>s.role!=='table')},
  l=>{l.slots=l.slots.filter(s=>s.role!=='source')},
 ]){
  const invalid=structuredClone(p);transform(invalid.layouts[0])
  assert.throws(()=>resolvePage({page,globalPackage:invalid}),/覆盖|遗漏|重复|越界|适合|来源|表格|图片/)
 }
 const textOnly=structuredClone(p.layouts[0]);textOnly.id='text-only';textOnly.slots=textOnly.slots.filter(s=>!['image','table'].includes(s.role))
 p.layouts.unshift(textOnly)
 assert.equal(resolvePage({page,globalPackage:p}).layout.id,'mixed')
 assert.throws(()=>resolvePage({page,globalPackage:p,manual:{layoutId:'text-only'}}),/覆盖|遗漏|表格|图片/)
 assert.throws(()=>resolvePage({page,globalPackage:p,manual:{layoutId:'absent'}}),/版式/)
})

test('组合槽位只接受受限样式；重叠必须双方声明并给出不同层级',()=>{
 const p=compositionPackage()
 for(const mutate of [
  p=>{p.layouts[0].slots[0].style={css:'position:fixed'}},
  p=>{p.layouts[0].slots[0].style={color:'url(https://invalid.test)'}},
  p=>{p.layouts[0].slots[0].style={color:'#ffffff',background:'#ffffff'}},
  p=>{p.layouts[0].slots[0].style={fontSize:2}},
  p=>{p.layouts[0].slots[1].rect={...p.layouts[0].slots[0].rect}},
  p=>{p.layouts[0].slots[0].range={start:0,end:1}},
  p=>{p.layouts[0].slots[4].range={start:0,end:1}},
  p=>{p.layouts[0].archetypeId='unknown'},
 ]){const q=structuredClone(p);mutate(q);assert.throws(()=>validatePackage(q))}
 const [a,b]=p.layouts[0].slots
 b.rect={...a.rect};a.overlap=b.overlap='allow';a.layer=0;b.layer=1
 assert.doesNotThrow(()=>validatePackage(p))
 b.layer=0;assert.throws(()=>validatePackage(p),/层|重叠/)
})

test('V2 原型引用与画布比例经过校验，空正文封面不要求伪造要点',()=>{
 const p=compositionPackage(),page=compositionPage()
 p.layouts[0].slots=p.layouts[0].slots.filter(s=>['title','source'].includes(s.role))
 page.item={title:'公共服务空间更新策划',paragraphs:[],points:[],evidenceIndexes:[]}
 assert.doesNotThrow(()=>resolvePage({page,globalPackage:p}))
 const q=compositionPackage();q.canvas={width:1600,height:900};assert.throws(()=>validatePackage(q),/画布|比例/)
})

test('图表、时间轴和关系图输出真实数据和连接，拒绝无效或可执行内容',()=>{
 const page=compositionPage(),p=compositionPackage()
 delete page.item.figures;delete page.item.table
 page.item.chart={type:'bar',title:'合成设施数量',categories:['一期','二期'],series:[{name:'社区设施',values:[3,-2]}],unit:'处'}
 page.item.timeline={title:'合成实施顺序',events:[{label:'准备阶段',description:'核对既有资料'},{label:'实施阶段',description:'落实建设安排'}]}
 page.item.diagram={title:'合成协作关系',direction:'horizontal',nodes:[{id:'a',label:'公共服务'},{id:'b',label:'运营维护'}],edges:[{from:'a',to:'b',label:'移交'}]}
 const media=p.layouts[0].slots.filter(s=>['image','table'].includes(s.role))
 media.forEach((s,i)=>{s.role=['chart','timeline','diagram'][i];delete s.index})
 const html=renderNativePage(page,resolvePage({page,globalPackage:p}))
 for(const value of ['社区设施','一期','二期','-2','准备阶段','落实建设安排','公共服务','运营维护','移交'])assert(html.includes(value),value)
 assert.match(html,/data-chart-series="0"/);assert.match(html,/data-diagram-edge="a:b"/)
 assertInstanceContent(page)
 const invalid=structuredClone(page);invalid.item.chart.series[0].values=[3];assert.throws(()=>assertInstanceContent(invalid))
 invalid.item.chart=structuredClone(page.item.chart);invalid.item.diagram.edges[0].to='missing';assert.throws(()=>assertInstanceContent(invalid))
 invalid.item.diagram=structuredClone(page.item.diagram);invalid.item.chart.html='<script>evil()</script>';assert.throws(()=>assertInstanceContent(invalid))
})

test('V1 保持单图别名兼容，但拒绝无法承载的多图和新型内容',()=>{
 const page=compositionPage(),p=createPackage()
 delete page.item.table;page.item.figures=[firstFigure]
 const spec=resolvePage({page,globalPackage:p})
 assert.equal(spec.renderer,'pre-design-native-html-v1.0');assert.equal(spec.layout.kind,'image-left')
 assert.match(renderNativePage(page,spec),/服务范围示意/)
 page.item.figures=[firstFigure,secondFigure];assert.throws(()=>resolvePage({page,globalPackage:p}),/图片|多图|覆盖/)
 delete page.item.figures;page.item.chart={type:'bar',categories:['甲','乙'],series:[{name:'数量',values:[1,2]}]}
 assert.throws(()=>resolvePage({page,globalPackage:p}),/图表|组合|承载/)
})

test('可复用 V2 导出保留覆盖和设计规则，人工样式仍优先且不携带项目材料',()=>{
 const p=compositionPackage(),page=compositionPage()
 const spec=resolvePage({page,globalPackage:p,globalOverrides:{theme:{accent:'#224477'}},local:{overrides:{theme:{accent:'#334466'}}},manual:{theme:{accent:'#111111'}}})
 assert.equal(spec.theme.accent,'#111111')
 const exported=exportReusable({...page,nativeLayout:spec},'组合资源副本')
 assert.equal(exported.schemaVersion,'pre-design.layout-package.v2')
 assert.deepEqual(exported.canvas,{width:1200,height:1000})
 assert.deepEqual(exported.designProfile,p.designProfile)
 for(const value of [page.item.title,firstFigure.materialId,firstFigure.caption,'composition-page-1','data:image'])assert(!JSON.stringify(exported).includes(value),value)
 assert.doesNotThrow(()=>validatePackage(exported))
})

test('原生页样式属性在 HTML 解析后仍保留字体与 V2 画布比例',()=>{
 const page=compositionPage(),v2=resolvePage({page,globalPackage:compositionPackage()})
 const parsed=new JSDOM(renderNativePage(page,v2)).window.document.querySelector('article')
 assert.equal(parsed.style.aspectRatio,'1200/1000')
 assert.equal(parsed.style.getPropertyValue('--ln-font'),'"Noto Sans CJK SC","Microsoft YaHei",sans-serif')
 const textPage={...page,item:{title:'V1 兼容检查',paragraphs:[],points:[],evidenceIndexes:[]}}
 const v1=resolvePage({page:textPage,globalPackage:createPackage()})
 const legacy=new JSDOM(renderNativePage(textPage,v1)).window.document.querySelector('article')
 assert.equal(legacy.style.getPropertyValue('--ln-font'),'"Noto Sans CJK SC","Microsoft YaHei",sans-serif')
})

test('页面内容在选版后增加时，渲染器仍拒绝旧版式遗漏新内容',()=>{
 const page=compositionPage(),spec=resolvePage({page,globalPackage:compositionPackage()})
 page.item.points.push('后来增加的第五条关键内容')
 assert.throws(()=>renderNativePage(page,spec),/覆盖|遗漏/)
 const legacyPage={...page,item:{title:'旧版检查',paragraphs:[],points:['原有内容'],evidenceIndexes:[]}}
 const legacy=resolvePage({page:legacyPage,globalPackage:createPackage()})
 legacyPage.item.figures=[firstFigure,secondFigure]
 assert.throws(()=>renderNativePage(legacyPage,legacy),/覆盖|图片|组合/)
})

test('默认组合页依据正文长度分配空间，保留足够的图像高度',()=>{
 const page=compositionPage()
 page.item.paragraphs=['保留一条现场结论。']
 page.item.points=['街角的便民服务入口面对居住街巷。','午间联系路径穿过原有开放空间。','到达、等候及使用需求分配给不同场地。']
 const spec=resolvePage({page})
 const slots=Object.fromEntries(spec.layout.slots.map(slot=>[slot.role,slot.rect]))
 assert(slots.body.h>slots.claim.h*2)
 assert(slots.image.h>.25)
})

test('未绑定资源的汇报按场景、关系和计算分配空间，已选版式保留原几何',()=>{
 const photo=compositionPage()
 photo.item={title:'日常活动面向沿街入口',paragraphs:['沿街空间允许居民就近到达。'],points:['社区活动可从街边进入','室内空间面向院落'],evidenceIndexes:[0],figure:firstFigure}
 const scene=resolvePage({page:photo})
 assert.equal(scene.platformReportLayout,'scene')
 const [sceneImage]=scene.layout.slots.filter(slot=>slot.role==='image')
 assert(sceneImage.rect.w>.55&&sceneImage.rect.h>.60)
 const mixed=structuredClone(photo)
 mixed.item.diagram={direction:'horizontal',visualApproach:'logic',nodes:[{id:'street',label:'街边活动'},{id:'entry',label:'开放入口'}],edges:[{from:'street',to:'entry'}]}
 const paired=resolvePage({page:mixed})
 assert.equal(paired.platformReportLayout,'scene-route')
 const image=paired.layout.slots.find(slot=>slot.role==='image').rect,diagram=paired.layout.slots.find(slot=>slot.role==='diagram').rect
 assert(diagram.w>.85&&diagram.y>=image.y+image.h)
 const data={...photo,item:{title:'现金流覆盖固定费用',paragraphs:['按四档出租率测算。'],points:['年租金480元每平方米','固定费用240万元'],evidenceIndexes:[0],table:{
  columns:['指标','60%','70%','80%','90%'],rows:[['年收入','230.4','268.8','307.2','345.6'],['净额','−9.6','28.8','67.2','105.6'],['固定费用','240','240','240','240'],['可租面积','4800','5600','6400','7200']],
 }}}
 const measure=resolvePage({page:data})
 assert.equal(measure.platformReportLayout,'data')
 assert(measure.layout.slots.find(slot=>slot.role==='table').rect.y<.4)
 assert.equal(resolvePage({page:photo,globalPackage:createPackage()}).platformReportLayout,undefined)
})

test('原比例单图选通高半幅或通栏，连续多图各有独立等高槽',()=>{
 const build=(figures,number=2)=>({id:'scene',number,item:{title:'公共空间与入口',paragraphs:['沿街空间面向居民开放。'],points:['共享活动区衔接入口'],evidenceIndexes:[0],figures:figures.map(({materialId,caption})=>({materialId,caption}))},nativeAssets:{images:figures}})
 const a={...firstFigure,format:'raster',width:800,height:900,dataUrl:'data:image/webp;base64,YQ=='}
 const b={...secondFigure,format:'raster',width:1600,height:900,dataUrl:'data:image/webp;base64,Yg=='}
 const slots=spec=>spec.layout.slots.filter(slot=>slot.role==='image')
 const portrait=resolvePage({page:build([a])})
 assert.equal(portrait.platformReportLayout,'scene-half')
 const [panel]=slots(portrait)
 assert.equal(panel.rect.y,0)
 assert.equal(panel.rect.h,1)
 assert.equal(panel.rect.w,.5)
 assert.equal(panel.style.fit,'contain')
 const wide=resolvePage({page:build([{...a,width:1600,height:480}])})
 assert.equal(wide.platformReportLayout,'scene-strip')
 assert.equal(slots(wide)[0].rect.w,1)
 const array=resolvePage({page:build([{...a,width:1600,height:900},b])})
 assert.equal(array.platformReportLayout,'scene-row')
 assert.equal(slots(array).length,2)
 assert.equal(slots(array)[0].rect.h,slots(array)[1].rect.h)
 assert.equal(slots(array)[1].index,1)
 assert.equal(slots(array).reduce((sum,slot)=>sum+slot.rect.w,0),1)
 const map=resolvePage({page:build([{...a,caption:'规划红线及图例'}])})
 assert.equal(map.platformReportLayout,'scene')
 assert.equal(slots(map)[0].style.fit,'contain')
})

test('正式汇报移除页脚，以前的来源信息保留在试排',()=>{
 const page={...compositionPage(),number:924,chapterTitle:'现场分析'}
 for(const spec of [resolvePage({page}),resolvePage({page:{...page,item:{title:'结论',paragraphs:[],points:['步行通道'],evidenceIndexes:[]}},globalPackage:createPackage()})]){
  const renderPage=spec.layout.kind==='composition'?page:{...page,item:{title:'结论',paragraphs:[],points:['步行通道'],evidenceIndexes:[]}}
  const doc=new JSDOM(renderNativePage({...renderPage,finalVisual:true},spec)).window.document
  assert.equal(doc.querySelector('.ln-source'),null)
  assert.doesNotMatch(doc.body.textContent,/924|现场分析/)
  assert.match(renderNativePage(renderPage,spec),/现场分析/)
 }
})

test('平台插图 ID 支持模型实际使用的大写字母与下划线，保留原标识供逐图修订',()=>{
 const first={id:'hall_axis',kind:'effect',caption:'共享大厅',textAnchor:'共享大厅',prompt:'一张连续的大厅场景'}
 const second={...first,id:'courtyardView',caption:'林下庭院',textAnchor:'林下庭院',prompt:'一张独立的庭院场景'}
 assert.deepEqual(nativeIllustrationsSchema.parse([first,second]).map(image=>image.id),['hall_axis','courtyardView'])
 assert.equal(nativeIllustrationsSchema.safeParse([first,{...second,id:first.id}]).success,false)
 assert.equal(nativeIllustrationsSchema.safeParse([{...first,id:'hall/axis'}]).success,false)
})

test('a verified original raster refits an unbound legacy image-left slot at its own aspect ratio',async()=>{
 const {fitOriginalPhotoCandidate}=await import('../src/workflow-visual-store.mjs')
 const sourceHash='a'.repeat(64)
 const figure={...firstFigure,source:'project',caption:'群山围合的水面'}
 const item={title:'水面与丘陵',paragraphs:['水面形态保留。'.repeat(16),'本页不推定具体界线。'],points:['视线落在山水关系','说明丘陵背景','记录可见视觉前景'],evidenceIndexes:[1],figure,
  pageIntent:{purpose:'说明山水关系',relationship:'overview',visualPriority:'balanced'},presentation:{layout:'image-left',visualAnchor:figure.caption}}
 const page={id:'verified-single-photo',item,number:2,layout:'image-left',finalVisual:true}
 const asset={...firstFigure,source:'project',sourceHash,format:'raster',width:800,height:1130,dataUrl:'data:image/webp;base64,YQ==',
  provenance:{source:'project',materialId:figure.materialId,sourceHash}}
 page.nativeLayout=resolvePage({page,manual:{theme:{}}})
 assert.equal(page.nativeLayout.layout.kind,'image-left')
 assert.equal(page.nativeLayout.platformReportLayout,undefined)
 page.nativeAssets={images:[asset],image:asset}
 const good=await fitOriginalPhotoCandidate(page)
 assert.equal(good.nativeLayout.platformReportLayout,'scene-half')
 assert.deepEqual(good.item,item);assert.strictEqual(good.nativeAssets,page.nativeAssets)
 const explicit={...page,protectedLayout:{layoutId:'image-left'}}
 assert.strictEqual(await fitOriginalPhotoCandidate(explicit),explicit)
 const badAsset={...asset,provenance:{...asset.provenance,sourceHash:'b'.repeat(64)}}
 const unverified={...page,nativeAssets:{images:[badAsset],image:badAsset}}
 assert.strictEqual(await fitOriginalPhotoCandidate(unverified),unverified)
})
