import test from 'node:test'
import assert from 'node:assert/strict'
import {pinSeparatedSpatialRoles,separatedSpatialWords} from '../src/separated-scope-writer.mjs'
import {qualifyWriterPlan,applyQualifiedFields} from '../src/repair-writer.mjs'

const old='管理范围和承雨面积25.98km²（含下游4村、4.6km干流）。'
const fact0='流域承雨范围内涉及行政村共4个。', fact1='河流出库，经甲地至河口入沙河，全长4.6km。'
const key='paragraphs.0',correct='管理范围与水库承雨面积25.98km²。少潭河承雨范围涉及的4村；出库至入沙河河段长4.6km。';
const E=[{kind:'content',quote:fact0},{kind:'content',quote:fact1}];
const anchor={path:key,previous:old,factIndexes:[0,1],facts:[{index:0,text:fact0},{index:1,text:fact1}],
 evidenceIndexes:[0,1],factRefs:[{index:0,evidenceIndexes:[0]},{index:1,evidenceIndexes:[1]}]};
test('independently cites an area population and a measured outlet reach',()=>{
 const proof=pinSeparatedSpatialRoles(anchor,E)
 assert.deepEqual(proof,{count:'4',km:'4.6',villageFact:0,linearFact:1})
 assert.ok(separatedSpatialWords(correct,proof));
 for(const text of [
  old,
  '承雨范围涉及的4村，出库至入沙河河段长4.6km。',
  '承雨范围涉及的4村；出库至入沙河河段长4.6km；下游4村。',
  '承雨范围涉及的4村；出库至入沙河河段长4.6km；集水范围涵盖出库4.6km。',
  '承雨范围涉及的4村；出库至入沙河河段长4.6km²。',
 ]) assert.equal(separatedSpatialWords(text,proof),false,text);
});
test('evidence role binding rejects swapped references, merged claims and wrong units',()=>{
 assert.equal(pinSeparatedSpatialRoles({...anchor,factRefs:[{index:0,evidenceIndexes:[1]},{index:1,evidenceIndexes:[0]}]},E),null)
 const merged={...anchor,facts:[{index:0,text:fact0+fact1}],factRefs:[{index:0,evidenceIndexes:[0,1]}]}
 assert.equal(pinSeparatedSpatialRoles(merged,E),null)
 assert.equal(pinSeparatedSpatialRoles({...anchor,previous:old.replace('4.6km','4.6km²')},E),null)
});
test('scoped writer preserves the original numbers, evidence counts and non-target page',()=>{
 const d={id:'draft',blocks:[{id:'block',items:[{id:'it',paragraphs:[old,'Unchanged.'],evidenceIndexes:[0,1]},{id:'other',paragraphs:['Neighbor.'],evidenceIndexes:[]}]}]}
 const scope={draftId:d.id,blockId:'block',itemId:'it',evidenceIndexes:[0,1],targets:[anchor]}
 const plan=qualifyWriterPlan({draft:d,scope,evidence:E,targets:[{path:key,separateSpatialRoles:true}]})
 assert.ok(plan)
 const apply=text=>applyQualifiedFields(d,plan,JSON.stringify({changes:[{path:key,text}]}))
 const edited=apply(correct);
 assert.deepEqual(edited.blocks[0].items[1],d.blocks[0].items[1])
 assert.equal(edited.blocks[0].items[0].paragraphs[1],'Unchanged.')
 assert.throws(()=>apply(correct.replace('25.98km²','25.89km²')),/数字/)
 assert.throws(()=>apply(correct.replace('4村','4个村')),/数字/)
});
