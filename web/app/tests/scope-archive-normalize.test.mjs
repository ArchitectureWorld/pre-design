import test from 'node:test'
import assert from 'node:assert/strict'
import {pinSeparatedSpatialRoles,collapseRepeatCitedMembers} from '../src/separated-scope-writer.mjs'

const text='承雨范围涉及甲村、乙村、丙村、丁村共4村；水库出库至另一条河的汇入口全长4.6km。';
const fact='规划承雨范围内涉及行政村共4个：甲村、乙村、丙村、丁村。';
const evidence=[{kind:'content',quote:fact},{kind:'content',quote:'水库出库至另一条河的汇入口全长4.6km。'}];
const request={previous:'水库承雨区（含4村和4.6km河段）',facts:evidence.map((e,index)=>({index,text:e.quote})),
 factRefs:[{index:0,evidenceIndexes:[0]},{index:1,evidenceIndexes:[1]}]};
test('only exactly matching source-confirmed ordered names may be collapsed',()=>{
 const p=pinSeparatedSpatialRoles(request,evidence);
 assert.deepEqual(p.directlyCitedNames,['甲村','乙村','丙村','丁村']);
 assert.equal(collapseRepeatCitedMembers(text,p),'承雨范围涉及4村；水库出库至另一条河的汇入口全长4.6km。');
 for(const val of [text.replace('甲村','戊村'),text.replace('甲村、乙村','乙村、甲村'),text.replace('承雨范围涉及','沿线'),text+text]){
  assert.equal(collapseRepeatCitedMembers(val,p),val);
 }
});
test('an independent count without matching names is not permission to normalize',()=>{
 const p=pinSeparatedSpatialRoles(request,[{kind:'content',quote:'规划承雨范围内涉及行政村共4个。'},evidence[1]]);
 assert.ok(p);assert.equal(p.directlyCitedNames,undefined);
 assert.equal(collapseRepeatCitedMembers(text,p),text);
});
