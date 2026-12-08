import test from 'node:test'
import assert from 'node:assert/strict'
import {scopeRoleHints} from '../src/scope-role-hints.mjs'

const quote='出库经甲地至河口，全长4.6km；承雨范围内涉及行政村共4个：甲村、乙村、丙村、丁村。'
const source=(text)=>({kind:'content',quote:text})
const selected=(text)=>({kind:'proposal',text,evidenceIndexes:[0],assumptions:[]})
test('flags relabelled villages even if the larger geographic relation is qualified',()=>{
 const finding={answer:'出库后4.6km干流及沿线4村并列纳入治理协作对象，不作空间包含判定。',
  conclusions:[selected('将下游4村列入协作对象。')]};
 const hints=scopeRoleHints(finding,[source(quote)]);
 assert.deepEqual(hints.map(h=>[h.target,h.original,h.evidenceIndexes]),[
  ['finding.answer','沿线4村',[0]],['finding.conclusions[0]','下游4村',[0]],
 ]);
});
test('de-anchors numbers exactly and does not reject explicitly supported qualifiers',()=>{
 const actual='入区道路沿线涉及4个行政村，分别为甲、乙、丙、丁。';
 const finding={answer:'协作优先考虑沿线4村。',conclusions:[{...selected('沿线4村'),evidenceIndexes:[0,1]}]};
 assert.deepEqual(scopeRoleHints(finding,[source(quote),source(actual)]),[]);
 assert.deepEqual(scopeRoleHints({answer:'沿线14村。',conclusions:[selected('沿线14处设施')]},[source(quote)]),[]);
});
test('retains uncertainty and does not mistake different or unrelated mentions for conflicting roles',()=>{
 const f={answer:'是否为沿线4村尚待核实。',conclusions:[selected('少潭河承雨范围涉及4村。'),selected('分期纳入4个沿线村，数量只是计划。')]};
 assert.deepEqual(scopeRoleHints(f,[source(quote)]),[]);
 assert.deepEqual(scopeRoleHints({answer:'沿线4村。',conclusions:[selected('沿线4村。')]},[{kind:'project_record',quote}]),[]);
});
test('works across locations and object kinds without matching a project name',()=>{
 const f={answer:'园区的道路沿线3处设施。',conclusions:[selected('下游2个社区'),{...selected('沿线3处设施'),evidenceIndexes:[]}]};
 assert.deepEqual(scopeRoleHints(f,[source('产业园规划范围内涉及设施共3处；另一路径通往市场。')]).map(h=>h.target),['finding.answer']);
});
test('retains a full-width original for exact reviewer locations',()=>{
 const original='沿线４个行政村';
 const f={answer:original,conclusions:[selected('承雨范围涉及4村。')]};
 assert.equal(scopeRoleHints(f,[source(quote)])[0]?.original,original);
});
