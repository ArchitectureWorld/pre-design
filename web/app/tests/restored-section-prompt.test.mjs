import test from 'node:test'
import a from 'node:assert/strict'
import {restoredSectionPrompt} from '../src/restored-section-prompt.mjs'
const id='outline-02-3',expected=()=>({ids:[id],headerKeys:[],blocks:[{id,publication:'notes-only',items:[]}],issues:[{target:id,field:'已审成果',category:'report-structure'}]})
test('notes-only restoration shows actual block and page IDs and forbids a public enum or string page',()=>{
 const p=restoredSectionPrompt(expected())
 a.match(p,/省略 publication/u);a.match(p,/不能用字符串/u)
 const s=JSON.parse(p.slice(p.indexOf('形状：')+3))
 a.equal(s.blocks[0].id,id);a.equal(s.blocks[0].items[0].id,id+'-item-1')
 a.equal(typeof s.blocks[0].items[0].title,'string')
 a.ok(Array.isArray(s.blocks[0].items[0].paragraphs));a.ok(Array.isArray(s.blocks[0].items[0].points));a.ok(Array.isArray(s.blocks[0].items[0].evidenceIndexes))
 a.ok(!('publication' in s.blocks[0]))
})
test('does not alter another repair type, already public page, headers or wider scope',()=>{
 for(const p of [{...expected(),headerKeys:['editorial']},{...expected(),issues:[{target:id,field:'案例展开',category:'page-visual'}]},{...expected(),blocks:[{id,items:[{}]}]},{...expected(),ids:[id,'outline-03-2']}])a.equal(restoredSectionPrompt(p),'')
})

test('restoring a formerly notes-only section supplies the required native page layout',()=>{
 const p=restoredSectionPrompt(expected());const row=JSON.parse(p.slice(p.indexOf('形状：')+3)).blocks[0].items[0]
 a.deepEqual(row.presentation,{layout:'focus',note:'分列本页的要点和适用条件。'})
 a.match(p,/每个公开页面必须填写 presentation/u)
})
