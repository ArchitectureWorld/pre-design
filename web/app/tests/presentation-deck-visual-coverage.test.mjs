import test from 'node:test'
import assert from 'node:assert/strict'
import {presentationDeckVisualCoverageIssue} from '../src/presentation-page-policy.mjs'

const textPage=id=>({id,title:id,paragraphs:['一段完整的解释性正文。'],points:[],pageIntent:{visualPriority:'text'}})
const chartPage=id=>({id,title:id,paragraphs:['本页比较两个有依据的方向。'],points:[],chart:{type:'bar',title:'方向比较',categories:['方向甲','方向乙'],series:[{name:'已核验指标',values:[1,2]}]}})
const imagePage=id=>({id,title:id,paragraphs:['入口空间与步行活动的关系。'],points:[],figure:{materialId:id,caption:'入口空间与步行活动'}})

test('a single-page interim note is not forced to invent an image',()=>{
 assert.equal(presentationDeckVisualCoverageIssue([textPage('single-note')]),null)
})

test('a deck made entirely of text-led pages is rejected',()=>{
 const issue=presentationDeckVisualCoverageIssue(Array.from({length:6},(_,i)=>textPage('text-'+i)))
 assert.match(issue,/整册图文覆盖不足/)
 assert.match(issue,/文字主导页最多占 25%/)
})

test('a balanced deck with limited text pages and at least thirty percent image pages is accepted',()=>{
 const pages=[imagePage('image-1'),imagePage('image-2'),chartPage('chart-1'),chartPage('chart-2'),chartPage('chart-3'),textPage('text-1')]
 assert.equal(presentationDeckVisualCoverageIssue(pages),null)
})

test('a deck with enough charts but too few actual image pages is rejected',()=>{
 const pages=[imagePage('image-1'),...Array.from({length:4},(_,i)=>chartPage('chart-'+i)),textPage('text-1')]
 assert.match(presentationDeckVisualCoverageIssue(pages),/整册图片覆盖不足/)
})

test('a deck with too many text-led pages is rejected even when some images exist',()=>{
 const pages=[imagePage('image-1'),imagePage('image-2'),chartPage('chart-1'),chartPage('chart-2'),textPage('text-1'),textPage('text-2')]
 assert.match(presentationDeckVisualCoverageIssue(pages),/整册图文覆盖不足/)
})

test('explicit source-only projects retain their no-generated-image constraint but cannot become all-text decks',()=>{
 const pages=[...Array.from({length:5},(_,i)=>chartPage('chart-'+i)),textPage('text-1')]
 assert.equal(presentationDeckVisualCoverageIssue(pages,{requireImages:false}),null)
 assert.match(presentationDeckVisualCoverageIssue(pages),/整册图片覆盖不足/)
})

test('transition pages do not distort the public-content coverage ratio',()=>{
 const pages=[imagePage('image-1'),imagePage('image-2'),chartPage('chart-1'),chartPage('chart-2'),textPage('text-1'),{id:'transition',pageRole:'transition'}]
 assert.equal(presentationDeckVisualCoverageIssue(pages),null)
})
