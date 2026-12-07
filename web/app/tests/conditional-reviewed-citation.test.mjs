import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {projectConditionalCitation as project} from '../src/conditional-reviewed-citation.mjs'
const digest=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex')
const seed=()=>{
 const item=(page,quote,materialId='assigned')=>({kind:'content',pages:[page],quote,materialId})
 const evidence=[item(2,'记录了原有活动设施'),item(3,'记录了已有社区空间')]
 const target='方向二：社区活动；页15记载旧馆改造，须征得许可。'
 const card={finding:{taskId:'options',status:'conditional',answer:'两个备选，均未选定。',gaps:['需核对开放条件。'],
  conclusions:[{kind:'proposal',text:'方向一：户外观察',assumptions:['需安全核验'],evidenceIndexes:[0]},
   {kind:'proposal',text:target,assumptions:['开放许可待核'],evidenceIndexes:[1]}]},evidence}
 const candidate={...card,candidateHash:digest(card)}
 const review={decision:'revise',modelDecision:'revise',issues:['独立审查意见'],modelIssues:['独立审查意见'],
  issueDetails:[{target:'finding.conclusions[1]',original:'页15记载旧馆改造',evidenceIndexes:[3],problem:'未包含物理页15的原文证据，请补上引用。'}]}
 return {candidate,review,reviewEvidence:[...evidence,item(8,'无关资料','other'),item(15,'档案记载旧馆曾经改造')],materialIds:['assigned'],digest}
}
test('only one reviewed original entry follows the explicitly cited proposal; no word or sibling changes',()=>{
 const f=seed(),out=project(f)
 assert.equal(out.reviewIndex,3);assert.equal(out.candidateIndex,2)
 assert.deepEqual(out.value.evidence,[...f.candidate.evidence,f.reviewEvidence[3]])
 assert.deepEqual(out.value.finding.conclusions[0],f.candidate.finding.conclusions[0])
 assert.deepEqual(out.value.finding.conclusions[1],{...f.candidate.finding.conclusions[1],evidenceIndexes:[1,2]})
 assert.equal(out.value.finding.answer,f.candidate.finding.answer)
 assert.deepEqual(out.value.finding.gaps,f.candidate.finding.gaps)
 assert.notEqual(out.value.candidateHash,f.candidate.candidateHash)
})
test('rejects mismatched sentence, page, unassigned source, conflicting issue, evidence tampering or wrong identity',()=>{
 for(const alter of [
  f=>{f.review.issueDetails[0].original='页15不存在的说法'},f=>{f.review.issueDetails[0].evidenceIndexes=[2]},
  f=>{f.reviewEvidence[3].pages=[16]},f=>{f.reviewEvidence[3].materialId='other'},
  f=>{f.review.issues.push('另一个问题')},f=>{f.review.issueDetails[0].problem='结论与原文矛盾'},
  f=>{f.reviewEvidence[0]={...f.reviewEvidence[0],quote:'被篡改的原文'}},
  f=>{f.candidate.candidateHash='0'.repeat(64)}
 ]){const f=seed();alter(f);assert.equal(project(f),null)}
})
test('an already bound pointer is rejected rather than credited as a fix',()=>{
 const f=seed(),{candidateHash,...body}=f.candidate
 body.evidence.push(f.reviewEvidence[3]);body.finding.conclusions[1].evidenceIndexes.push(2)
 f.candidate={...body,candidateHash:digest(body)};f.reviewEvidence=[...body.evidence];f.review.issueDetails[0].evidenceIndexes=[2]
 assert.equal(project(f),null)
})
