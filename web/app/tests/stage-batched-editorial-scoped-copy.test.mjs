import test from 'node:test'
import a from 'node:assert/strict'
import {makeCopySlots,applyCopySlots} from '../src/stage-batched-editorial/scoped-copy.mjs'
const original=()=>({reportTitle:'专题研究',editorial:{chapters:[{id:'01',lead:'交通条件'}]},blocks:[{
 id:'outline-01-1',sectionText:'现状航拍记录2021年修缮范围411米。',sectionEvidenceIndexes:[2],
 items:[{paragraphs:['现状航拍所见为场地入口。','历史修缮不是出行距离。'],evidenceIndexes:[2],figure:{source:'x',caption:'入口'}}]}]})
const findings=[{target:'outline-01-1',field:'节正文',category:'汇报用语'},{target:'outline-01-1-item-1',field:'页结论',category:'汇报用语'}]
const run=(edits,source=original())=>JSON.parse(applyCopySlots(makeCopySlots(JSON.stringify(source),findings),JSON.stringify({edits})))
const good=()=>[{id:'text-1',text:'2021年修缮范围记录为411米。'},{id:'text-2',text:'鸟瞰画面展示场地入口。'}]
test('updates only explicitly targeted strings and preserves all media and evidence',()=>{
 const out=run(good()),expect=original()
 expect.blocks[0].sectionText=good()[0].text
 expect.blocks[0].items[0].paragraphs[0]=good()[1].text
 a.deepEqual(out,expect)
})
test('declines altered numbers, new internal language and new data keys',()=>{
 for(const text of ['2021年修缮范围为410米。','2021年修缮原件为411米。']) {
  const edits=good();edits[0].text=text;a.throws(()=>run(edits),{code:'SOURCE_ONLY_EDITORIAL'})
 }
 const edits=good();edits[0].researchRefs=[];a.throws(()=>run(edits),{code:'SOURCE_ONLY_EDITORIAL'})
})
test('declines wrong scope, duplicate targets, and explicit attribution',()=>{
 const raw=JSON.stringify(original())
 a.throws(()=>makeCopySlots(raw,[...findings,findings[0]]),{code:'SOURCE_ONLY_EDITORIAL'})
 a.throws(()=>makeCopySlots(raw,[{...findings[1],field:'图题'}]),{code:'SOURCE_ONLY_EDITORIAL'})
 const doc=original();doc.blocks[0].sectionText+='摄影：某某。';a.throws(()=>run(good(),doc),{code:'SOURCE_ONLY_EDITORIAL'})
})
