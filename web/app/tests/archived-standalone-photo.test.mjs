import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareArchivedStandalonePhoto as prepare,placeArchivedSpatialPhoto,fitArchivedSpatialPhoto} from '../src/archived-standalone-photo.mjs'

const id=n=>'01234567-0123-4567-89ab-'+String(n).padStart(12,'0')
const item={id:'block-item-1',title:'Existing valley',paragraphs:['Existing description'],pageIntent:{relationship:'spatial'},table:{rows:[['Existing fact']]},evidenceIndexes:[0]}
function sample(){
 const page={id:'source-page',blockId:'block',itemId:item.id,item:structuredClone(item),finalVisual:true,nativeLayout:{renderer:'native'}};
 const bound={projectId:id(1),draft:{id:id(2),sourceOnlyResearchJobId:id(3),inputHash:'a'.repeat(64),formatVersion:2,blocks:[{id:'block',items:[structuredClone(item)]}]},visual:{id:id(4),draftId:id(2),layoutBindingRevision:0,reviewPreview:true,pages:[page]},binding:{revision:0,draftId:null},asset:{projectId:id(1),materialId:id(5),contentStatus:'metadata-only',sha256:'b'.repeat(64),bytes:100,width:1600,height:900},approvedTaskIds:new Set(['block'])};
 const selection={projectId:id(1),draftId:id(2),visualId:id(4),pageId:page.id,materialId:id(5)};
 return {bound,selection,page};
}
test('unsplit spatial table yields a bound empty companion without modifying the source',()=>{
 const {bound,selection}=sample();const before=structuredClone(bound); const result=prepare(bound,selection);
 assert.deepEqual(result,prepare(bound,selection));assert.deepEqual(bound,before);
 assert.equal(result.plan.companion.insertAfter,'source-page');assert.equal(result.plan.companion.request.taskId,'block');
 assert.deepEqual(result.plan.companion.item.evidenceIndexes,[]);assert.equal(result.plan.companion.item.figure,undefined);
 assert.equal(result.plan.bindingProof.exactAsset.sha256,bound.asset.sha256);
 assert.match(result.scopeHash,/^[a-f0-9]{64}$/);
});
for(const [name,change] of Object.entries({
 'foreign project':({selection})=>selection.projectId=id(55),
 'stale visual':({bound})=>bound.visual.stale=true,
 'changed draft':({selection})=>selection.draftId=id(55),
 'pending approval':({bound})=>bound.approvedTaskIds.clear(),
 'existing split':({page})=>page.tablePart={sourcePageId:'source-page'},
 'changed source claim':({page})=>page.item.table.rows[0][0]='Another fact',
 'non spatial intent':({page})=>page.item.pageIntent.relationship='temporal',
 'custom layout':({bound})=>bound.binding.local={x:{theme:'x'}},
 'duplicate material':({bound,page})=>bound.visual.pages.push({...page,id:'other',item:{figure:{materialId:id(5)}}}),
 'bad image hash':({bound})=>bound.asset.sha256='broken',
 'missing dimensions':({bound})=>bound.asset.height=0,
})){
 test('rejects '+name,()=>{const sampled=sample();change(sampled);assert.equal(prepare(sampled.bound,sampled.selection),null)});
}
test('changing authorized image bytes hash binds a new scope',()=>{
 const {bound,selection}=sample(),first=prepare(bound,selection);
 bound.asset.sha256='c'.repeat(64);assert.notEqual(first.scopeHash,prepare(bound,selection).scopeHash);
});
test('inline placement preserves the complete original claim, table, number and evidence',()=>{
 const {bound,selection,page}=sample(),ready=prepare(bound,selection);
 const anchor='Forested hills', change={insertAfter:page.id,targetPageId:ready.plan.bindingProof.targetPageId,
  item:{figure:{materialId:bound.asset.materialId,textAnchor:anchor},paragraphs:[anchor+'。']},
  binding:{evidenceIndex:5}};
 const result=placeArchivedSpatialPhoto(ready,change,page);assert.ok(result);
 assert.equal(result.change.targetPageId,page.id);assert.equal(result.change.companion,false);
 assert.deepEqual(result.change.item.table,page.item.table);
 assert.deepEqual(result.change.item.evidenceIndexes,[0,5]);
 assert.equal(result.change.item.title,page.item.title);
 assert.equal(placeArchivedSpatialPhoto(ready,{...change,insertAfter:'another'},page),null);
 assert.equal(placeArchivedSpatialPhoto(ready,{...change,item:{...change.item,paragraphs:['speculative fact']}},page),null);
 assert.equal(placeArchivedSpatialPhoto(ready,change,{...page,number:999}),null);
});
test('portrait fit preserves typography and original page data, defers atypical tables',()=>{
 const {page}=sample(),fitPage={...page,item:{...page.item,table:{rows:Array.from({length:6},()=>['fact'])},paragraphs:['fact']},
  nativeLayout:{layout:{slots:['claim','table','image','title'].map(role=>({role,fontSize:24,rect:{x:0,y:0,w:1,h:1}}))}},
  nativeAssets:{images:[{width:700,height:1000}]}};
 const result=fitArchivedSpatialPhoto(fitPage);
 assert.equal(result.item,fitPage.item);assert.equal(result.nativeLayout.layout.slots[2].fontSize,24);
 assert.ok(result.nativeLayout.layout.slots[2].rect.h>.7);
 assert.equal(result.nativeLayout.layout.slots[3],fitPage.nativeLayout.layout.slots[3]);
 const wide={...fitPage,nativeAssets:{images:[{width:1000,height:700}]}};
 assert.equal(fitArchivedSpatialPhoto(wide),wide);
});
