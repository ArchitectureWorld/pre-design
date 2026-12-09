import test from 'node:test'
import assert from 'node:assert/strict'
import * as checks from '../src/section-review-reference-presence.mjs'
const quote='2024年试点目标为60%，不是实际完成率。'
const material={kind:'content',materialId:'source-a',locator:'PDF物理第5页',quote}
const candidateHash='a'.repeat(64), taskId='outline-06-2'
const candidate={candidateHash,finding:{taskId,conclusions:[
 {text:'2024年试点目标为60%。',evidenceIndexes:[1]},
 {text:'研究方案衔接试点目标。',evidenceIndexes:[1]},
]}}
const verdict={decision:'revise',modelDecision:'revise',modelIssues:['a','b'],issues:['a','b'],issueDetails:[
 {target:'finding.conclusions[0]',original:'试点目标为60%',problem:'该结论引用了本轮 evidence 表中不存在的编号 1，且缺少证据。'},
 {target:'finding.conclusions[1]',original:'衔接试点目标',problem:'引用了不存在的编号 1；应补证。'},
]}
const entries=[{...material,quote:'另一段'},material],packet={candidateHash,task:{id:taskId},evidence:entries.map((e,i)=>({...e,index:i})),finding:candidate.finding}
test('a whole negative review based on missing numbers is not operative when the exact sent refs are present',()=>{
 const x=checks.presentReferenceReviewConflict(candidate,verdict,entries,packet)
 assert.deepEqual(x,{code:'SECTION_REVIEW_REFERENCE_PRESENT',targets:['finding.conclusions[0]','finding.conclusions[1]'],indexes:[1]})
 assert.equal(verdict.decision,'revise')
})
test('absence, duplicate numbers and unverifiable source or candidate remain with the ordinary reviewer',()=>{
 for(const pk of [{...packet,evidence:packet.evidence.slice(0,1)},{...packet,evidence:[...packet.evidence,packet.evidence[1]]},
  {...packet,candidateHash:'b'.repeat(64)},{...packet,evidence:[packet.evidence[0],{...packet.evidence[1],locator:'另一物理页'}]},
  {...packet,finding:{...candidate.finding,conclusions:[{...candidate.finding.conclusions[0],evidenceIndexes:[]},candidate.finding.conclusions[1]]}}])
  assert.equal(checks.presentReferenceReviewConflict(candidate,verdict,entries,pk),null)
})
test('a genuine content mismatch, absent candidate reference, positive verdict and mixed defect are not classified away',()=>{
 for(const p of ['编号 1 存在但口径不同','编号 1 的引文不支持归因','引用了不存在的编号 2','编号不存在 1 或 2','如果引用了不存在的编号 1，再补引','不是引用了不存在的编号 1'])
  assert.equal(checks.presentReferenceReviewConflict(candidate,{...verdict,issueDetails:[verdict.issueDetails[0],{...verdict.issueDetails[1],problem:p}]},entries,packet),null)
 assert.equal(checks.presentReferenceReviewConflict(candidate,{...verdict,decision:'pass'},entries,packet),null)
})
