import {reviewFeedback} from '../src/section-review-issues.mjs'
import {verifyDirectoryGapFollowup} from '../src/directory-gap-followup-proof.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {gapProjectionMode} from '../src/gap-projection-source.mjs'
import {proveGapReferentRecovery} from '../src/gap-referent-recovery-source.mjs'
import {digest} from '../src/dossier/contract.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')

test('signed directory gap closure admits one new review, rejects drift and never re-runs research',
 {skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:30000},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db, projectId=randomUUID(), source=randomUUID(), next=randomUUID(), head=randomUUID(), closure=randomUUID(), taskId='outline-02-2'
 await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await db.query('CREATE TABLE pd_dossier_tasks(project_id uuid NOT NULL,job_id uuid PRIMARY KEY,payload jsonb NOT NULL)')
 const store=await createSectionAgentStore(db),contract='d'.repeat(64),inputHash='e'.repeat(64),snapshotHash='f'.repeat(64)
 const primary={provider:'fixture',model:'mock'},lanes={primary,fallbacks:[]}
 const policy={revision:2,routes:{text:lanes,vision:lanes}}
 const task={id:taskId,title:'片区历史情况',chapterId:'02',depth:'inventory',skillIds:['C02.01'],dependsOn:[]}
 const dependent={...task,id:'outline-03-1',chapterId:'03',dependsOn:[taskId]}
 const sibling={...task,id:'outline-04-1',chapterId:'04',dependsOn:[]}
 const payload={sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,policyResearch:false,researchContinuationVersion:1,
  outlineInputHash:'a'.repeat(64),inputFingerprint:'b'.repeat(64),sectionContractHash:contract}
 const params={projectId,ownerId:'admin',outlineVersion:2,policyRevision:2,inputHash,tasks:[task,dependent,sibling]}
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'参照物修正试验'])
 async function job(id,body,status){
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow',$3,$4,$5)",[id,projectId,status,body,policy])
  await db.query('INSERT INTO pd_dossier_tasks VALUES($1,$2,$3)',[projectId,id,{snapshotHash}])
 }
 await job(source,payload,'running');await store.open({...params,jobId:source})
 const card={finding:{taskId,status:'supported',skillIds:task.skillIds,answer:'历史资料记载，不能推断当前现状。',
  conclusions:[{kind:'fact',text:'历史名录登记四个对象。',evidenceIndexes:[0],assumptions:[]}],
  gaps:['历史记载的4村名称与村落索引图（物理页19）标注村名的对应关系及行政村名录未核实，影响服务范围判断；待取得行政区划名录或村级确认再复核。']},
  evidence:[{title:'历史名录',kind:'content',quote:'历史名录登记四个对象。',materialId:randomUUID()}]}
 const candidate={...card,candidateHash:digest(card)},issues=['just one']
 const review={decision:'revise',modelDecision:'revise',issues,modelIssues:issues,issueDetails:[{
  target:'finding.gaps[0]',problem:'村落索引图未在本次证据中出现，应删除该未证图件。',
  original:'与村落索引图（物理页19）标注村名的对应关系'}]}
 function trace(id,role){
  const sessionId='section-'+role+'-'+id,route={...primary,sessionId}
  return {scope:'section-agent',role,attemptId:id,sessionId,requestedRole:role==='research'?'text':'vision',requestedRoute:primary,
   requestedPolicyRevision:2,outcome:'completed',turnOutcome:'completed',actualRoute:primary,parent:{status:'recorded',requests:[route]},calls:[route]}
 }
 const archives={}
 const ti=new Date(Date.now()-10_000)
 let a,v
 for(let n=0;n<3;n++)for(const role of ['research','review']){
  const id=randomUUID(),r=trace(id,role)
  const value=role==='research'?candidate:review
  await db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,started_at,finished_at)
  VALUES($1,$2,$3,$4,$5,'saved',$6,$7,$8,$8)`,[id,source,taskId,role,n,value,r,ti])
  if(n===2){
   if(role==='research')a=id
   else v=id
   const args=role==='research'?{task}:{task,finding:card.finding,candidateHash:candidate.candidateHash,evidence:card.evidence,approvedDependencies:[]}
   const prompt='任务\n任务数据：'+JSON.stringify(args),response=JSON.stringify(value)
   archives[id]={prompt,response,webReads:[],proof:{projectId,attemptId:id,role,sessionId:r.sessionId,policyRevision:2,
    promptHash:sha(prompt),responseHash:sha(response),transcriptHash:sha('fixture-'+id),eventCount:7}}
  }
 }
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='retry_limit',research_count=3,review_count=3,revision=2,candidate_id=$3,review_id=$4,feedback=$5 WHERE job_id=$1 AND task_id=$2",[source,taskId,a,v,issues])
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency' WHERE job_id=$1 AND task_id=$2",[source,dependent.id])
 const siblingCard={...card,finding:{...card.finding,taskId:sibling.id}},siblingCandidate={...siblingCard,candidateHash:digest(siblingCard)}
 const sa=randomUUID(),sv=randomUUID()
 for(const [id,role,value] of [[sa,'research',siblingCandidate],[sv,'review',{decision:'pass',issues:[]}]])
  await db.query(`INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result,receipt,started_at,finished_at)
  VALUES($1,$2,$3,$4,0,'saved',$5,$6,$7,$7)`,[id,source,sibling.id,role,value,trace(id,role),ti])
 for(const id of [source])
  await db.query("UPDATE pd_section_agent_tasks SET state='approved',candidate_id=$3,review_id=$4,research_count=1,review_count=1 WHERE job_id=$1 AND task_id=$2",[id,sibling.id,sa,sv])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[source])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[source])
 const proof=await proveGapReferentRecovery({db,workers:{replaySectionAttempt:(_p,o)=>archives[o.attemptId]},project:{id:projectId},
  headId:source,taskId,mode:gapProjectionMode,normalizeReview:JSON.parse})
 assert.ok(proof)
 const grant={...proof.binding,authorizedBy:'admin'}
 await job(next,{...payload,recoverSectionRunJobId:source,authorizeReviewRevision:taskId,repairGapConsistency:true,
  sectionRecovery:{jobId:source,contractHash:contract,authorizedReviewRevision:grant}},'running')
 await store.open({...params,jobId:next,resumeFromJobId:source,sourceInputHash:inputHash,authorizedReviewRevision:grant})
 const fix=await store.claim(next)
 assert.equal(fix.role,'research');assert.equal(fix.taskId,taskId)
 const receipt={scope:'gap-projection-editorial',role:'research',reviewAttemptId:v,sourceCandidateHash:grant.sourceCandidateHash,
  correctedCandidateHash:grant.correctedCandidateHash,normalizedReviewHash:grant.normalizedReviewHash}
 const wrong={...proof.value,finding:{...proof.value.finding,answer:'漂移。'}}
 await assert.rejects(store.saveResearch(next,fix.attemptId,wrong,receipt),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(next,fix.attemptId,proof.value,receipt)
 const audit=await store.claim(next)
 assert.equal(audit.role,'review');assert.equal(audit.candidate.candidateHash,grant.correctedCandidateHash)
 assert.equal(audit.candidate.finding.answer,card.finding.answer)
 const issueDetails=[{
  target:'finding.gaps[0]',original:'实际对应关系及行政村名录未核实',
  problem:'应改为不指定具体图件的表述，如“4村名称与行政村名录的对应关系未取得可核对依据”。'}]
 const feedback=reviewFeedback('revise',issueDetails)
 const revise={decision:'revise',modelDecision:'revise',modelIssues:feedback.issues,...feedback}
 const verdictTrace=trace(audit.attemptId,'review')
 const reviewPrompt='任务\n任务数据：'+JSON.stringify({task,finding:audit.candidate.finding,candidateHash:audit.candidate.candidateHash,evidence:card.evidence,approvedDependencies:[]})
 const verdictRaw=JSON.stringify(revise)
 archives[audit.attemptId]={prompt:reviewPrompt,response:verdictRaw,webReads:[],proof:{projectId,attemptId:audit.attemptId,
  role:'review',sessionId:verdictTrace.sessionId,policyRevision:2,promptHash:sha(reviewPrompt),responseHash:sha(verdictRaw),
  transcriptHash:sha('fixture-'+audit.attemptId),eventCount:7}}
 await store.saveReview(next,audit.attemptId,revise,verdictTrace)
 assert.equal(await store.claim(next),null)
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[next])
 const [prior]=(await db.query("SELECT candidate_id,review_id,feedback,state,block_reason,revision,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 AND task_id=$2",[next,taskId])).rows
 assert.equal(prior.revision,3);assert.equal(prior.review_count,4);assert.equal(prior.block_reason,'retry_limit')
 await job(head,{...payload,sectionRecovery:{jobId:next,contractHash:contract}},'running')
 await store.open({...params,jobId:head})
 await db.query("UPDATE pd_section_agent_runs SET resume_from=$2,status='partial' WHERE job_id=$1",[head,next])
 await db.query('UPDATE pd_section_agent_runs SET continuation_id=$2 WHERE job_id=$1',[next,head])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[head])
 await db.query(`UPDATE pd_section_agent_tasks SET candidate_id=$3,review_id=$4,feedback=$5,state=$6,block_reason=$7,
  revision=$8,research_count=$9,review_count=$10 WHERE job_id=$1 AND task_id=$2`,[head,taskId,
  prior.candidate_id,prior.review_id,prior.feedback,prior.state,prior.block_reason,prior.revision,prior.research_count,prior.review_count])
 await db.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency' WHERE job_id=$1 AND task_id=$2",[head,dependent.id])
 await db.query("UPDATE pd_section_agent_tasks SET state='approved',candidate_id=$3,review_id=$4,research_count=1,review_count=1 WHERE job_id=$1 AND task_id=$2",[head,sibling.id,sa,sv])
 const verify=async (overrides={})=>verifyDirectoryGapFollowup({db,workers:{replaySectionAttempt:(_p,o)=>archives[o.attemptId]},
  project:{id:projectId},headId:head,taskId,normalizeReview:JSON.parse,...overrides})
 const proof2=await verify()
 assert.ok(proof2)
 assert.equal(await verify({headId:next}),null);assert.equal(await verify({taskId:dependent.id}),null)
 assert.equal(proof2.value.finding.gaps[0],'历史记载的4村名称与行政村名录的对应关系未取得可核对依据，影响服务范围判断；待取得行政区划名录或村级确认再复核。')
 assert.deepEqual(proof2.value.finding.conclusions,candidate.finding.conclusions)
 assert.deepEqual(proof2.value.evidence,candidate.evidence)
 const grant2={...proof2.binding,authorizedBy:'admin'}
 await job(closure,{...payload,recoverSectionRunJobId:head,authorizeReviewRevision:taskId,repairGapConsistency:true,
  closeDirectoryGap:true,sectionRecovery:{jobId:head,contractHash:contract,authorizedReviewRevision:grant2}},'running')
 const open={...params,jobId:closure,resumeFromJobId:head,sourceInputHash:inputHash,authorizedReviewRevision:grant2}
 await assert.rejects(store.open({...open,authorizedReviewRevision:{...grant2,proposalHash:'a'.repeat(64)}}),{code:'SECTION_REVIEW_REVISION_SOURCE'})
 await store.open(open)
 const editor=await store.claim(closure)
 assert.equal(editor.role,'research');assert.equal(editor.taskId,taskId);assert.equal(editor.candidate.candidateHash,grant2.sourceCandidateHash)
 const closureReceipt={scope:'gap-projection-editorial',role:'research',reviewAttemptId:grant2.reviewAttemptId,
  sourceCandidateHash:grant2.sourceCandidateHash,correctedCandidateHash:grant2.correctedCandidateHash,normalizedReviewHash:grant2.normalizedReviewHash}
 await assert.rejects(store.saveResearch(closure,editor.attemptId,{...proof2.value,finding:{...proof2.value.finding,answer:'无关文字。'}},closureReceipt),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(closure,editor.attemptId,proof2.value,closureReceipt)
 const independent=await store.claim(closure)
 assert.equal(independent.role,'review');assert.equal(independent.taskId,taskId);assert.equal(independent.candidate.candidateHash,grant2.correctedCandidateHash)
 assert.equal(await store.claim(closure),null)
 await store.saveReview(closure,independent.attemptId,{decision:'pass',issues:[]},trace(independent.attemptId,'review'))
 assert.equal(await store.claim(closure),null)
 const {rows}=await db.query('SELECT task_id,state,research_count,review_count FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[closure])
 assert.deepEqual(rows,[{task_id:taskId,state:'approved',research_count:3,review_count:5},{task_id:dependent.id,state:'blocked',research_count:0,review_count:0},{task_id:sibling.id,state:'approved',research_count:1,review_count:1}])
})
