import test from 'node:test'
import assert from 'node:assert/strict'
import {compilePreviewTables,fitMeasuredSplitLeadGap} from '../src/preview-table-pagination.mjs'
const make=(n=9)=>({id:'p',itemId:'i',blockId:'b',number:7,item:{title:'Eligible table',paragraphs:['Claim A','Claim B'],points:['Point'],textBlocks:[{key:'body',text:'kept'}],table:{columns:['A','B'],rows:Array.from({length:n},(_,i)=>['r'+i,'v'+i])}},evidenceIndexes:[2,5]})
const fail=(code='LAYOUT_PAGE_UNFIT')=>Object.assign(Error('本页表格和正文在可读字号下仍放不下'),{code})
function compile(limit=3,otherLimit=8){return pages=>pages.map(p=>{const item=p.item;if(item.table.rows.length>(item.paragraphs.length?limit:otherLimit))throw fail();return p})}
test('overflow from a dense introduction preserves every row, claim, and evidence by using a non-midpoint split',()=>{
 const page=make(), snapshot=structuredClone(page)
 const out=compilePreviewTables([page],{},compile())
 assert.equal(out.length,2)
 assert.deepEqual(out.map(x=>x.item.table.rows.length),[3,6])
 assert.deepEqual(out.flatMap(x=>x.item.table.rows),page.item.table.rows)
 assert.deepEqual(out.flatMap(x=>x.item.paragraphs),page.item.paragraphs)
 assert.deepEqual(out.flatMap(x=>x.item.points),page.item.points)
 assert.deepEqual(out.flatMap(x=>x.item.textBlocks??[]),page.item.textBlocks)
 for(const x of out){assert.deepEqual(x.evidenceIndexes,[2,5]);assert.equal(x.itemId,'i');assert.equal(x.blockId,'b');assert.deepEqual(x.item.table.columns,['A','B'])}
 assert.deepEqual(out.map(x=>[x.id,x.number,x.tablePart.rowStart,x.tablePart.rowEnd]),[['p',1,0,3],['p-table-2',2,3,9]])
 assert.deepEqual(page,snapshot)
})
test('original successful midpoint split stays unchanged',()=>assert.deepEqual(compilePreviewTables([make()],{},compile(5)).map(x=>x.item.table.rows.length),[5,4]))
test('bound, merged, or mixed tables cannot use the automatic fallback',()=>{
 for(const [p,cfg] of [[make(),{manual:{p:{}}}],[make(),{global:{}}],[{...make(),illustrationPlan:{}},{}]]){
  assert.throws(()=>compilePreviewTables([p],cfg,compile()),{code:'LAYOUT_PAGE_UNFIT'})
 }
 for(const patch of [{figure:{materialId:'id'}},{diagram:{nodes:[]}},{table:{...make().item.table,merges:[{row:0,rowSpan:2}]}}]){
  const p=make(); Object.assign(p.item,patch);assert.throws(()=>compilePreviewTables([p],{},compile()),{code:'LAYOUT_PAGE_UNFIT'})
 }
})
test('infeasible layout and unrelated compiler error propagate',()=>{
 assert.throws(()=>compilePreviewTables([make()],{},compile(1,2)),{code:'LAYOUT_PAGE_UNFIT'})
 assert.throws(()=>compilePreviewTables([make()],{},()=>{throw fail('LAYOUT_INVALID')}),{code:'LAYOUT_INVALID'})
})
test('does not collide with existing page IDs',()=>{
 const a=make(),b={...make(2),id:'p-table-2'}
 assert.throws(()=>compilePreviewTables([a,b],{},compile()),{code:'LAYOUT_PAGE_UNFIT'})
})

const slot=(role,y,h)=>({role,rect:{x:.05,w:.9,y,h},style:{fontSize:29}})
const splitLead=()=>({...make(3),tablePart:{part:1,parts:2,sourcePageId:'p',rowStart:0,rowEnd:3},nativeLayout:{
 renderer:'pre-design-native-html-v2.0',platformStructuredDefault:true,canvas:{height:900},layout:{kind:'composition',slots:[
 slot('title',.06,.08),slot('claim',157/900,180/900),slot('table',369/900,435/900),slot('source',834/900,39/900)
 ]}}})
const gapIssue={pageId:'p',slot:'claim',code:'overflow',clientHeight:180,scrollHeight:208,clientWidth:1440,scrollWidth:1440}
test('allows only a measured split lead claim to consume the existing empty gap',()=>{
 const p=splitLead(),before=structuredClone(p),q=fitMeasuredSplitLeadGap(p,gapIssue,{});
 assert.ok(q);const s=q.nativeLayout.layout.slots;
 assert.equal(s[1].rect.h*900,210);
 assert.deepEqual({...s[1],rect:{...s[1].rect,h:.2}},before.nativeLayout.layout.slots[1]);
 assert.deepEqual([s[0],...s.slice(2)],[before.nativeLayout.layout.slots[0],...before.nativeLayout.layout.slots.slice(2)]);
 assert.deepEqual(q.item,before.item);assert.deepEqual(q.tablePart,before.tablePart);assert.deepEqual(p,before)
})
test('refuses outside-gap, wrong lineage or bound layout',()=>{
 const p=splitLead();
 assert.equal(fitMeasuredSplitLeadGap(p,{...gapIssue,scrollHeight:214},{}),null);
 assert.equal(fitMeasuredSplitLeadGap(p,{...gapIssue,scrollWidth:1450},{}),null);
 assert.equal(fitMeasuredSplitLeadGap({...p,tablePart:{...p.tablePart,part:2}},gapIssue,{}),null);
 assert.equal(fitMeasuredSplitLeadGap(p,gapIssue,{manual:{p:{}}}),null);
 assert.equal(fitMeasuredSplitLeadGap({...p,nativeAssets:{original:true}},gapIssue,{}),null);
})
test('an unpartitioned final native claim safely uses its own measured gap',()=>{
 const source=splitLead(),{tablePart,...p}=source
 p.finalVisual=true
 const q=fitMeasuredSplitLeadGap(p,gapIssue,{}, {allowUnpartitioned:true})
 assert.equal(q?.nativeLayout.layout.slots[1].rect.h*900,210)
 assert.equal(q?.tablePart,undefined)
 assert.equal(fitMeasuredSplitLeadGap(p,gapIssue,{}),null)
 assert.equal(fitMeasuredSplitLeadGap({...p,finalVisual:false},gapIssue,{}, {allowUnpartitioned:true}),null)
 assert.equal(fitMeasuredSplitLeadGap({...p,nativeAssets:{figure:true}},gapIssue,{}, {allowUnpartitioned:true}),null)
})
