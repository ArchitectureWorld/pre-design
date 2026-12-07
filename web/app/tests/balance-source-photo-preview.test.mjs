import test from 'node:test'
import assert from 'node:assert/strict'
import {photoBalanceTarget,onlyPhotoLayoutChanged,sourcePhotoBalance} from '../src/balance-source-photo-preview.mjs'
const digest=JSON.stringify
function fixture(){
 const f={source:'project',materialId:'origin',caption:'水岸与步道',textAnchor:'水岸与步道'}
 const a={format:'raster',materialId:'origin',source:'project',sourceHash:'d'.repeat(64),provenance:{source:'project',materialId:'origin',sourceHash:'d'.repeat(64)}}
 const image={id:'section-page-photo',item:{figure:f,presentation:{figureReference:'见图'},paragraphs:['水岸与步道。'],evidenceIndexes:[0]},
  nativeAssets:{images:[a]},nativeLayout:{platformReportLayout:'scene-half',platformStructuredDefault:true,
  canvas:{width:1600,height:900},theme:{ink:'#203047'},manual:{theme:{}},resourceRefs:[]}}
 const other={id:'table',item:{table:{rows:[['原稿']]}}}
 const source={id:'saved-id',reviewPreview:true,draftId:'draft-1',pages:[other,image],layoutBindingRevision:3}
 return {source,draft:{id:source.draftId},binding:{revision:3,draftId:null},
 opts:{sourceVisualId:source.id,pageId:image.id,expectedItemDigest:digest(image.item),bindingRevision:3,sourceAssetHash:a.sourceHash},image}
}
const eligible=x=>photoBalanceTarget(x.source,x.draft,x.binding,x.opts,digest)
test('requires exactly one matching saved project-photo page and fixed binding',()=>{
 const x=fixture();assert.equal(eligible(x),x.image)
 for(const mutate of [
  f=>{f.binding.revision++},f=>{f.binding.draftId='new'},f=>{f.binding.globalOverrides={theme:{}}},f=>{f.source.stale=true},
  f=>{f.opts.sourceVisualId='historical'},f=>{f.opts.expectedItemDigest='changed'},f=>{f.opts.sourceAssetHash='forged'},
  f=>{f.image.nativeAssets.images[0].provenance.sourceHash='changed'},f=>{f.image.nativeLayout.manual={layoutId:'manual'}},
  f=>{f.source.pages.push({...f.image,id:'another-photo'})},f=>{f.image.nativeLayout.manual={theme:{ink:'#000000'}}},f=>{f.image.tablePart={}},f=>{f.image.nativeLayout.platformReportLayout=sourcePhotoBalance},
 ]) {const cases=fixture();mutate(cases);assert.equal(eligible(cases),null,mutate.toString())}
})
test('only the native layout may change and every neighbor, photo and exact word stay intact',()=>{
 const f=fixture(),pageId=f.image.id,before=f.source.pages
 const check=fn=>{
  const next=structuredClone(before);next[1].nativeLayout.platformReportLayout=sourcePhotoBalance
  fn?.(next);return onlyPhotoLayoutChanged(before,next,pageId)
 }
 assert.equal(check(),true)
 assert.equal(check(p=>{p[1].item.paragraphs[0]='new'}),false)
 assert.equal(check(p=>{p[1].nativeAssets.images[0].sourceHash='changed'}),false)
 assert.equal(check(p=>{p[0].item.table.rows[0][0]='changed'}),false)
 assert.equal(check(p=>p.reverse()),false)
 assert.equal(check(p=>{p[1].nativeLayout.theme.ink='#202020'}),false)
})
