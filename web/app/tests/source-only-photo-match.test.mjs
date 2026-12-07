import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareOriginalPhotoMatch,originalPhotoMatchPrompt,applyOriginalPhotoMatch} from '../src/source-only-photo-match.mjs'
const materialId='e8221326-e03b-4b7e-8a69-2fcd23216924',sha256='a'.repeat(64)
const photo={materialId,sha256,contentStatus:'metadata-only'}
const item={title:'入口街道空间关系',paragraphs:['南侧街道与现有入口相接，步行空间有连续遮蔽。'],points:['现有入口保留。'],evidenceIndexes:[1],researchRefs:[{taskId:'outline-01-1',conclusionIndexes:[0]}],
 pageIntent:{relationship:'spatial',purpose:'说明已核实的位置关系',visualPriority:'text'},presentation:{layout:'focus',note:'对照文字。'}}
function fixture(i=item){
 const draft={reportTitle:'入口条件',blocks:[{id:'outline-01-1',sectionEvidenceIndexes:[1],items:[i],internalNotes:['尚不清楚通行权。']},
  {id:'outline-02-1',publication:'notes-only',items:[],internalNotes:['未知。']}]}
 const plan=prepareOriginalPhotoMatch(JSON.stringify(draft),[photo],new Set(['outline-01-1']))
 const answer={outcome:'depicts-page-object',pageKey:plan?.pages[0].pageKey,materialId,assetHash:sha256,anchor:'现有入口',
  observed:'能看到现有入口与相接路面。'}
 return {draft,plan,answer}
}
test('one relevant verified project image lands on the exact reviewed page without changing copy or evidence',()=>{
 const {draft,plan,answer}=fixture()
 assert.match(originalPhotoMatchPrompt(plan),/允许一个都没有/)
 const matched=applyOriginalPhotoMatch(plan,JSON.stringify(answer))
 const report=JSON.parse(matched.response),row=report.blocks[0].items[0]
 assert.equal(row.figure.materialId,materialId)
 assert.equal(row.figure.caption,'现有入口')
 for(const k of ['title','paragraphs','points','evidenceIndexes','researchRefs'])assert.deepEqual(row[k],item[k])
 assert.deepEqual(report.blocks[1],draft.blocks[1])
 assert.equal(matched.receipt.sourceHash,sha256)
 assert.equal(plan.raw.blocks[0].items[0].figure,undefined)
})
test('photo matching prompt specifies the same literal visual anchor accepted by validation',()=>{
 const {plan}=fixture()
 const prompt=originalPhotoMatchPrompt(plan)
 assert.match(prompt,/3–24/)
 assert.match(prompt,/不含空格/)
 assert.match(prompt,/observed.*逐字.*anchor/)
 assert.match(prompt,/整句/)
})

test('reject no match, wrong asset, stale page, made-up anchor and unsupported source claims',()=>{
 const {plan,answer}=fixture()
 assert.equal(applyOriginalPhotoMatch(plan,'{"outcome":"not-relevant"}'),null)
 for(const delta of [{assetHash:'b'.repeat(64)},{pageKey:'c'.repeat(64)},{anchor:'新规划入口'},
  {anchor:'南侧街道',observed:'只看到入口，街道不在画面内。'}]){
  assert.equal(applyOriginalPhotoMatch(plan,JSON.stringify({...answer,...delta})),null)
 }
 assert.throws(()=>applyOriginalPhotoMatch(plan,JSON.stringify({...answer,caption:'加入未批准结论'})))
 plan.raw.blocks[0].items[0].paragraphs=['替换后的段落']
 assert.equal(applyOriginalPhotoMatch(plan,JSON.stringify(answer)),null)
})
test('no uncontrolled pairing for unrelated pages, unreviewed sections or already used photo',()=>{
 for(const change of [{table:{columns:[],rows:[]}},{figure:{materialId,caption:'already present'}},
  {evidenceIndexes:[]},{pageIntent:{...item.pageIntent,relationship:'comparison'}},{presentation:{...item.presentation,archetypeId:'custom'}}]){
  assert.equal(fixture({...item,...change}).plan,null)
 }
 const {draft}=fixture()
 assert.equal(prepareOriginalPhotoMatch(JSON.stringify(draft),[photo],new Set(['outline-02-1'])),null)
})
