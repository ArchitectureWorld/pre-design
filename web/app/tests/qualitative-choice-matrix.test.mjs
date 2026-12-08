import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {qualitativeChoiceMatrix as matrix,preservesChoiceMatrix} from '../src/qualitative-choice-matrix.mjs'
import {visualPageMarkup} from '../src/workflow-visual-view.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'

const sha=item=>createHash('sha256').update(JSON.stringify(item)).digest('hex')
function fixture(){
 const table={columns:['方案','前提','服务对象','投入方式'],rows:Array.from({length:6},(_,i)=>['方向'+i,'有条件实施','目标群','非经营'])};
 const item={id:'target-item',title:'多方案比较',paragraphs:['在资料不足时，只能定性比较。'],points:[],
  table,presentation:{layout:'table'},pageIntent:{relationship:'comparison',visualPriority:'data'},evidenceIndexes:[1]};
 const seed={id:'target',blockId:'block',itemId:item.id,finalVisual:true,item,number:1,layout:'table',sectionTitle:item.title};
 const compiled=resolvePage({page:seed,local:{},manual:{theme:{}},resourceRefs:[]});
 const page={...seed,nativeLayout:{...compiled,renderer:'pre-design-native-html-v2.0'}};
 return {page,draft:{blocks:[{id:'block',items:[structuredClone(item)]}]}};
}
test('original matrix copy and entry order are lossless and DOM contains four headers and all 24 values',()=>{
 const {page,draft}=fixture(),out=matrix(page,draft,sha(page.item),sha);
 a.ok(out);a.equal(out.item,page.item);
 a.deepEqual(out.nativeLayout.layout.slots.find(slot=>slot.role==='table').style.tableColumnWidths,[19,28,22,31]);
 const updated=[out,{id:'unrelated'}];
 a.ok(preservesChoiceMatrix([page,{id:'unrelated'}],updated,out));
 a.equal(preservesChoiceMatrix([page,{id:'unrelated'}],[out,{id:'unrelated',changed:true}],out),false);
 a.equal(preservesChoiceMatrix([page,{id:'unrelated'}],updated.reverse(),out),false);
 const html=visualPageMarkup(out);
 a.match(html,/ln-choice-matrix/);
 a.equal([...html.matchAll(/<th scope="col">/gu)].length,4);
 a.equal([...html.matchAll(/<td>/gu)].length,24);
 a.match(html,/只\S*定性比较/);
 a.doesNotMatch(visualPageMarkup(page),/class="[^"]*ln-choice-matrix/u);
});
for(const [name,change] of Object.entries({
 'inventory':p=>p.item.pageIntent.relationship='evidence',
 'source column':p=>p.item.table.columns[3]='引用来源',
 'merged cells':p=>p.item.table.merges=[{row:0,column:0,rowSpan:1,colSpan:2}],
 'duplicate options':p=>p.item.table.rows[5][0]=p.item.table.rows[0][0],
 'missing value':p=>p.item.table.rows[2][1]='',
 'existing picture':p=>p.item.figure={materialId:'owned'},
 'binding':p=>p.contentMappingSource={},
 'extended table':p=>p.tablePart={},
 'no evidence':p=>p.item.evidenceIndexes=[],
})){
 test('rejects '+name,()=>{
  const {page,draft}=fixture(); change(page);draft.blocks[0].items[0]=structuredClone(page.item);
  a.equal(matrix(page,draft,sha(page.item),sha),null);
 });
}
test('rejects stale digest and requires exact matching saved draft',()=>{
 const {page,draft}=fixture();
 a.equal(matrix(page,draft,'b'.repeat(64),sha),null);
 draft.blocks[0].items[0].table.rows[2][1]='新内容';
 a.equal(matrix(page,draft,sha(page.item),sha),null);
});
