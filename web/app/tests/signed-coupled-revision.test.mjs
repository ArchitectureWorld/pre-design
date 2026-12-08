import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import * as groups from '../src/review-sentence-groups.mjs'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const evidence=[{kind:'content',quote:'文档记载有加工点'},{kind:'content',quote:'水库以防洪为主'}]
const finding={taskId:'test-foo',answer:'首段保持。加工是当地主要产业。尾段保持。',conclusions:[{kind:'fact',text:'水库以防洪为主',evidenceIndexes:[1]},{kind:'inference',text:'加工主导当地经济',evidenceIndexes:[0],assumptions:['据既有文档']}],gaps:['待补实地核验']}
const body={finding,evidence}
const candidate={...body,candidateHash:hash(body)}
const issueDetails=[{target:'finding.answer',original:'加工是当地主要产业',evidenceIndexes:[0],problem:'资料记录加工点，未证明本地经济结构'}]
const verdict={decision:'revise',modelDecision:'revise',issueDetails,issues:[issueDetails[0].problem],modelIssues:[issueDetails[0].problem],candidateHash:candidate.candidateHash}
const packet={edits:[{index:0,text:'文档记载有加工点，经济地位待核'}],inference:'文档仅能确认记录时点有加工点，经济地位仍待核验'}
const grant={taskId:finding.taskId,candidateHash:candidate.candidateHash,verdictHash:hash(verdict),packetHash:hash(packet),inferenceIndex:1,inferenceBeforeHash:hash(finding.conclusions[1]),relatedIssueIndexes:[0]}
const run=(over={})=>groups.applyAuthorizedCoupledRevision?.({candidate,verdict,packet,grant,digest:hash,...over})
test('coupled edit makes answer and linked inference consistent with all other fields intact',()=>{
 const out=run()
 a.equal(out?.finding.answer,'首段保持。文档记载有加工点，经济地位待核。尾段保持。')
 a.deepEqual(out.finding.conclusions,[finding.conclusions[0],{...finding.conclusions[1],text:packet.inference}])
 a.deepEqual(out.finding.gaps,finding.gaps)
 a.deepEqual(out.evidence,evidence)
 a.equal(out.candidateHash,hash({finding:out.finding,evidence}))
 a.equal(candidate.finding.conclusions[1].text,'加工主导当地经济')
})
for (const [name, overrides] of Object.entries({
  'tampered packet':{packet:{...packet,inference:'正式认定加工主导当地经济'}},
  'arbitrary fact slot':{grant:{...grant,inferenceIndex:0,inferenceBeforeHash:hash(finding.conclusions[0])}},
  'wrong prior decision':{verdict:{...verdict,decision:'pass'}},
  'stale candidate contents':{candidate:{...candidate,finding:{...finding,gaps:[]}}},
  'no overlap between inference and cited reviewer evidence':{grant:{...grant,relatedIssueIndexes:[]}},
  'platform adjudicated decision':{verdict:{...verdict,platformGate:{reason:'x'}},grant:{...grant,verdictHash:hash({...verdict,platformGate:{reason:'x'}})}},
  'signed but added quantity':(()=>{const bad={...packet,inference:'文档记载18万亩，仍待核验'};return {packet:bad,grant:{...grant,packetHash:hash(bad)}}})(),
  'signed but escalated unrelated citation':(()=>{const bad={...packet,evidenceIndexes:[1]};return {packet:bad,grant:{...grant,packetHash:hash(bad)}}})(),
}))test('rejects '+name,()=>a.equal(run(overrides),null))

const {candidateHash:_,...stockVerdict}=verdict
const nativeRaw=JSON.stringify({taskId:finding.taskId,candidateHash:candidate.candidateHash,decision:'revise',issues:issueDetails})
const packet2={...packet,methodAssumption:'拟将访客与运营者作为两类调查对象；该分类尚未验证，不代表实际需求。'}
const grant2={...grant,verdictHash:hash(stockVerdict),packetHash:hash(packet2),reviewEnvelopeHash:hash(nativeRaw)}
const again=(over={})=>groups.applyAuthorizedCoupledRevisionFromArchive?.({candidate,verdict:stockVerdict,verifiedEnvelope:nativeRaw,packet:packet2,grant:grant2,digest:hash,...over})
test('restores exact hash from verified native envelope and appends one prospective assumption',()=>{
 const out=again()
 a.deepEqual(out?.finding.conclusions[1].assumptions,['据既有文档',packet2.methodAssumption])
 a.deepEqual(out.finding.conclusions[0],finding.conclusions[0])
 a.equal(out.finding.conclusions[1].text,packet2.inference)
 a.deepEqual(out.finding.gaps,finding.gaps)
 a.deepEqual(out.evidence,evidence)
 a.equal(out.candidateHash,hash({finding:out.finding,evidence}))
})
for(const [label,over] of Object.entries({
 'wrong native candidate':(()=>{const bad=nativeRaw.replace(candidate.candidateHash,'0'.repeat(64));return {verifiedEnvelope:bad,grant:{...grant2,reviewEnvelopeHash:hash(bad)}}})(),
 'different envelope hash':{verifiedEnvelope:nativeRaw+' '},
 'a proposed method misrepresented as evidence':(()=>{const bad={...packet2,methodAssumption:'两类调查对象已经确认，代表实际需求。'};return {packet:bad,grant:{...grant2,packetHash:hash(bad)}}})(),
 'new exact population count':(()=>{const bad={...packet2,methodAssumption:'拟将100人列入调查对象，尚未验证。'};return {packet:bad,grant:{...grant2,packetHash:hash(bad)}}})(),
 'changed issue evidence in archived review':(()=>{const bad=JSON.stringify({taskId:finding.taskId,candidateHash:candidate.candidateHash,decision:'revise',issues:[{...issueDetails[0],evidenceIndexes:[1]}]});return {verifiedEnvelope:bad,grant:{...grant2,reviewEnvelopeHash:hash(bad)}}})(),
}))test('archive binding rejects '+label,()=>a.equal(again(over),null))
