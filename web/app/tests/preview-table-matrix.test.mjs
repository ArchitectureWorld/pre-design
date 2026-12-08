import test from 'node:test'
import a from 'node:assert/strict'
import {fitMeasuredPreviewMatrix} from '../src/preview-table-matrix.mjs'
import {renderPresentationTable} from '../src/layout-library/table-structure.mjs'
const table={columns:['登记项','登记值','使用范围'],rows:[['事项甲','18组','样本，不外推'],['事项乙','7组','可重叠'],['事项丙','约32㎡','需确认口径'],['事项丁','8组','登记值'],['事项戊','9项','别处不适用']]}
const page={id:'review-p5',item:{title:'核对事实',table,paragraphs:['解释'],evidenceIndexes:[0]},
 nativeLayout:{renderer:'pre-design-native-html-v2.0',platformStructuredDefault:true,layout:{kind:'composition',slots:[{id:'table',role:'table'}]},manual:{},resourceRefs:[]}}
const issue={pageId:page.id,code:'overflow',slot:'table',clientWidth:1432,scrollWidth:1432,clientHeight:435,scrollHeight:443}
const fail={code:'LAYOUT_PAGE_UNFIT',pageIssues:[issue]}
test('measured representative complete-table candidate preserves exact bound content and verifies every page',async()=>{
 const before=JSON.stringify(page),other={id:'p-other'},initial=[other,page]
 const result=await fitMeasuredPreviewMatrix(initial,fail,{},async pages=>{
  a.equal(pages.length,2);a.equal(pages[0],other);a.equal(pages[1].item,page.item)
  a.equal(pages[1].nativeLayout,page.nativeLayout)
  a.equal(pages[1].measuredComparisonMatrixVersion,1);return {passed:true}
 })
 a.deepEqual(result.qa,{passed:true});a.equal(result.pages[1].item.table.rows.length,5);a.equal(JSON.stringify(page),before)
})
test('a candidate which still overflows is discarded without mutating the input',async()=>{
 a.equal(await fitMeasuredPreviewMatrix([page],fail,{},()=>{throw fail}),null)
 a.equal(page.measuredComparisonMatrixVersion,undefined)
})
test('unrelated failures and marked or bound pages are not eligible',async()=>{
 const verify=()=>{throw Error('must not call verify')}
 const controls=[
  [page,{...fail,pageIssues:[{...issue,scrollWidth:1440}]},{}],
  [page,{...fail,pageIssues:[{...issue,slot:'claim'}]},{}],
  [page,fail,{global:{}}],
  [page,fail,{manual:{[page.id]:{}}}],
  [{...page,tablePart:{part:1}},fail,{}],
  [{...page,protectedLayout:true},fail,{}],
  [{...page,chronologySequenceVersion:1},fail,{}],
  [{...page,qualitativeComparisonVersion:1},fail,{}],
  [{...page,item:{...page.item,figure:{}}},fail,{}],
  [{...page,item:{...page.item,table:{...table,columns:['登记项','登记值','资料引用']}}},fail,{}],
  [{...page,item:{...page.item,table:{...table,rows:table.rows.slice(0,3)}}},fail,{}]
 ];
 for(const [p,e,c] of controls)a.equal(await fitMeasuredPreviewMatrix([p],e,c,verify),null)
})
test('ordinary cards unchanged; measured mode renders all cells as normal non-qualitative table',()=>{
 const normal=renderPresentationTable(table,{});
 a.match(normal,/data-content-presentation="reading-groups"/)
 const matrix=renderPresentationTable(table,{measuredComparisonMatrix:true});
 a.match(matrix,/<table class="ln-table-grid"/);a.doesNotMatch(matrix,/data-qualitative-table-version/);
 a.equal((matrix.match(/<td>/g)||[]).length,15)
 for(const row of table.rows)for(const x of row)a.ok(matrix.includes(x))
})
test('measured flag cannot expose hidden source labels, merges, or overwrite explicit chronology',()=>{
 const sensitive={...table,columns:['登记项','登记值','原件定位']}
 const defaultValue=renderPresentationTable(sensitive,{})
 a.equal(renderPresentationTable(sensitive,{measuredComparisonMatrix:true}),defaultValue)
 a.doesNotMatch(defaultValue,/原件定位/)
 const chronology=renderPresentationTable(table,{chronologySequence:true})
 a.equal(renderPresentationTable(table,{chronologySequence:true,measuredComparisonMatrix:true}),chronology)
})
test('a real browser/internal failure is not swallowed as capacity fallback',async()=>{
 const failure=Object.assign(new Error('browser unavailable'),{code:'LAYOUT_BROWSER_UNAVAILABLE'})
 await a.rejects(fitMeasuredPreviewMatrix([page],fail,{},()=>{throw failure}),e=>e===failure)
})
test('duplicate or untargeted issue set cannot silently alter any page',async()=>{
 const never=()=>{throw Error('unexpected verifier invocation')}
 a.equal(await fitMeasuredPreviewMatrix([page],{...fail,pageIssues:[issue,issue]}, {},never),null)
 a.equal(await fitMeasuredPreviewMatrix([page],{...fail,pageIssues:[{...issue,slotId:'not-table'}]}, {},never),null)
 a.equal(await fitMeasuredPreviewMatrix([page],{...fail,pageIssues:[issue,{...issue,pageId:'other'}]}, {},never),null)
})
test('ordinary nonmatrix, explicit qualitative and merged tables keep presentation behavior',()=>{
 const merged={...table,rows:table.rows.map((r,i)=>i===0?[r[0],r[1],'']:r),merges:[{row:0,column:1,rowSpan:1,colSpan:2}]}
 a.equal(renderPresentationTable(merged,{measuredComparisonMatrix:true}),renderPresentationTable(merged,{}))
 a.equal(renderPresentationTable(table,{measuredComparisonMatrix:true,preserveStructure:true}),renderPresentationTable(table,{preserveStructure:true}))
})
test('legacy promotion is admissible only for the exact page whose text was already fitted',async()=>{
 const legacy={...page,nativeLayout:{...page.nativeLayout,renderer:'pre-design-native-html-v1.0',platformStructuredDefault:false,layout:{kind:'table',slots:[{role:'table'}]}}}
 let promoted=0
 const opts={fitted:new Set([legacy.id]),promoteLegacy(p){promoted++;a.equal(p,legacy);return page.nativeLayout}}
 const verify=async([p])=>{a.equal(p.item,legacy.item);a.equal(p.nativeLayout,page.nativeLayout);a.equal(p.measuredComparisonMatrixVersion,1);return {pass:true}}
 a.equal(await fitMeasuredPreviewMatrix([legacy],fail,{},verify,{...opts,fitted:new Set()}),null)
 a.equal(promoted,0)
 const yes=await fitMeasuredPreviewMatrix([legacy],fail,{},verify,opts)
 a.equal(yes?.qa.pass,true);a.equal(promoted,1)
})
