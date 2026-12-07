import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {verifyGapReferentArchive} from '../src/gap-referent-archive.mjs'
const sha=x=>createHash('sha256').update(x).digest('hex')
const digest=x=>sha(JSON.stringify(x))
function fixture(){
 const task={id:'one'},projectId='p',policyRevision=162,lineage={taskId:'one',candidateId:'a',reviewId:'v'}
 const q='与村落索引图（物理页19）标注村名的对应关系'
 const card={finding:{taskId:'one',answer:'历史记录不可推为现状。',gaps:['监测名册记载的分区名称'+q+'未核实，不能划段。'],conclusions:[]},evidence:[{title:'历史名册'}]}
 const candidate={...card,candidateHash:digest(card)}
 const feedback=['original']
 const review={issues:feedback,modelIssues:feedback,decision:'revise',modelDecision:'revise',issueDetails:[{target:'finding.gaps[0]',original:q,problem:'村落索引图未在本次证据中出现，应删除该未证图件。'}]}
 const build=(role,id,payload)=>{
  const sessionId='section-'+role+'-'+id
  const prompt='原有任务\n任务数据：'+JSON.stringify(payload),response=JSON.stringify(role==='review'?review:card)
  const proof={role,projectId,attemptId:id,sessionId,policyRevision,promptHash:sha(prompt),responseHash:sha(response),transcriptHash:sha('same'),eventCount:7}
  const route={sessionId,provider:'local',model:'configured'}
  const receipt={requestedRole:role==='research'?'text':'vision',requestedRoute:route,scope:'section-agent',role,attemptId:id,sessionId,requestedPolicyRevision:policyRevision,outcome:'completed',turnOutcome:'completed',
   parent:{status:'recorded',requests:[route,route]},actualRoute:route,calls:[route,route]}
  return [{proof,prompt,response,webReads:[]},receipt]
 }
 const [researchArchive,researchReceipt]=build('research','a',{task}),[reviewArchive,reviewReceipt]=build('review','v',{task,candidateHash:candidate.candidateHash,finding:candidate.finding,evidence:card.evidence,approvedDependencies:[]})
 const primary={provider:'local',model:'configured'},fallback={provider:'local-second',model:'configured2'}
 const policy={revision:policyRevision,routes:{text:{primary,fallbacks:[]},vision:{primary,fallbacks:[fallback]}}}
 return {lineage,projectId,policyRevision,policy,candidate,review,task,feedback,researchArchive,reviewArchive,researchReceipt,reviewReceipt,digest,normalizeReview:raw=>JSON.parse(raw)}
}
test('independent archived review revalidates exact candidate and changes only the specified gap',()=>{
 const a=fixture(),v=verifyGapReferentArchive(a);assert.ok(v)
 assert.equal(v.value.finding.answer,a.candidate.finding.answer); assert.notEqual(v.value.candidateHash,a.candidate.candidateHash)
})
test('modified transcript, disputed decision, reopened evidence and another policy cannot bind',()=>{
 for(const change of [a=>{a.reviewArchive.response+=' '},a=>{a.review.modelDecision='pass'},a=>{a.researchArchive.webReads.push({})},
  a=>{a.reviewReceipt.calls.push({})},a=>{a.reviewArchive.proof.policyRevision++},a=>{a.candidate.evidence[0].title='other'}]){
  const a=fixture();change(a);assert.equal(verifyGapReferentArchive(a),null)
 }
})
test('one native research request may stream twice on the same verified route, but never cross routes',()=>{
 const a=fixture();a.researchReceipt.parent.requests=a.researchReceipt.parent.requests.slice(0,1)
 assert.ok(verifyGapReferentArchive(a))
 a.researchReceipt.calls[0]={...a.researchReceipt.calls[0],model:'other'}
 assert.equal(verifyGapReferentArchive(a),null)
})

test('review may use an ordered fallback frozen in the exact model policy',()=>{
 const a=fixture(),r=a.reviewReceipt
 const next={...a.policy.routes.vision.fallbacks[0],sessionId:r.sessionId}
 r.parent.requests[1]=next;r.calls[1]=next;r.actualRoute=next
 assert.ok(verifyGapReferentArchive(a))
 a.policy.routes.vision.fallbacks=[];assert.equal(verifyGapReferentArchive(a),null)
})
