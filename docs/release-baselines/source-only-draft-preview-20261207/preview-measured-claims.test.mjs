import test from 'node:test';
import assert from 'node:assert/strict';
import {measuredPreviewClaimFit,fitMixedSourcePreview} from './preview-measured-claims.mjs';
const roles=['title','claim','body','table','source'];
const layout=()=>({renderer:'pre-design-native-html-v1.0',resourceRefs:[],manual:{},layout:{kind:'table',slots:[[.045,.10],[.158,.10],[.269,.204],[.481,.472],[.961,.037]].map(([y,h],i)=>({role:roles[i],rect:{x:.05,y,w:.90,h}}))}});
const page=(id='copy')=>({id,item:{table:{rows:[['甲'],['乙'],['丙']]},paragraphs:['测试'],points:['另一项'],evidenceIndexes:[3]},nativeLayout:layout()});
const issue=(pageId='copy',scrollHeight=135,slot='claim')=>({pageId,slot,code:'overflow',scrollHeight,clientHeight:90,clientWidth:1440,scrollWidth:1440,slotId:null,binding:null});
const failure=(...pageIssues)=>Object.assign(new Error('overflows'),{code:'LAYOUT_PAGE_UNFIT',pageIssues});
test('fit three- and four-line claims in measured geometry; keep text evidence styles and source',()=>{
 for(const height of [135,180]){
  const source=page(),next=measuredPreviewClaimFit(source,issue('copy',height),{});assert.ok(next);assert.equal(next.item,source.item);
  const s=next.nativeLayout.layout.slots;
  assert.ok(s[1].rect.h*900>=height+5);
  assert.ok(s[3].rect.h>=.30);
  assert.equal(s[0],source.nativeLayout.layout.slots[0]);assert.equal(s[4],source.nativeLayout.layout.slots[4]);
  assert.ok(s.every((a,i)=>i===0||a.rect.y>=s[i-1].rect.y+s[i-1].rect.h));
 }
});
test('does not reflow horizontal problems, bound pages, merged tables or heavy copy',()=>{
 const p=page();
 assert.equal(measuredPreviewClaimFit(p,{...issue(),scrollWidth:1500},{}),null);
 assert.equal(measuredPreviewClaimFit(p,issue(),{manual:{copy:{layoutId:'chosen'}}}),null);
 assert.equal(measuredPreviewClaimFit(p,issue('copy',280),{}),null);
 assert.equal(measuredPreviewClaimFit({...p,item:{table:{rows:[[],[]],merges:[{}]}}},issue(),{}),null);
});
test('mixed measurements reflow the three claims, send only two eligible tables to stock splitter, and verify all pages',async()=>{
 const claims=['a','b','c'].map(page), tables=['d','e'].map(page),whole=[...claims,...tables];
 let verified=0;const output=await fitMixedSourcePreview(whole,failure(...claims.map(x=>issue(x.id)),...tables.map(x=>issue(x.id,420,'table'))),{},null,async pages=>{verified++;assert.equal(pages.length,7);return 'all-pages-verified'},(pages,error,_c,_compile,set)=>{
  assert.equal(set.size,3);assert.deepEqual(error.pageIssues.map(x=>x.pageId),['d','e']);assert.ok(pages[0].nativeLayout.layout.slots[1].rect.h>.1);
  return [...pages,...tables.map(x=>({...x,id:x.id+'-2'}))];
 });
 assert.equal(output.qa,'all-pages-verified');assert.equal(verified,1);assert.deepEqual(output.pages.slice(0,3).map(x=>x.item),claims.map(x=>x.item));
});
test('final QA failure propagates and identical measurements do not loop',async()=>{
 const p=page();const e=failure(issue());let n=0;
 await assert.rejects(fitMixedSourcePreview([p],e,{},null,async()=>{n++;throw e},()=>assert.fail()),{code:'LAYOUT_PAGE_UNFIT'});
 assert.equal(n,1);
});
import {splitMeasuredPreviewTables} from './candidate/preview-table-pagination.mjs';
test('stock splitter preserves ordered rows, evidence and numbering with no fake structured-layout flag',async()=>{
 const copy=page('copy'),table=page('table');
 table.blockId='sec';table.itemId='sub';table.item.title='对照表';
 table.nativeLayout={...table.nativeLayout,platformStructuredDefault:true};
 const result=await fitMixedSourcePreview([copy,table],failure(issue('copy'),issue('table',420,'table')),{},(x)=>x,async x=>({count:x.length}),splitMeasuredPreviewTables);
 assert.equal(result.qa.count,3);assert.equal(result.pages[0].nativeLayout.platformStructuredDefault,undefined);
 const parts=result.pages.filter(p=>p.tablePart);
 assert.equal(parts.length,2);assert.deepEqual(parts.flatMap(p=>p.item.table.rows),table.item.table.rows);
 assert.ok(parts.every(p=>p.item.evidenceIndexes===table.item.evidenceIndexes));
 assert.deepEqual(parts.map(p=>p.range??[p.tablePart.rowStart,p.tablePart.rowEnd]),[[0,2],[2,3]]);
 assert.deepEqual(result.pages.map(p=>p.number),[1,2,3]);
});
