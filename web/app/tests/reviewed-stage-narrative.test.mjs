import test from 'node:test'
import a from 'node:assert/strict'
import {fitReviewedStageNarrative,fitReviewedStageOverflow} from '../src/reviewed-stage-narrative.mjs'
const slots=[['title',.05,.1],['claim',.16,.10],['body',.3,.55],['source',.91,.06]]
 .map(([role,y,h])=>({role,rect:{x:.05,y,w:.9,h}}))
const nativeLayout={renderer:'pre-design-native-html-v1.0',canvas:{width:1600,height:900},theme:{bodySize:32,lineHeight:1.35},layout:{kind:'focus',slots},resourceRefs:[],manual:{}}
const p={id:'visual-page-a',number:1,itemId:'a',blockId:'03-2',hierarchyNumber:'3.2.1',nativeLayout,item:{id:'a',title:'方向',paragraphs:['开头。','甲'.repeat(330),'乙'.repeat(330),'丙'.repeat(240)],points:['并行准备'.repeat(15),'第二阶段'.repeat(15)],evidenceIndexes:[1,2],presentation:{layout:'focus'}}}
const overflow={pageId:p.id,slot:'claim',code:'overflow',clientHeight:90,scrollHeight:900,clientWidth:1440,scrollWidth:1440}
const fail=(...pageIssues)=>Object.assign(new Error('layout'),{code:'LAYOUT_PAGE_UNFIT',pageIssues})
test('paginates measured dense narrative without changing paragraphs, headings, numbered group, or evidence',()=>{
 const other={...p,id:'other',number:2},got=fitReviewedStageNarrative([p,other],fail(overflow),{})
 a.ok(got.length>=4);
 const leaves=got.slice(0,-1);a.deepEqual(leaves.flatMap(x=>x.item.paragraphs),p.item.paragraphs);
 a.deepEqual(leaves.flatMap(x=>x.item.points),p.item.points);
 a.ok(leaves.every(x=>x.hierarchyNumber===p.hierarchyNumber&&x.item.title===p.item.title&&x.itemId===p.itemId));
 a.ok(leaves.every(x=>JSON.stringify(x.item.evidenceIndexes)===JSON.stringify(p.item.evidenceIndexes)));
 a.deepEqual({...got.at(-1),number:2},other);
 a.equal(p.nativeLayout.layout.slots[1].rect.h,.1);
})
test('refuses manual geometry, image, unbound over-wide, or welded oversized paragraph',()=>{
 for(const [x,e,c] of [[p,overflow,{manual:{[p.id]:true}}],[{...p,item:{...p.item,figure:{}}},overflow,{}],
  [p,{...overflow,scrollWidth:1500},{}],[{...p,item:{...p.item,paragraphs:['甲'.repeat(1300)]}},overflow,{}]]){
  a.equal(fitReviewedStageNarrative([x],fail(e),c),null);
 }
})
test('mixed table and narrative run together, with table exact and browser re-verify',async()=>{
 const table={...p,id:'table',number:2,nativeLayout:{...nativeLayout,layout:{...nativeLayout.layout,kind:'table'}},
 item:{...p.item,id:'grid',paragraphs:['依据说明。'.repeat(18)],points:[],table:{columns:['地块','量'],rows:[['甲','20'],['乙','30']]}}};
 const error=fail(overflow,{...overflow,pageId:'table',scrollHeight:180});
 const compile=xs=>xs.map(x=>({...x,nativeLayout}));
 let checked=0;const verify=async out=>{checked++;return out.length};
 const r=await fitReviewedStageOverflow([p,table],error,{},compile,verify);
 a.ok(r.pages.length>=5);a.equal(checked,1);
 a.deepEqual(r.pages.find(x=>x.item.table).item.table,table.item.table);
 a.deepEqual(r.pages.filter(x=>x.id.startsWith('visual-page-a')).flatMap(x=>x.item.paragraphs),p.item.paragraphs);
})
test('handles the legacy focus inset without changing the font or right edge',()=>{
 const x={...p,nativeLayout:{...nativeLayout,layout:{...nativeLayout.layout,slots:slots.map(s=>s.role==='body'?{...s,rect:{...s.rect,x:.09,w:.86}}:s)}}};
 const r=fitReviewedStageNarrative([x],fail(overflow),{});
 a.ok(r);a.ok(r.every(y=>y.nativeLayout.theme.bodySize===nativeLayout.theme.bodySize));
})
test('supports source-only platform structured defaults while keeping their typography',()=>{
 const y={...p,nativeLayout:{...nativeLayout,renderer:'pre-design-native-html-v2.0',platformStructuredDefault:true,platformReportLayout:'text',
  layout:{kind:'composition',slots:slots.map(s=>({...s,id:s.role,style:s.role==='claim'?{fontSize:29,lineHeight:1.36}:s.role==='body'?{fontSize:28,lineHeight:1.38}:{}}))}}};
 const out=fitReviewedStageNarrative([y],fail(overflow),{});
 a.ok(out);a.ok(out.every(x=>x.nativeLayout.layout.kind==='composition'));
 a.equal(fitReviewedStageNarrative([{...y,nativeLayout:{...y.nativeLayout,platformStructuredDefault:false}}],fail(overflow),{}),null);
})
