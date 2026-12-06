import test from 'node:test';
import assert from 'node:assert/strict';
import {renderSourceChronologyAsTable as r} from './source-only-chronology.mjs';
const original = {id:'synthetic',evidenceIndexes:[0,2],title:'章节',paragraphs:['正文'],points:['要点'],
  timeline:{title:'已核验事件',events:[{label:'1998',description:'事件甲'},{label:'2008'},{label:'2015',description:'事件乙'}]}};
test('preserves exact facts, order, reference binding, matrix structure and unrelated content',()=>{
 const actual=r(original); const {timeline,...rest}=original;
 assert.deepEqual(actual,{...rest,table:{columns:['时间／阶段','已核验事件'],rows:[['1998','事件甲'],['2008',''],['2015','事件乙']]}});
 assert.equal(r(actual),actual);assert.ok(original.timeline);
});
test('no evidence, malformed index, singleton and oversized title remain unapproved',()=>{
 for(const i of [{...original,evidenceIndexes:[]},{...original,evidenceIndexes:[-1]},
  {...original,timeline:{events:[original.timeline.events[0]]}},
  {...original,timeline:{...original.timeline,title:'一'.repeat(101)}}])assert.equal(r(i),i);
});
test('ambiguous event, preexisting assets, external media and composition stay unchanged',()=>{
 for(const i of [{...original,table:{}},{...original,illustration:{}},{...original,figures:[{source:'web'}]},
  {...original,presentation:{layout:'composition'}},{...original,timeline:{events:[{label:'A',url:'not-a-field'},{label:'B'}]}}])assert.equal(r(i),i);
});
import {planSourceOnlyMediaCheck} from './source-only-media-preflight.mjs';
const validatePage=([{item}])=>{
 if(item.timeline||item.illustration||item.figures?.some(f=>f.source==='web'))
  throw Object.assign(new Error('source-only media'),{code:'SOURCE_ONLY_MEDIA'});
};
test('merged preflight identifies inherited original page before repairing unrelated text',()=>{
 const first={id:'original-block',items:[{paragraphs:['前页']},original]};
 const patched={id:'edited-block',items:[{paragraphs:['返修后的另一页']}]};
 const draft={blocks:[first,patched]};
 const args={draft,photoIds:new Set(),validatePage,originForBlock:id=>id===first.id?'initial':'repair'};
 const before=planSourceOnlyMediaCheck(args);
 assert.deepEqual(before.findings,[{blockId:'original-block',pagePosition:2,origin:'initial',code:'SOURCE_ONLY_MEDIA'}]);
 const after=planSourceOnlyMediaCheck({...args,convertChronology:true});
 assert.deepEqual(after.findings,[]);assert.equal(after.draft.blocks[1],patched);
 assert.deepEqual(after.conversions,[{blockId:'original-block',pagePosition:2,origin:'initial'}]);
 for(const block of after.draft.blocks)for(const item of block.items)validatePage([{item}]);
 assert.equal(draft.blocks[0],first);
});
test('a later disallowed photo is still rejected on merged publication preflight',()=>{
 const draft={blocks:[{id:'old',items:[original]},{id:'new',items:[{figures:[{source:'web'}]}]}]};
 const x=planSourceOnlyMediaCheck({draft,photoIds:new Set(),validatePage,originForBlock:id=>id,convertChronology:true});
 assert.deepEqual(x.findings,[{blockId:'new',pagePosition:1,origin:'new',code:'SOURCE_ONLY_MEDIA'}]);
 assert.equal(x.conversions.length,1);
});
