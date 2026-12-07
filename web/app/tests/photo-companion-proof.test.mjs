import test from 'node:test'
import assert from 'node:assert/strict'
import {exactPhotoTablePartition,preparePhotoCompanion,bindPhotoCompanionReview,fitPhotoCompanionClaim} from '../src/photo-companion-proof.mjs'
function f(){
 const draftItem={title:'谷地地貌与测量条件',paragraphs:['场地呈狭长丘陵谷地，相关运营须以防洪调度为前提。','高程采用工程基准。'],points:[],
  evidenceIndexes:[0],researchRefs:[{taskId:'outline-06-1',conclusionIndex:0}],table:{headers:['字段','数值'],rows:[['坡度','8'],['高程','7']]}}
 const fields={blockId:'outline-06-1',itemId:'outline-06-1-item-1',chapterId:'06',hierarchyNumber:'6.1',sectionTitle:'地貌'}
 const sourcePageId='visual-page-outline-06-1-item-1'
 const pages=draftItem.table.rows.map((row,i)=>({...fields,id:sourcePageId+(i?'-table-2':''),
  tablePart:{sourcePageId,part:i+1,parts:2,rowStart:i,rowEnd:i+1},
  item:{...draftItem,...(i?{paragraphs:[],title:draftItem.title+'（续）'}:{}),table:{...draftItem.table,rows:[row]}}}))
 return {draftItem,sourcePageId,pages,draftBlock:{id:'outline-06-1',sourceTaskId:'outline-06-1',items:[draftItem]},approvedTaskIds:new Set(['outline-06-1']),
   asset:{materialId:'matching-photo',sha256:'f'.repeat(64),contentStatus:'metadata-only'}}
}
test('accepts a companion without changing any table row, caption meaning, or project condition',()=>{
 const a=f(),p=preparePhotoCompanion(a);assert.ok(p); const before=structuredClone(a.pages)
 const review={scopeHash:p.scopeHash,decision:'depicts-page-object',materialId:a.asset.materialId,materialHash:a.asset.sha256,anchor:'狭长丘陵谷地',observed:'可见狭长丘陵谷地'}
 const matched=bindPhotoCompanionReview(p,review)
 assert.equal(matched.item.presentation.figureReference,'见图')
 assert.equal(matched.item.figure.caption,'狭长丘陵谷地')
 assert.deepEqual(matched.item.paragraphs,[a.draftItem.paragraphs[0]]);assert.deepEqual(a.pages,before)
 assert.equal(bindPhotoCompanionReview(p,{...review,anchor:'防洪调度'}),null)
 assert.equal(bindPhotoCompanionReview(p,{...review,materialHash:'a'.repeat(64)}),null)
})
test('rejects a same-length numeric substitution, any changed header, and missing trailing rows',()=>{
 for(const change of [a=>{const rows=a.pages[1].item.table.rows;rows[0]=['高程','9']},
  a=>{a.pages[1].item.table.headers=['字段','未知']},a=>{a.pages.pop()},a=>{a.pages.splice(1,0,{id:'another'})}]){
  const a=f()
  // Keep independent archived and rendered values in the test.
  a.pages=structuredClone(a.pages);change(a);assert.equal(exactPhotoTablePartition(a),null)
 }
})
test('does not add a photo to a scene that is not independently approved',()=>{
 const a=f();a.approvedTaskIds.clear();assert.equal(preparePhotoCompanion(a),null)
})

test('fit expands only the measured companion claim, never its caption or neighbors',()=>{
 const id='scope-photo',rect={x:.09,y:.24,w:.38,h:.13},claim={role:'claim',rect}
 const page={id,item:{presentation:{figureReference:'见图'}},nativeLayout:{layout:{slots:[claim,{role:'image',rect:{x:.5,y:.2,w:.4,h:.6}}]}}}
 const neighbor={id:'untouched',nativeLayout:{}};const issue={pageId:id,code:'overflow',slot:'claim',clientHeight:120,scrollHeight:136,clientWidth:474,scrollWidth:474}
 const error={code:'LAYOUT_PAGE_UNFIT',pageIssues:[issue]}
 const pages=fitPhotoCompanionClaim([page,neighbor],error,id)
 assert.ok(pages)
 assert.equal(pages[1],neighbor)
 assert.ok(pages[0].nativeLayout.layout.slots[0].rect.h>rect.h)
 assert.equal(pages[0].nativeLayout.layout.slots[1],page.nativeLayout.layout.slots[1])
 page.nativeLayout.layout.slots.push({role:'title',rect:{x:.09,y:.39,w:.38,h:.12}})
 assert.equal(fitPhotoCompanionClaim([page,neighbor],error,id),null)
 assert.equal(fitPhotoCompanionClaim([page,neighbor],{...error,pageIssues:[{...issue,scrollWidth:490}]},id),null)
})
