import assert from 'node:assert/strict'
import test from 'node:test'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {renderVisualDeck,visualPageMarkup} from '../src/workflow-visual-view.mjs'
import {createWorkflowVisualMedia} from '../src/workflow-visual-media.mjs'
import {renderGraphicReference} from '../src/workflow-visual-reference.mjs'
import {mediaTheme} from '../src/workflow-visual-theme.mjs'
import {createTestDb} from './support/dossier-db.mjs'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'

const diagram={
 title:'用户提交到审核',
 direction:'horizontal',
 nodes:[{id:'submit',label:'提交'},{id:'review',label:'审核'}],
 edges:[{from:'submit',to:'review',label:'进入审核'}],
}
const pageFor=item=>{
 const page={id:'visual-page-fixture',number:1,chapterTitle:'流程',sectionTitle:'流程',itemCount:1,item:{title:'项目流程',paragraphs:[],points:[],evidenceIndexes:[],...item}}
 return {...page,nativeLayout:resolvePage({page})}
}
test('预览和导出用一张模型位图呈现完整流程图，旧背景没有可展示的流程图',()=>{
 const page=pageFor({diagram})
 const old={dataUrl:'data:image/png;base64,b2xk',provider:'Comfyui-PIC',model:'Klein',promptId:'old',presentation:'model-backdrop-verified-overlay-v1'}
 const legacyPage={...page,nativeAssets:{generated:{diagram:old}}}
 const legacy=renderVisualDeck({projectName:'测试',version:1,pages:[legacyPage],renderedHtml:'<main data-visual-presentation="content-only-v1"><i data-verified-edge="old"></i></main>'})
 assert.doesNotMatch(legacy,/<svg\b|image\/svg\+xml|data-verified-edge|data-verified-node|data:image\/png;base64,b2xk/)
 const asset={...old,dataUrl:'data:image/png;base64,aGVsbG8=',promptId:'full',presentation:'model-full-graphic-v1'}
 const full={...page,nativeAssets:{generated:{diagram:asset}}}
 for(const html of [visualPageMarkup(full),visualPageMarkup({...full,nativeLayout:undefined}),renderVisualDeck({projectName:'测试',version:2,pages:[full]})]){
  assert.equal([...html.matchAll(/<img[^>]*src="data:image\/png;base64,aGVsbG8="/g)].length,1)
  assert.doesNotMatch(html,/<svg\b|image\/svg\+xml|data-verified-edge|data-verified-node|ln-evidence-flow|<li>提交/)
 }
})

test('精确折线由真实数据渲染，成果不包含内联 SVG',()=>{
 const html=visualPageMarkup(pageFor({chart:{type:'line',categories:['甲','乙','丙'],series:[{name:'面积',values:[-2,6,3]}]}}))
 assert.doesNotMatch(html,/<svg\b|image\/svg\+xml/i)
 assert.match(html,/<span>-2<\/span>/)
 assert.match(html,/<span>6<\/span>/)
 assert.match(html,/<span>3<\/span>/)
})

test('成果预览和旧 HTML 下载均不展示资料、连线依据和内部说明',()=>{
 const page=pageFor({diagram,evidenceIndexes:[0],presentation:{layout:'points',note:'内部制作提示样本'}})
 const asset={dataUrl:'data:image/png;base64,aGVsbG8=',provider:'Comfyui-PIC',model:'Klein',promptId:'fixture',presentation:'model-full-graphic-v1'}
 page.nativeAssets={generated:{diagram:asset}}
 const legacy={projectName:'测试',version:1,pages:[page],evidence:[{filename:'不应出现在图文中的文件',locator:'附录'}],renderedHtml:'<article>资料 [1]<details><summary>连线依据</summary></details></article>'}
 for(const html of [visualPageMarkup(page),renderVisualDeck(legacy),renderVisualDeck({...legacy,renderedHtml:undefined})]){
  assert.match(html,/data:image\/png;base64,aGVsbG8=/)
  assert.match(html,/项目流程/)
  assert.doesNotMatch(html,/资料|连线依据|生图画面|生图示意|核验连线|内部制作提示样本|不应出现在图文中的文件/)
  assert.doesNotMatch(html,/<details\b/)
 }
 const fallback=visualPageMarkup({...page,nativeLayout:undefined,item:{...page.item,illustration:{caption:'审阅期示意备注'},figure:{caption:'资料说明备注'}}})
 assert.match(fallback,/项目流程/)
 assert.doesNotMatch(fallback,/资料|说明备注|示意备注|连线依据/)
})

test('生图保存位图回执，重新生成成果复用同一次实际出图',async t=>{
 const env=await createTestDb();t.after(env.close)
 const calls=[]
 const image=await sharp({create:{width:80,height:64,channels:3,background:'#376499'}}).png().toBuffer()
 const prepare=await createWorkflowVisualMedia(env.db,{getClient:async()=>({
  async probe(options){assert.equal(options.mode,'edit');calls.push('probe');return {ready:true}},
  async uploadImage({data,contentType}){assert.equal(contentType,'image/png');assert.deepEqual(data,image);calls.push('upload');return {referenceImage:'pre-design/guide.png'}},
  async submit(compiled){assert.equal(compiled.metadata.mode,'edit');assert.equal(compiled.workflow['133'].inputs.image,'pre-design/guide.png');assert.match(compiled.workflow['28'].inputs.value,/提交.*审核/s);assert(compiled.workflow['128:107'].inputs.denoise>0);calls.push('submit');return {promptId:'test-prompt-id'}},
  async wait(id){assert.equal(id,'test-prompt-id');calls.push('wait');return {images:[{data:image,format:'png'}]}},
 }),renderReference:async()=>image})
 const page={...pageFor({diagram}),itemId:'fixture'},project={id:randomUUID()},draft={id:randomUUID()}
 const [first]=await prepare([page],project,draft)
 const [next]=await prepare([page],project,draft)
 assert.deepEqual(calls,['probe','upload','submit','wait'])
 assert.deepEqual(first.nativeAssets.generated.diagram,next.nativeAssets.generated.diagram)
 assert.match(visualPageMarkup(first),/data:image\/webp;base64,/)
 assert.equal(first.nativeAssets.generated.diagram.model,'Klein')
})

test('明确的逻辑图由 ELK 排版，沿用原有标签和连线，无需调生图模型',async t=>{
 const env=await createTestDb();t.after(env.close)
 const prepare=await createWorkflowVisualMedia(env.db,{getClient:async()=>assert.fail('逻辑图不需要图像模型')})
 const logic={...diagram,visualApproach:'logic'}
 const [page]=await prepare([{...pageFor({diagram:logic}),itemId:'logic'}],{id:randomUUID()},{id:randomUUID()})
 const asset=page.nativeAssets.generated.diagram
 assert.equal(asset.engine,'elkjs')
 const svg=Buffer.from(asset.dataUrl.split(',')[1],'base64').toString()
 assert.match(svg,/提交.*审核/s)
 assert.match(svg,/data-relation="submit:review"/)
 assert.match(visualPageMarkup(page),/ln-logic-diagram.*data:image\/svg\+xml;base64/)
})

test('浅比较使用阅读分组，多项多维对照保留原值和表格',()=>{
 const compact=pageFor({table:{columns:['对象','条件','策略','附件出处'],rows:[['东侧','已有通道','轻介入','材料第1行'],['西侧','保留原址','错时安排','材料第2行']]}})
 const html=visualPageMarkup(compact)
 assert.match(html,/reading-groups/)
 assert.match(html,/错时安排/)
 assert.doesNotMatch(html,/附件出处|材料第1行/)
 assert.doesNotMatch(html,/<table\b/)
 const dense=pageFor({table:{columns:['节点','时间','面积','数量','价格'],rows:Array.from({length:4},(_,i)=>['节点'+i,'上午','35','2','7'])}})
 const matrix=visualPageMarkup(dense)
 assert.match(matrix,/<table\b/)
 assert.match(matrix,/节点3/)
})

test('插图采用最终版式色调与图片槽的比例，同样的图跨稿复用',async t=>{
 const env=await createTestDb();t.after(env.close)
 const image=await sharp({create:{width:80,height:64,channels:3,background:'#376499'}}).png().toBuffer()
 const submitted=[]
 const controller=new AbortController(),policy={revision:6},seenPolicies=[],progress=[]
 const prepare=await createWorkflowVisualMedia(env.db,{getClient:async options=>{
  seenPolicies.push(options)
  return {
   async probe(){return {ready:true}},
   async submit(compiled,{signal}={}){assert.equal(signal,controller.signal);submitted.push(compiled);return {promptId:'illustration-'+submitted.length}},
   async wait(_id,{signal}={}){assert.equal(signal,controller.signal);return {images:[{data:image,format:'png'}]}},
  }
 }})
 const illustration={kind:'example',caption:'滨水活动',prompt:'水岸活动的概念示意'}
 const page={...pageFor({illustration}),itemId:'fixture-theme'},project={id:randomUUID()}
 page.nativeLayout.theme={...page.nativeLayout.theme,background:'#fff4e1',accent:'#a04824'}
 page.nativeLayout.layout.slots.find(s=>s.role==='image').rect={x:.05,y:.3,w:.2,h:.5}
 const imageEvidence={sourceHash:'original',dataUrl:'data:image/png;base64,'+image.toString('base64')}
 page.nativeAssets={images:[imageEvidence]}
 const options={signal:controller.signal,policy,report:value=>progress.push(value.stage)}
 const [a]=await prepare([page],project,{id:randomUUID()},options)
 const [b]=await prepare([page],project,{id:randomUUID()},options)
 assert.equal(submitted.length,1)
 assert.deepEqual(seenPolicies,[policy])
 assert(progress.includes('generating_visual_media'))
 assert.match(submitted[0].workflow['28'].inputs.value,/#fff4e1.*#a04824/s)
 assert(submitted[0].metadata.height>submitted[0].metadata.width)
 assert.deepEqual(a.nativeAssets.images,[imageEvidence])
 assert.equal(a.nativeAssets.generated.illustration.sha256,b.nativeAssets.generated.illustration.sha256)
 page.nativeLayout.theme.accent='#22604b'
 await prepare([page],project,{id:randomUUID()},options)
 assert.equal(submitted.length,2)
 assert.match(submitted[1].workflow['28'].inputs.value,/#22604b/)
})

test('逻辑图读取最终版式主题色并在主题改变时重新排版',async t=>{
 const env=await createTestDb();t.after(env.close)
 const prepare=await createWorkflowVisualMedia(env.db,{getClient:async()=>assert.fail('逻辑图不需要图像模型')})
 const page={...pageFor({diagram:{...diagram,visualApproach:'logic'}}),itemId:'theme-vector'},project={id:randomUUID()},draft={id:randomUUID()}
 page.nativeLayout.theme={...page.nativeLayout.theme,background:'#fff4e1',accent:'#a04824',ink:'#372d22'}
 const [first]=await prepare([page],project,draft)
 const asset=first.nativeAssets.generated.diagram
 const svg=Buffer.from(asset.dataUrl.split(',')[1],'base64').toString()
 assert.match(svg,/#a04824/)
 assert.match(svg,/#372d22/)
 page.nativeLayout.theme.accent='#22604b'
 const [second]=await prepare([page],project,draft)
 assert.notEqual(asset.sha256,second.nativeAssets.generated.diagram.sha256)
})

test('真实 Chromium 绘制的参考图中，纸面色与路径色采用版式主题',async()=>{
 const theme=mediaTheme({theme:{background:'#fff4e1',accent:'#a04824',ink:'#372d22',muted:'#675e4e'}})
 const png=await renderGraphicReference({diagram},'diagram',undefined,{theme})
 const {data,info}=await sharp(png).raw().toBuffer({resolveWithObject:true})
 assert.deepEqual([...data.subarray(0,3)],[255,244,225])
 let route=false
 for(let i=0;i<data.length;i+=info.channels){
  if(data[i]===160&&data[i+1]===72&&data[i+2]===36){route=true;break}
 }
 assert(route,'缩图参考需要保留实际主题路径色')
})

test('两张场景分别出图并使用各自回执、图注、流程节点和正文',async t=>{
 const env=await createTestDb()
 t.after(env.close)
 const submitted=[]
 const prepare=await createWorkflowVisualMedia(env.db,{getClient:async()=>({
  probe:async()=>({ready:true}),
  async submit(compiled){
   assert.equal(compiled.metadata.mode,'generate')
   submitted.push(compiled.workflow['28'].inputs.value)
   return {promptId:String(submitted.length)}
  },
  async wait(id){
   const background=id==='1'?'#7893a7':'#8f705b'
   const data=await sharp({create:{width:100,height:100,channels:3,background}}).png().toBuffer()
   return {images:[{data,format:'png'}]}
  },
 })})
 const item={title:'街区步行到达',paragraphs:['街边入口接入共享庭院。'],points:[],evidenceIndexes:[0],diagram:{
  visualApproach:'logic',direction:'horizontal',nodes:[{id:'entry',label:'街边入口'},{id:'court',label:'共享庭院'}],edges:[{from:'entry',to:'court'}],
 },illustrations:[
  {id:'gate',kind:'effect',caption:'街边入口的半开放门廊',textAnchor:'街边入口',nodeId:'entry',prompt:'A shaded doorway on a narrow high street.'},
  {id:'yard',kind:'effect',caption:'共享庭院的林下座席',textAnchor:'共享庭院',nodeId:'court',prompt:'Benches under trees in a compact enclosed courtyard.'},
 ]}
 const project={id:randomUUID()},draft={id:randomUUID()}
 const page={...pageFor(item),itemId:'multi'}
 const [first]=await prepare([page],project,draft)
 const assets=first.nativeAssets.generated
 assert.equal(submitted.length,2)
 assert.match(submitted[0],/doorway.*街边入口/s)
 assert.doesNotMatch(submitted[0],/courtyard/)
 assert.match(submitted[1],/courtyard.*共享庭院/s)
 assert.notEqual(assets['illustration-gate'].sha256,assets['illustration-yard'].sha256)
 const html=visualPageMarkup(first,{imageAnnotations:true})
 assert.match(html,/data-visual-media="figure-0"><figcaption data-scene-node="entry"><strong class="ln-copy-anchor" data-short-phrase>街边入口<\/strong>的半开放门廊/)
 assert.match(html,/data-visual-media="figure-1"><figcaption data-scene-node="court"><strong class="ln-copy-anchor" data-short-phrase>共享庭院<\/strong>的林下座席/)
 assert.match(html,/class="ln-copy-anchor" data-short-phrase>共享庭院/)
 assert.match(html,/ln-logic-diagram/)
 assert.doesNotMatch(html,/data-layout-slot="source"/)
 const stale={projectName:'测试',version:1,pages:[first],renderedHtml:'<main data-visual-presentation="content-only-v5"><footer>924</footer></main>'}
 assert.doesNotMatch(renderVisualDeck(stale),/<footer>924/)
 const revised={...page,item:{...item,illustrations:[{...item.illustrations[0],prompt:'A recessed doorway on a narrow high street.'},item.illustrations[1]]},
  reuseGenerated:{'illustration-yard':assets['illustration-yard']}}
 const [second]=await prepare([revised],project,draft)
 assert.equal(submitted.length,3)
 assert.equal(second.nativeAssets.generated['illustration-yard'].promptId,'2')
 assert.equal(second.nativeAssets.generated['illustration-gate'].promptId,'3')
 assert.equal(second.reuseGenerated,undefined)
})

test('没有现场照片时用文生图建立母图和地面构图，再以同一母图匹配近景',async t=>{
 const env=await createTestDb();t.after(env.close)
 const images=await Promise.all(['#739778','#657186','#987765'].map(background=>
  sharp({create:{width:96,height:72,channels:3,background}}).png().toBuffer()))
 const modes=[],uploads=[],workflows=[]
 const prepare=await createWorkflowVisualMedia(env.db,{getClient:async()=>({
  async probe(){return {ready:true}},
  async submit(compiled){modes.push(compiled.metadata.mode);workflows.push(compiled.workflow);return {promptId:'site-'+modes.length}},
  async uploadImage(original){uploads.push(original);return {referenceImage:'pre-design/ref-'+uploads.length+'.webp'}},
  async wait(){return {images:[{data:images[modes.length-1],format:'png'}]}},
 })})
 const pointId=randomUUID()
 const make=(role,index)=>({...pageFor({illustration:{kind:'effect',caption:'谷口休憩节点',
  prompt:'林荫步道与休憩座椅',siteView:{role,roles:['day','eye'],scale:'concept',pointId,
   concept:'两名游客在林荫步道旁的木座椅停留。',lighting:'柔和日光。',camera:'从步道近处观察。'}}}),
  id:'site-image-'+index,itemId:'site-image-'+index,number:index})
 const [wide,near]=await prepare([make('day',1),make('eye',2)],{id:randomUUID()},{id:randomUUID()})
 assert.deepEqual(modes,['generate','generate','edit'])
 assert.equal(uploads.length,2)
 assert.match(workflows[1]['28'].inputs.value,/1\.6 meters/)
 assert.deepEqual(workflows[2]['128:107'].inputs.latent_image,['151',0])
 assert.deepEqual(workflows[2]['127:146'].inputs['images.image1'],['152',0])
 assert.equal(wide.nativeAssets.generated.illustration.workflow,'flux3-klein-t2i')
 assert.equal(near.nativeAssets.generated.illustration.lineage.daySha256,wide.nativeAssets.generated.illustration.sha256)
 assert.equal(near.nativeAssets.generated.illustration.lineage.cameraBasis,'ground-composition')
})
