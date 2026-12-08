import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readCoupledScopedSource} from '../src/coupled-source.mjs'
const digest=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex')
const taskId='outline-unit',reviewId='review-unit',policyRevision=4,scope={policyResearch:false,sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,researchContinuationVersion:1}
const finding={taskId,answer:'旧稿保持。加工是当地主要产业。',conclusions:[{kind:'inference',text:'加工主导当地经济',evidenceIndexes:[0],assumptions:['据既有文档']}],gaps:['待补实地核验']}
const evidence=[{kind:'content',quote:'记载有加工点'}],candidate={finding,evidence,candidateHash:digest({finding,evidence})}
const issueDetails=[{target:'finding.answer',original:'加工是当地主要产业',problem:'仅载明存在加工点',evidenceIndexes:[0]}]
const verdict={decision:'revise',modelDecision:'revise',issues:['仅载明存在加工点'],modelIssues:['仅载明存在加工点'],issueDetails}
const receipt={scope:'section-agent',role:'review',attemptId:reviewId,sessionId:'section-review-'+reviewId,requestedPolicyRevision:4,outcome:'completed',turnOutcome:'completed'}
const policy={revision:4},sourceCandidateHash=digest('old')
const grant={mode:'source-only-audited-gap-sync-v1',authorizedBy:'owner',taskId,sourceRevision:3,sourceResearchCount:3,sourceReviewCount:4,
 correctedCandidateHash:candidate.candidateHash,reviewAttemptId:'oldreview',normalizedReviewHash:digest('latest known'),sourceCandidateHash,reviewArchiveHash:digest('prior archive')}
const k={scope:'gap-projection-editorial',role:'research',correctedCandidateHash:candidate.candidateHash,
 reviewAttemptId:grant.reviewAttemptId,sourceCandidateHash,normalizedReviewHash:grant.normalizedReviewHash}
const stamp='input',projectId='project'
const row={taskId,headJobId:'head',payload:scope,reviewPayload:scope,policy,reviewPolicy:policy,policyRevision,reviewPolicyRevision:policyRevision,spec:{id:taskId},
  candidate,verdict,reviewId,reviewReceipt:receipt,dependencies:[],revision:4,reviewCount:5,researchCount:3,inputHash:stamp,candidateReceipt:k,consumedGrant:grant}
const envelope=JSON.stringify({taskId,candidateHash:candidate.candidateHash,decision:'revise',issues:issueDetails})
const prompt='Test only\n任务数据：'+JSON.stringify({task:{id:taskId},candidateHash:candidate.candidateHash,finding,evidence:[{index:0,...evidence[0]}]})
const proof={projectId,role:'review',attemptId:reviewId,sessionId:receipt.sessionId,policyRevision,transcriptHash:digest('transcript'),promptHash:digest(prompt),responseHash:digest(envelope)}
const archive={execution:receipt,proof,prompt,response:envelope,materialReads:[],webReads:[]}
const input={projectId,ownerId:'owner',headJobId:'head',taskId,legacyCandidateHash:candidate.candidateHash,coupled:{inferenceIndex:0,relatedIssueIndexes:[0],
 packet:{edits:[{index:0,text:'文档记载有加工点，经济地位待核'}],inference:'确认文档记载有加工点，经济地位待核验',
   methodAssumption:'拟对访客开展抽样调查；分类尚未验证，不代表实际需求。'}},readNative:async()=>archive,digest,reviewEvidence:()=>evidence,
 sectionInputHash:()=>stamp,normalize:()=>verdict,strictEnvelope:x=>x}
const run=(q=row,o={})=>readCoupledScopedSource({query:async()=>({rows:q?[q]:[]})},{...input,...o})
test('authoritative current task and spent old projection bind one exact verified packet',async()=>{
 const x=await run()
 a.ok(x);a.equal(x.grant.sourceReviewCount,5);a.equal(x.grant.variant,'coupled-review');a.notEqual(x.corrected.candidateHash,candidate.candidateHash)
 a.deepEqual(x.corrected.finding.gaps,finding.gaps)
 a.deepEqual((await run(row,{readNative:undefined,verified:x.grant.verified}))?.grant,x.grant)
})
for(const [name,q,o] of [
 ['no matching lineage',null,{}],['spent grant for other candidate',{...row,consumedGrant:{...grant,correctedCandidateHash:'0'.repeat(64)}},{}],
 ['wrong owner of old grant',{...row,consumedGrant:{...grant,authorizedBy:'other'}},{}],['mismatched policy',{...row,reviewPolicy:{revision:6}},{}],
 ['archived evidence changed',row,{readNative:async()=>({...archive,webReads:[{}]})}],['edited result disguised as verified',row,{readNative:async()=>({...archive,response:envelope+' '})}],
 ['normalized review differs from stored',row,{normalize:()=>({...verdict,modelDecision:'pass'})}]
])test('refuses '+name,async()=>a.equal(await run(q,o),null))
