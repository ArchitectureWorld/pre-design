import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {approveInheritedReviewAnchor} from '../src/inherited-review-frontier-anchor.mjs'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const at='2026-01-01T00:00:00Z', candidate={finding:{taskId:'a'},evidence:[]}, ch=hash(candidate)
function fixture(){
 const binding={taskId:'a',attemptId:'empty',candidateId:'ca',candidateHash:ch,revision:1,reviewCount:2,sourceOnly:true}
 const receipt={scope:'section-agent',role:'review',outcome:'completed',turnOutcome:'completed',attemptId:'rr',sessionId:'section-review-rr',
  requestedPolicyRevision:3,parent:{status:'recorded',requests:[{}]},calls:[{provider:'p',model:'m',sessionId:'section-review-rr'}],actualRoute:{provider:'p',model:'m'}}
 const row={taskId:'a',candidateId:'ca',reviewId:'rr',ownerId:'owner',policy:3,revision:1,state:'approved',researchCount:2,reviewCount:3,
  issuingRun:'issued',candidateJob:'origin',localAttemptIds:['rr'],priorAttemptIds:['empty'],
  candidate:{...candidate,candidateHash:ch},candidateFinished:at,failureFinished:at,reviewStarted:at,
  review:{decision:'pass',modelDecision:'pass',issues:[],modelIssues:[]},receipt,
  grant:{...binding,authorizedBy:'owner',originJobId:'origin',originChild:'later'},
  currentTask:{a:1,b:2},issuedTask:{a:1,b:2}}
 return {row,origin:{id:'origin',binding,policySnapshot:{revision:3}},digest:hash,verifiedLineage:true}
}
test('authentic inherited pass unlocks only the stored exact candidate',()=>a.deepEqual(approveInheritedReviewAnchor(fixture()),{taskId:'a',candidateHash:ch,verifiedIndependentResult:true}))
for(const [name,mut] of Object.entries({
 'different stored task':f=>f.row.issuedTask.a++,
 'not an actual pass':f=>f.row.review.modelDecision='revise',
 'candidate mismatch':f=>f.row.candidate.evidence.push({}),
 'budget drift':f=>f.row.reviewCount++,
 'hidden extra model call':f=>f.row.localAttemptIds.push('extra'),
 'no immutable lineage':f=>f.verifiedLineage=false,
 'receipt belongs to another model':f=>f.row.receipt.actualRoute.model='other',
 'wrong archived technical review':f=>f.origin.binding.attemptId='other'
}))test('reject '+name,()=>{const f=fixture();mut(f);a.equal(approveInheritedReviewAnchor(f),null)})
