import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import vm from 'node:vm'
const text=readFileSync(new URL('./store.after.mjs',import.meta.url),'utf8')
const f=vm.runInNewContext(text.slice(text.indexOf('const sha256='),text.indexOf('export function dossierHistory'))+'\nrepeatsSectionInstruction')
const hash='a'.repeat(64),id='11111111-1111-1111-1111-111111111111'
const pair=()=>{
 const b={sectionAgents:true,sectionContractHash:hash,inputFingerprint:hash,outlineInputHash:hash,outlineVersion:2,baseRevision:0,text:'same',sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false}
 const prior={id:'a',kind:'workflow',status:'cancelled',payload:{...b}}
 const next={id:'b',kind:'workflow',status:'running',payload:{...b,retryAbortedReviewAttempt:id,recoverSectionRunJobId:'a',acknowledgePriorUsageUncertain:true,
 sectionRecovery:{jobId:'a',contractHash:hash,stoppedReview:{attemptId:id,sessionId:'section-review-'+id,outcome:'aborted_without_verdict',accounting:'uncertain',authorization:'none',
 authorizedBy:'admin',reviewCount:2,candidateId:id,candidateHash:hash,archiveHash:hash,promptHash:hash,dispatchCount:2}}}}
 return {next,prior}
}
test('exact authorized final review inherits frozen dossier',()=>{const {next,prior}=pair();assert.equal(f(next,prior),true)})
test('unchanged legacy research cancellation behavior',()=>{const {next,prior}=pair();delete next.payload.sectionRecovery.stoppedReview;next.payload.resumeStoppedAttempt=id;
 next.payload.sectionRecovery.stopped={reason:'aborted',authorizedBy:'admin',attemptId:id,sessionId:'section-research-'+id,transcriptHash:hash}; assert.equal(f(next,prior),true)})
test('strict denial does not introduce hidden replay, evidence changes, or opt-in bypass',()=>{
 for(const change of [(p)=>p.acknowledgePriorUsageUncertain=false,(p)=>p.sectionRecovery.stoppedReview.outcome='completed',
 p=>p.sectionRecovery.stoppedReview.authorizedBy='',p=>p.sectionRecovery.stoppedReview.dispatchCount=4,
 p=>p.sectionRecovery.stoppedReview.reviewCount=1,p=>p.sectionRecovery.stoppedReview.authorization='yes',
 p=>p.sectionRecovery.stoppedReview.sessionId='some-other-session',p=>p.inputFingerprint='b'.repeat(64),
 p=>p.text='changed',p=>p.policyResearch=true,p=>p.generatePresentation=true,p=>p.projectSourceOnly=false]){
  const {next,prior}=pair();change(next.payload);assert.equal(f(next,prior),false)}
})
test('ordinary partial flow unchanged',()=>{const {next,prior}=pair();delete next.payload.sectionRecovery.stoppedReview;prior.status='partial';assert.equal(f(next,prior),true)})
