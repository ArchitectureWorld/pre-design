import test from 'node:test'
import assert from 'node:assert/strict'
import {omitUnboundGapReferent} from '../src/gap-referent-projection.mjs'

function fixture(ref, subject){
 const original='与'+ref+'（物理页19）标注'+subject+'的对应关系'
 const prefix='历史名册记载的对象名称'
 const tail='及现行登记未核实，无法据此划定服务范围。'
 const candidate={finding:{taskId:'test',answer:'原记载不代表当前状况。',conclusions:[{kind:'fact',text:'历史名册已登记三个对象。',evidenceIndexes:[1]}],gaps:[prefix+original+tail,'本地现状数据尚缺。']}}
 const review={decision:'revise',modelDecision:'revise',issues:['one'],modelIssues:['one'],issueDetails:[{target:'finding.gaps[0]',original,problem:'“'+ref+'”未在本次证据中出现，应删除该未证图件，或改为不指定具体图件。',evidenceIndexes:[]}]}
 return {candidate,review,prefix,tail,original}
}
test('one unbound source label can be removed without modifying the unknown or findings',()=>{
 for(const [ref,name] of [['村落索引图','村名'],['地下管线附图','井位'],['园区设备表','设备名称']]){
  const {candidate,review,prefix,tail}=fixture(ref,name),r=omitUnboundGapReferent(candidate,review,['历史名册'])
  assert.ok(r)
  assert.deepEqual(r.finding,{...candidate.finding,gaps:[prefix+'的实际对应关系'+tail,candidate.finding.gaps[1]]})
  assert.equal(candidate.finding.gaps.length,2)
 }
})
test('cannot remove a verified source, binding caveat, or referent also used in factual claims',()=>{
 const x=fixture('村落索引图','村名')
 assert.equal(omitUnboundGapReferent(x.candidate,x.review,['《村落索引图》页眉']),null)
 const y=fixture('项目用地红线图','村名')
 assert.equal(omitUnboundGapReferent(y.candidate,y.review,[]),null)
 x.candidate.finding.conclusions[0].text='村落索引图用于确认村名。'
 assert.equal(omitUnboundGapReferent(x.candidate,x.review,[]),null)
})
test('recovers neither generic feedback nor duplicate and positive assertions',()=>{
 const {candidate,review}=fixture('村落索引图','村名')
 const generic=structuredClone(review);generic.issueDetails[0].problem='需要再核实名称'
 assert.equal(omitUnboundGapReferent(candidate,generic,[]),null)
 const duplicate=structuredClone(candidate);duplicate.finding.gaps[1]=candidate.finding.gaps[0]
 assert.equal(omitUnboundGapReferent(duplicate,review,[]),null)
 candidate.finding.gaps[0]=candidate.finding.gaps[0].replace('未核实','一致')
 assert.equal(omitUnboundGapReferent(candidate,review,[]),null)
})
