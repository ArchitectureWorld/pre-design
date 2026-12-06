import test from 'node:test'
import assert from 'node:assert/strict'
import {compileSiteSections,readSiteDesign} from '../src/workflow-site-design.mjs'
import {observeSitePlan} from '../src/workflow-site-reference.mjs'
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash,randomUUID} from 'node:crypto'
import sharp from 'sharp'

const points=['一号码头','茶园体验'].map((name,i)=>({id:String(i+1),name,blockId:'outline-08-'+(101+i),brief:{id:'brief-'+i,text:'保留场地地形，拟议设施以低扰动为先。'},aerial:{id:'aerial-'+i,sha256:'a'.repeat(64)}}))
test('管理员的四个独立点位可以同时识读参考图',async t=>{
 const workspace=await mkdtemp(join(tmpdir(),'point-concurrency-'))
 t.after(()=>rm(workspace,{recursive:true,force:true}))
 const id=randomUUID(),folder=join(workspace,'原始资料',id),filename='site.png'
 const bytes=await sharp({create:{width:12,height:12,channels:3,background:'#557788'}}).png().toBuffer()
 await mkdir(folder,{recursive:true})
 const path=join(folder,filename)
 await writeFile(path,bytes)
 const file={id,path,filename,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length}
 const group=Array.from({length:4},(_,i)=>({name:'点位'+i,brief:{text:'已提交的点位说明'},references:[file]}))
 const gate=Promise.withResolvers()
 let calls=0
 const workers={runLayoutReference:async()=>{
  calls++
  await gate.promise
  return {response:JSON.stringify({context:'参考图',views:[{id,scale:'ground',relation:'same-site',anchor:'场所'}]})}
 }}
 const done=observeSitePlan(group,{workspace,id:randomUUID(),account_role:'admin'},
  {query:async()=>[file],workers,signal:new AbortController().signal})
 const deadline=Date.now()+1500
 try{
  while(calls<4&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(calls,4)
 }finally{gate.resolve();await done}
})
function plan(point){
 return {id:point.id,summary:'既有地形保持连续，拟设置可撤除的步行体验设施。',features:['以既有步道组织到达','设置小型驻足空间'],concept:'浅色步道连接入口与轻型木构观察亭。',lighting:'采用低位、遮光的步道照明。',camera:'站在入口沿步道面向观察亭。',views:{
  day:'拟议步道串联入口和观察空间。',night:'低位灯带标识主要通行路径。',eye:'从步道入口可以辨认小型观察亭。'
 },limitations:['位置须按实际竣测和主管部门要求核对。']}
}

test('点位方案必须逐项作答，每点独立编节并保留原航拍和三种效果页',()=>{
 const input=JSON.stringify({points:points.map(plan)})
 const result=readSiteDesign(input,points)
 const compiled=compileSiteSections({evidence:[],blocks:[]},points,result)
 assert.equal(compiled.blocks.length,2)
 for(const [i,block] of compiled.blocks.entries()){
  assert.equal(block.title,points[i].name)
  assert.equal(block.chapterId,'08')
  assert.equal(block.items[0].figure.materialId,points[i].aerial.id)
  assert.deepEqual(block.items.slice(1).map(item=>item.illustration.siteView.role),['day','night','eye'])
  assert(block.items.slice(1).every(item=>item.illustration.siteView.aerialId===points[i].aerial.id))
 }
 assert.throws(()=>readSiteDesign(JSON.stringify({points:[plan(points[0])]}),points),/逐一/)
})

test('同点位夜景和人视须携带同一日景的任务和图像哈希',async()=>{
 const {assertSiteViewLineage}=await import('../src/workflow-site-design.mjs')
 const {blocks}=compileSiteSections({evidence:[],blocks:[]},points,points.map(plan))
 const views=blocks[0].items.slice(1).map((item,i)=>({item,nativeAssets:{generated:{illustration:{
   promptId:'prompt-'+i,sha256:'hash-'+i,lineage:{...item.illustration.siteView,...(i?{dayPromptId:'prompt-0',daySha256:'hash-0'}:{})}
 }}}}))
 assert.doesNotThrow(()=>assertSiteViewLineage(views))
 views[2].nativeAssets.generated.illustration.lineage.dayPromptId='other-point'
 assert.throws(()=>assertSiteViewLineage(views),/同一日景/)
})

test('夜景光照校验能阻止近似日景和不可辨认的全黑图',async()=>{
 const sharp=(await import('sharp')).default
 const {nightLightingCheck}=await import('../src/workflow-visual-media.mjs')
 const image=async gray=>{
  const data=await sharp({create:{width:24,height:18,channels:3,background:{r:gray,g:gray,b:gray}}}).webp().toBuffer()
  return {dataUrl:'data:image/webp;base64,'+data.toString('base64')}
 }
 const day=await image(145)
 assert.equal((await nightLightingCheck(day,await image(140))).accepted,false)
 assert.equal((await nightLightingCheck(day,await image(3))).accepted,false)
 assert.equal((await nightLightingCheck(day,await image(61))).accepted,true)
})

test('局部母图取景只作用于人视图，保留日夜鸟瞰的原参考',()=>{
 const eyeFocus={x:.45,y:.58,w:.35,h:.36}
 const cropped=[{...points[0],eyeFocus}]
 const {blocks}=compileSiteSections({evidence:[],blocks:[]},cropped,[plan(cropped[0])])
 const views=blocks[0].items.slice(1).map(item=>item.illustration.siteView)
 assert.deepEqual(views.map(view=>view.eyeFocus),[undefined,undefined,eyeFocus])
 assert(views.every(view=>view.aerialId===points[0].aerial.id))
})

test('视觉判定与原件逐张对应，从广域开始，同时排除不确定共址的意向图',async()=>{
 const {selectSiteReferences}=await import('../src/workflow-site-reference.mjs')
 const refs=Array.from({length:4},(_,i)=>({id:'76f1adfe-cee6-4ea1-9a08-fd07ef4c91a'+i,sha256:'f'.repeat(64)}))
 const point={...points[0],aerial:undefined,references:refs}
 const views=[
  {id:refs[0].id,scale:'ground',relation:'same-site',anchor:'入口和栏杆可辨认'},
  {id:refs[1].id,scale:'aerial',relation:'context-only',anchor:'另一处岸边的意向照片'},
  {id:refs[2].id,scale:'exterior',relation:'same-site',anchor:'栏杆与下方入口连续'},
  {id:refs[3].id,scale:'interior',relation:'uncertain',anchor:'无法辨认与入口的关系'},
 ]
 const input={context:'入口栏杆相同，室内位置不清楚。',views}
 const ranked=selectSiteReferences(point,input)
 assert.equal(ranked.aerial.id,refs[2].id)
 assert.equal(ranked.ground.id,refs[0].id)
 assert.equal(ranked.observation.scale,'exterior')
 assert.throws(()=>selectSiteReferences(point,{...input,views:views.slice(1)}),/逐张/)
 const scene=plan(ranked)
 delete scene.views.night
 const result=readSiteDesign(JSON.stringify({points:[scene]}),[ranked])
 const {blocks}=compileSiteSections({evidence:[],blocks:[]},[ranked],result)
 assert.match(blocks[0].items[1].title,/外部场景/)
 assert.match(blocks[0].items[0].figure.caption,/现状参考/)
 assert.equal(blocks[0].items.length,3)
})

test('没有实景的研究建议生成文本母图并继承已核验证据',()=>{
 const point={id:'ca8bd455-d65e-44ef-bfe4-885a9ba8c2e4',name:'谷口休憩节点',blockId:'outline-08-107',proposal:{evidenceIndexes:[0]}}
 const scene=plan(point)
 delete scene.views.night
 const evidence=[{kind:'content',summary:'谷口有人行路径'}]
 const {blocks}=compileSiteSections({evidence,blocks:[]},[{...point,proposal:{...point.proposal,blockId:'outline-08-1'}}],[scene])
 const [overview,detail]=blocks[0].items
 assert.equal(overview.figure,undefined)
 assert.equal(overview.illustration.siteView.scale,'concept')
 assert.equal(overview.illustration.siteView.aerialId,undefined)
 assert.equal(detail.illustration.siteView.role,'eye')
 assert.deepEqual(overview.evidenceIndexes,[0])
})
