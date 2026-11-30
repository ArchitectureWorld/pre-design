import test from 'node:test'
import assert from 'node:assert/strict'
import {applyImageEdits,imageEditTargets} from '../src/workflow-image-revision.mjs'
import {isCurrentAnnotation} from '../src/workflow-ui.js'
const original={id:'inserted-item-2',title:'临湖酒店',illustration:{kind:'effect',caption:'人视图',prompt:'原始镜头',siteView:{role:'eye',pointId:'site'}},paragraphs:['正文'],points:[]}
const base={blocks:[{id:'inserted',items:[original],internalNotes:['内部备注']}],evidence:[{kind:'content'}]}
const notes=[{blockId:'inserted',itemIds:[original.id],notes:[{kind:'image',itemId:original.id,mediaId:'figure-0',text:'调整光线'}]}]
test('按发布页改图只替换目标提示词，点位母图关系、内容、依据保持一致',()=>{
 const targets=imageEditTargets(base,notes)
 const edit={itemId:original.id,mediaId:'figure-0',prompt:'傍晚的光线'}
 const revised=applyImageEdits(JSON.stringify({edits:[edit]}),base,targets)
 assert.deepEqual(revised.blocks[0].items[0],{...original,illustration:{...original.illustration,prompt:edit.prompt}})
 assert.deepEqual(revised.evidence,base.evidence)
 for(const edits of [[],[edit,edit],[{...edit,itemId:'other'}],[{...edit,prompt:original.illustration.prompt}]])assert.throws(()=>applyImageEdits(JSON.stringify({edits}),base,targets))
})
test('仍待处理的旧版批注保留旧出处，提交只选择当前成果的批注',()=>{
 const project={outline:{version:17,status:'confirmed'},workflow:{current:{id:'draft'},visuals:{current:{id:'V9'}}}}
 const ref={workflowDraftId:'draft',visualId:'V9',outlineVersion:17}
 assert.equal(isCurrentAnnotation({reference:ref},project),true)
 assert.equal(isCurrentAnnotation({reference:{...ref,visualId:'V6'}},project),false)
 assert.equal(isCurrentAnnotation({reference:{...ref,workflowDraftId:'other'}},project),false)
})

test('局部调光指令继承已确认画面主体，避免仅描述光线导致正文与图脱节',()=>{
 const frozen={...original,presentation:{visualAnchor:'临湖酒店'}}
 const d={...base,blocks:[{...base.blocks[0],items:[frozen]}]}
 const targets=imageEditTargets(d,notes)
 const revised=applyImageEdits(JSON.stringify({edits:[{itemId:frozen.id,mediaId:'figure-0',prompt:'改为温暖的夕照。'}]}),d,targets)
 assert.match(revised.blocks[0].items[0].illustration.prompt,/临湖酒店/)
})

test('改图换稿完整继承已经设置的本页版式、主题与显式文字映射',async()=>{
 const {createLayoutLibrary}=await import('../src/layout-library/store.mjs')
 const {packageDigest}=await import('../src/layout-library/contract.mjs')
 const updated={...original,illustration:{...original.illustration,prompt:'新灯光'}}
 const pageId='visual-page-'+original.id
 const binding={global:null,globalOverrides:{theme:{accent:'#334455'}},local:{[pageId]:{overrides:{layoutId:'page-layout'}}},manual:{[pageId]:{theme:{bodySize:26}}},contentMappings:{[pageId]:{sourceFingerprint:packageDigest(original),entries:[]}},reviewPageIds:[]}
 const db={query:async sql=>({rows:sql.startsWith('SELECT * FROM layout_project_bindings')?[{draft_id:'old',revision:7,document:binding}]:[]})}
 const library=await createLayoutLibrary(db)
 const next=await library.previewCarryBindings({id:'project'},{id:'old',document:base},{id:'new',generationMode:'one-pass',imageRevision:{pageIds:[pageId]},blocks:[{...base.blocks[0],items:[updated]}]})
 assert.deepEqual(next.local,binding.local);assert.deepEqual(next.manual,binding.manual)
 assert.deepEqual(next.globalOverrides,binding.globalOverrides)
 assert.equal(next.contentMappings[pageId].sourceFingerprint,packageDigest(updated))
})
