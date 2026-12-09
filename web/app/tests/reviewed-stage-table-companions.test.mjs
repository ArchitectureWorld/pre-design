import test from 'node:test'
import a from 'node:assert/strict'
import {fitReviewedStageTableCompanions} from '../src/reviewed-stage-table-companions.mjs'
const page={id:'visual-page-x',itemId:'x',blockId:'b',number:1,nativeLayout:{renderer:'pre-design-native-html-v1.0',layout:{kind:'table'},manual:{},resourceRefs:[]},
 item:{id:'x',title:'历史统计口径',paragraphs:['首段完整', '保留待核依据与限定语'],points:['必须重新核实'],evidenceIndexes:[0,1],table:{columns:['名称','数值'],rows:[['甲','100'],['乙','200']]},presentation:{layout:'table'}}}
const overflow={pageId:page.id,slot:'claim',code:'overflow',clientHeight:90,scrollHeight:225,clientWidth:1440,scrollWidth:1440};
const fail=issue=>({code:'LAYOUT_PAGE_UNFIT',pageIssues:[issue]});
const compile=ps=>ps.map(p=>({...p,nativeLayout:{compiled:true}}));
test('preserves every narrative paragraph, table cell and citation while building two readable pages',()=>{
 const out=fitReviewedStageTableCompanions([page],fail(overflow),{},compile);
 a.equal(out.length,2)
 a.deepEqual(out[0].item.paragraphs,page.item.paragraphs);a.deepEqual(out[0].item.points,page.item.points)
 a.equal(out[0].item.table,undefined);a.deepEqual(out[1].item.table,page.item.table);a.deepEqual(out[1].item.paragraphs,[])
 a.deepEqual(out[0].item.evidenceIndexes,page.item.evidenceIndexes);a.deepEqual(out[1].item.evidenceIndexes,page.item.evidenceIndexes)
 a.equal(out[0].itemId,out[1].itemId);a.equal(out[1].number,2);a.equal(page.item.table.rows.length,2)
})
for(const [name,p,m,c] of [['horizontal loss',page,{scrollWidth:1500},{}],['unapproved map',{...page,item:{...page.item,figure:{}}},{},{}],
 ['manual specification',page,{},{manual:{[page.id]:{layout:'manual'}}}],['linked issue',page,{binding:'feature'},{}],
 ['minor claim',page,{scrollHeight:98},{}],['already partitioned',{...page,tablePart:{}},{},{}]])
 test('reject '+name,()=>a.equal(fitReviewedStageTableCompanions([p],fail({...overflow,...m}),c,compile),null))
test('partitions created before measured QA keep their complete ordered table',()=>{
 const p={...page,tablePart:{sourcePageId:page.id,part:1,parts:2,rowStart:0,rowEnd:1},item:{...page.item,table:{...page.item.table,rows:[page.item.table.rows[0]]}}}
 const tail={...page,id:page.id+'-table-2',tablePart:{sourcePageId:page.id,part:2,parts:2,rowStart:1,rowEnd:2},
  item:{...page.item,title:page.item.title+'（续）',paragraphs:[],points:[],table:{...page.item.table,rows:[page.item.table.rows[1]]}}}
 const out=fitReviewedStageTableCompanions([p,tail],fail(overflow),{},compile);
 a.equal(out?.length,3);a.equal(out[1].id,page.id);a.equal(out[0].tablePart,undefined)
 a.deepEqual(out.slice(1).flatMap(x=>x.item.table.rows),page.item.table.rows)
 a.deepEqual(out[0].item.paragraphs,page.item.paragraphs)
 a.equal(fitReviewedStageTableCompanions([p,{...tail,tablePart:{...tail.tablePart,rowStart:2}}],fail(overflow),{},compile),null)
})
test('when the same table and its analysis overflow, separate both even when the analysis is only one line too tall',()=>{
 const errors=[{...overflow,scrollHeight:135},{...overflow,slot:'table',clientHeight:486,scrollHeight:493}];
 const out=fitReviewedStageTableCompanions([page],{code:'LAYOUT_PAGE_UNFIT',pageIssues:errors},{},compile);
 a.ok(out);a.deepEqual(out[1].item.table,page.item.table);
})
