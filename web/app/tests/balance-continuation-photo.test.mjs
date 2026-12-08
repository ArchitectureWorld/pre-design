import test from 'node:test'
import a from 'node:assert/strict'
import {balanceContinuationPhoto,continuationPhotoBalance,onlyPhotoLayoutChanged,photoBalanceTarget} from '../src/balance-source-photo-preview.mjs'
const rows=[['A','1'],['B','2'],['C','3'],['D','4'],['E','5']], table={columns:['项','值'],rows}
const hash='1'.repeat(64), m='photo-123', caption='坡地林缘过渡'
const item={id:'approved-item-1',title:'地形',table,evidenceIndexes:[2],researchRefs:[{taskId:'approved',conclusionIndexes:[1]}]}
const r=(role,y,h)=>({role,rect:{x:.04,y,w:.92,h},style:{fontSize:22}})
const page={id:'p-table-2',itemId:item.id,blockId:'approved',hierarchyNumber:'2.4.1',tablePart:{part:2,parts:2,sourcePageId:'p',rowStart:3,rowEnd:5},finalVisual:true,
 nativeAssets:{images:[{source:'project',format:'raster',materialId:m,sourceHash:hash,width:800,height:1200,provenance:{source:'project',materialId:m,sourceHash:hash}}]},
 item:{...item,table:{...table,rows:rows.slice(3)},paragraphs:[caption+'。'],points:[],figure:{source:'project',materialId:m,caption,textAnchor:caption}},
 nativeLayout:{renderer:'pre-design-native-html-v2.0',canvas:{width:1600,height:900},platformStructuredDefault:true,manual:{theme:{}},layout:{kind:'composition',slots:[r('title',.05,.13),r('claim',.21,.18),r('image',.414,.506),r('table',.414,.506),r('source',.92,.05)]}}}
const lead={...page,id:'p',nativeAssets:undefined,tablePart:{...page.tablePart,part:1,rowStart:0,rowEnd:3},item:{...item,table:{...table,rows:rows.slice(0,3)}}}
const source={id:'v',draftId:'d',reviewPreview:true,layoutBindingRevision:0,pages:[lead,page]}
const draft={id:'d',blocks:[{id:'approved',items:[item]}]}
const opts={sourceVisualId:'v',pageId:page.id,bindingRevision:0,expectedItemDigest:JSON.stringify(page.item),sourceAssetHash:hash}
const defaults={revision:0,draftId:null}
test('larger visible original and larger table text, no crop or changed content',()=>{
 const b=balanceContinuationPhoto(page)
 a.equal(b.nativeLayout.platformReportLayout,continuationPhotoBalance)
 a.equal(b.nativeLayout.layout.slots.find(s=>s.role==='image').style.align,'center')
 a.equal(b.nativeLayout.layout.slots.find(s=>s.role==='table').style.fontSize,29)
 a.strictEqual(b.item,page.item)
 a.strictEqual(b.nativeAssets,page.nativeAssets)
 a.equal(photoBalanceTarget(source,draft,defaults,opts,JSON.stringify),page)
 a.ok(onlyPhotoLayoutChanged([lead,page],[lead,b],page.id))
 a.equal(onlyPhotoLayoutChanged([lead,page],[lead,{...b,item:{...b.item,title:'changed'}}],page.id),false)
})
test('protect bindings, evidence, paired rows, current bytes and replay',()=>{
 a.equal(photoBalanceTarget(source,draft,{...defaults,local:{p:{}}},opts,JSON.stringify),null)
 a.equal(photoBalanceTarget(source,draft,defaults,{...opts,sourceAssetHash:'2'.repeat(64)},JSON.stringify),null)
 a.equal(photoBalanceTarget(source,{...draft,blocks:[]},defaults,opts,JSON.stringify),null)
 a.equal(photoBalanceTarget({...source,pages:[page,lead]},draft,defaults,opts,JSON.stringify),null)
 a.equal(balanceContinuationPhoto(balanceContinuationPhoto(page)),null)
 a.equal(balanceContinuationPhoto({...page,nativeAssets:undefined}),null)
})
