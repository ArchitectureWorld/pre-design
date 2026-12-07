import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTestDb,createBaseTables} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {authorizedSectionReviewRevisionSource} from '../src/section-recovery-source.mjs'
import {allowsFrozenSourceAnswerAmendment} from '../src/section-source-amendment.mjs'
import {frozenGapProjection,gapProjectionMode} from '../src/gap-projection-source.mjs'
import {digest} from '../src/dossier/contract.mjs'

test('a fully bound deferred-aside closure spends no research and cannot authorize a third continuation', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db;await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 const projectId=randomUUID(),source=randomUUID(),job=randomUUID(),syncJob=randomUUID(),closureJob=randomUUID(),ownerId='admin',policyRevision=2
 const task={id:'outline-01-1',title:'核对历史记载',chapterId:'01',depth:'inventory',skillIds:['C01.01'],dependsOn:[],scope:{canDo:['核对历史资料'],cannotDo:['确认任何现状设施或审批状态'],knownGaps:[]}}
 const other={...task,id:'outline-03-1',chapterId:'03',title:'下一阶段',dependsOn:[task.id]}
 const hash='c'.repeat(64),params={projectId,ownerId,outlineVersion:7,policyRevision,inputHash:'a'.repeat(64),tasks:[task,other]}
 const sourceBody={sectionAgents:true,projectSourceOnly:true,sectionResearchOnly:true,policyResearch:false,baseRevision:0,sectionContractHash:hash}
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,'限定答句回归'])
 const addJob=(id,payload)=>db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,payload,{revision:2}])
 await addJob(source,sourceBody)
 const store=await createSectionAgentStore(db);await store.open({...params,jobId:source})
 const orig=await store.claim(source),execution=(id,role)=>({scope:'section-agent',attemptId:id,sessionId:'section-'+role+'-'+id,requestedPolicyRevision:2,role,
  outcome:'completed',turnOutcome:'completed',actualRoute:{provider:'test',model:'m'},parent:{status:'recorded',requests:[{}]},calls:[{model:'m',provider:'test',sessionId:'section-'+role+'-'+id}]})
 const original='需要补充历史观察的时间口径。保留已经引用的处置状态。确认现状设施与审批状态（含排放口位置、现状审批时间表），本轮按任务范围暂缓。暂缓边界以及管理目标适用口径。本节待核问题为：边界、范围，见 gaps。'
 const materialId=randomUUID()
 const raw={finding:{taskId:task.id,status:'supported',answer:original,skillIds:task.skillIds,gaps:['边界待查'],
  conclusions:[{kind:'fact',text:'原有事实判断',evidenceIndexes:[0],assumptions:[]}]},evidence:[{kind:'content',quote:'2020年监测结果记载为Ⅲ类',materialId}]}
 const candidate={...raw,candidateHash:digest(raw)}
 await store.saveResearch(source,orig.attemptId,candidate,execution(orig.attemptId,'research'))
 await db.query('UPDATE pd_section_agent_tasks SET research_count=3,review_count=2 WHERE job_id=$1 AND task_id=$2',[source,task.id])
 const review=await store.claim(source),issues=['补写历史记录和时间','将目标列为待核']
 const decision={decision:'revise',issues,modelDecision:'revise',modelIssues:issues,issueDetails:[
  {target:'finding.answer',problem:issues[0],original:'需要补充历史观察的时间口径。',evidenceIndexes:[0]},
  {target:'finding.answer',problem:issues[1],original:'管理目标适用口径'}]}
 await store.saveReview(source,review.attemptId,{decision:'revise',issues},execution(review.attemptId,'review'))
 await db.query('UPDATE pd_section_agent_attempts SET result=$2 WHERE id=$1',[review.attemptId,decision])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[source])
 const bound=await authorizedSectionReviewRevisionSource(db,projectId,source,task.id,true)
 assert.equal(allowsFrozenSourceAnswerAmendment(bound.payload,bound.authorizedReviewRevision,hash),true)
 const grant={...bound.authorizedReviewRevision,authorizedBy:ownerId}
 await addJob(job,{...sourceBody,recoverSectionRunJobId:source,authorizeReviewRevision:task.id,consistencyRevision:true,
  sectionRecovery:{jobId:source,contractHash:hash,authorizedReviewRevision:grant}})
 await store.open({...params,jobId:job,resumeFromJobId:source,sourceInputHash:params.inputHash,authorizedReviewRevision:grant})
 const claim=await store.claim(job);assert.equal(claim.taskId,task.id);assert.equal(claim.role,'research')
 const answerPatch={taskId:task.id,candidateHash:candidate.candidateHash,edits:[
  {index:0,text:'2020年监测记录为Ⅲ类'},{index:1,text:'本次不核定边界；水质管理目标适用口径不属于现状设施确认，仍保留为待核问题'}]}
 const receipt={...execution(claim.attemptId,'research'),authorizedReviewRevision:{reviewAttemptId:review.attemptId,
  sourceCandidateHash:candidate.candidateHash,targets:[],allowAnswer:true,sourceMaterialIds:[materialId],consistency:true,requiredTargets:[],
  promptHash:'b'.repeat(64),responseHash:'d'.repeat(64),answerPatch}}
 const answer='2020年监测记录为Ⅲ类。保留已经引用的处置状态。确认现状设施与审批状态（含排放口位置、现状审批时间表），本轮按任务范围暂缓。本次不核定边界；水质管理目标适用口径不属于现状设施确认，仍保留为待核问题。本节待核问题为：边界、范围，见 gaps。'
 for(const changes of [{answer:answer+'另行改写。'},{answer,gaps:[]},{answer,conclusions:[]}]) {
  const forged={...raw,finding:{...raw.finding,...changes}}
  await assert.rejects(store.saveResearch(job,claim.attemptId,{...forged,candidateHash:digest(forged)},receipt),{code:'SECTION_RECEIPT_MISMATCH'})
 }
 const next={...raw,finding:{...raw.finding,answer}}
 await store.saveResearch(job,claim.attemptId,{...next,candidateHash:digest(next)},receipt)
 const recheck=await store.claim(job);assert.equal(recheck.taskId,task.id);assert.equal(recheck.role,'review')
 assert.notEqual(recheck.attemptId,review.attemptId);assert.equal(recheck.candidate.finding.answer,answer)
 const issue='适用口径应同时进入待核清单'
 const msg={decision:'revise',issues:[issue],modelDecision:'revise',modelIssues:[issue],issueDetails:[{
    target:'finding.answer',original:'水质管理目标适用口径不属于现状设施确认，仍保留为待核问题。',evidenceIndexes:[0],
    problem:'水质管理目标适用口径在待核清单缺失；请在 gaps 增列该待核项（缺少适用区划的确认依据 → 影响目标口径的采用 → 取得主管部门书面口径后可核）。'}]}
 const booked=execution(recheck.attemptId,'review')
 booked.calls.unshift({model:'first',provider:'first',sessionId:booked.sessionId})
 booked.parent.requests.unshift({})
 await store.saveReview(job,recheck.attemptId,{decision:'revise',issues:[issue]},booked)
 await db.query('UPDATE pd_section_agent_attempts SET result=$2 WHERE id=$1',[recheck.attemptId,msg])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[job])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[job])
 const sync=await frozenGapProjection(db,projectId,job,task.id)
 assert.equal(sync.binding.mode,gapProjectionMode)
 assert.equal(await frozenGapProjection(db,randomUUID(),job,task.id),null)
 assert.equal(await frozenGapProjection(db,projectId,job,other.id),null)
 const binding={...sync.binding,authorizedBy:ownerId}
 await addJob(syncJob,{...sourceBody,recoverSectionRunJobId:job,authorizeReviewRevision:task.id,repairGapConsistency:true,
   sectionRecovery:{jobId:job,contractHash:hash,authorizedReviewRevision:binding}})
 await store.open({...params,jobId:syncJob,resumeFromJobId:job,sourceInputHash:params.inputHash,authorizedReviewRevision:binding})
 assert.equal(await frozenGapProjection(db,projectId,job,task.id),null)
 const fix=await store.claim(syncJob)
 assert.equal(fix.taskId,task.id);assert.equal(fix.role,'research')
 const editorial={scope:'gap-projection-editorial',role:'research',reviewAttemptId:binding.reviewAttemptId,
  sourceCandidateHash:binding.sourceCandidateHash,correctedCandidateHash:binding.correctedCandidateHash,normalizedReviewHash:binding.normalizedReviewHash}
 await assert.rejects(store.saveResearch(syncJob,fix.attemptId,sync.value,{...editorial,calls:[{}]}),{code:'SECTION_RECEIPT_MISMATCH'})
 const drift={...sync.value,finding:{...sync.value.finding,answer:sync.value.finding.answer+'越界'}};
 await assert.rejects(store.saveResearch(syncJob,fix.attemptId,drift,editorial),{code:'SECTION_RECEIPT_MISMATCH'})
 await store.saveResearch(syncJob,fix.attemptId,sync.value,editorial)
 const newReview=await store.claim(syncJob)
 assert.equal(newReview.role,'review');assert.equal(newReview.taskId,task.id);assert.notEqual(newReview.attemptId,recheck.attemptId)
 assert.equal(newReview.candidate.finding.gaps.length,2)
 const aside='（含排放口位置、现状审批时间表）'
 const laterIssue='未经直接依据举例'
 const asideReview={decision:'revise',issues:[laterIssue],modelDecision:'revise',modelIssues:[laterIssue],issueDetails:[
  {target:'finding.answer',original:aside,problem:'该举例缺少直接依据。删除该括注，不改变任务范围暂缓结论。'}]}
 await store.saveReview(syncJob,newReview.attemptId,{decision:'revise',issues:[laterIssue]},execution(newReview.attemptId,'review'))
 await db.query('UPDATE pd_section_agent_attempts SET result=$2 WHERE id=$1',[newReview.attemptId,asideReview])
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[syncJob])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[syncJob])
 const projected=await frozenGapProjection(db,projectId,syncJob,task.id)
 assert.equal(projected.binding.projectionKind,'deferred-aside')
 assert.equal(projected.binding.sourceReviewCount,5)
 assert.equal(projected.value.finding.answer,newReview.candidate.finding.answer.replace(aside,''))
 assert.deepEqual(projected.value.finding.gaps,newReview.candidate.finding.gaps)
 assert.deepEqual(projected.value.finding.conclusions,newReview.candidate.finding.conclusions)
 const g={...projected.binding,authorizedBy:ownerId}
 await addJob(closureJob,{...sourceBody,recoverSectionRunJobId:syncJob,authorizeReviewRevision:task.id,repairGapConsistency:true,
   sectionRecovery:{jobId:syncJob,contractHash:hash,authorizedReviewRevision:g}})
 await store.open({...params,jobId:closureJob,resumeFromJobId:syncJob,sourceInputHash:params.inputHash,authorizedReviewRevision:g})
 const projection=await store.claim(closureJob);assert.equal(projection.role,'research');assert.equal(projection.taskId,task.id)
 const cert={scope:'gap-projection-editorial',role:'research',reviewAttemptId:g.reviewAttemptId,
   sourceCandidateHash:g.sourceCandidateHash,correctedCandidateHash:g.correctedCandidateHash,normalizedReviewHash:g.normalizedReviewHash}
 await store.saveResearch(closureJob,projection.attemptId,projected.value,cert)
 const final=await store.claim(closureJob);assert.equal(final.role,'review');assert.equal(final.taskId,task.id)
 assert.deepEqual(final.candidate,projected.value)
 await store.saveReview(closureJob,final.attemptId,{decision:'revise',issues:['实测缺失仍需处理']},execution(final.attemptId,'review'))
 await db.query("UPDATE jobs SET status='partial' WHERE id=$1",[closureJob])
 await db.query("UPDATE pd_section_agent_runs SET status='partial' WHERE job_id=$1",[closureJob])
 assert.equal(await frozenGapProjection(db,projectId,closureJob,task.id),null)
 const {rows}=await db.query("SELECT task_id,research_count,review_count,state FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position",[closureJob])
 assert.deepEqual(rows,[{task_id:task.id,research_count:4,review_count:6,state:'blocked'},
  {task_id:other.id,research_count:0,review_count:0,state:'blocked'}])
})
