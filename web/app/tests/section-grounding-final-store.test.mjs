import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {listSectionRecoveryTargets} from '../src/section-research-lineage.mjs'
import {sectionRecoverySource} from '../src/section-recovery-source.mjs'

test('来源重核的原答与已付第二份须在同一冻结链；零调用复核、真正最后一次和预算耗尽分别记账', {skip:!process.env.PRE_DOSSIER_TEST_DATABASE}, async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 const db=env.db;await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 const store=await createSectionAgentStore(db)
 for(const mode of ['paid','free','exhausted','bad-last','local-rejected','auto']){
  const projectId=randomUUID(),task={id:'outline-01-1',chapterId:'01',title:'核对项目委托',depth:'inventory',skillIds:['C01.01'],dependsOn:[]}
  await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[projectId,mode])
  const job=async()=>{const id=randomUUID();await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','running',$3,$4)",[id,projectId,{sectionAgents:true},{revision:3}]);return id}
  const first=await job(),second=await job(),third=await job(),base={projectId,ownerId:'owner',policyRevision:3,outlineVersion:2,inputHash:'a'.repeat(64),tasks:[task]}
  const run=id=>({...base,jobId:id})
  const native=id=>({scope:'section-agent',role:'research',attemptId:id,requestedPolicyRevision:3,sessionId:'section-research-'+id,outcome:'completed',actualRoute:{provider:'p',model:'m'},parent:{requests:[{}]},calls:[{model:'m'}],eventCount:22})
  const proof=(id,key)=>({attemptId:id,sessionId:'section-research-'+id,projectId,role:'research',policyRevision:3,eventCount:22,transcriptHash:key.repeat(64),promptHash:'c'.repeat(64),responseHash:key.repeat(64)})
  const close=async id=>db.query("UPDATE jobs SET status='failed' WHERE id=$1",[id])
  const failure={code:'SECTION_INVALID',message:'原文引用不合规',uncertain:false}
  await store.open(run(first));const origin=await store.claim(first)
  await store.failAttempt(first,origin.attemptId,failure,native(origin.attemptId));await close(first)
  await store.open({...run(second),resumeFromJobId:first,sourceInputHash:base.inputHash});const prior=await store.claim(second)
  const original={sourceJobId:first,sourceAttemptId:origin.attemptId,proof:proof(origin.attemptId,'d')}
  const previousGrounding={sourceJobId:second,sourceAttemptId:prior.attemptId,proof:proof(prior.attemptId,'e')}
  const intermediate={...native(prior.attemptId),formatRetry:{...original,reason:'grounding',originalCount:18,requestHash:previousGrounding.proof.promptHash,responseHash:previousGrounding.proof.responseHash}}
  await store.failAttempt(second,prior.attemptId,failure,intermediate,{canReplayGrounding:mode==='auto'})
  if(mode==='auto'){
   const last=await store.claim(second);assert.equal(last.repairSource.paidReply.attemptId,prior.attemptId);assert.equal(last.lastGroundingSlot,true)
   await store.failAttempt(second,last.attemptId,failure,{...native(last.attemptId),formatRetry:{...original,reason:'grounding_final',previousGrounding,originalCount:18,
    requestHash:'1'.repeat(64),responseHash:'2'.repeat(64),evidenceTableHash:'3'.repeat(64)}},{canReplayGrounding:true})
   await close(second);assert.equal(await store.claim(second),null);assert.equal((await listSectionRecoveryTargets(db,projectId,second))[0].mode,'replay-final-grounding')
   continue
  }
  await close(second)
  const [target]=await listSectionRecoveryTargets(db,projectId,second)
  assert.ok(target,'第二份完成的来源重核会话应作为候选')
  assert.equal(target.mode,'replay-grounding');assert.equal(target.sourceAttemptId,origin.attemptId);assert.equal(target.paidAttemptId,prior.attemptId)
  assert.equal((await sectionRecoverySource(db,projectId,second)).id,second)
  for(const mutate of [
   r=>r.formatRetry.reason='invalid_json',r=>r.formatRetry.sourceJobId=randomUUID(),r=>r.formatRetry.sourceAttemptId=randomUUID(),
   r=>r.formatRetry.proof.responseHash='damaged',r=>r.requestedPolicyRevision=1,r=>r.parent.requests=[],r=>r.outcome='uncertain'
  ]){
   const c=await db.connect();try{await c.query('BEGIN');const changed=structuredClone(intermediate);mutate(changed)
    await c.query('UPDATE pd_section_agent_attempts SET receipt=$2 WHERE id=$1',[prior.attemptId,changed])
    assert.deepEqual(await listSectionRecoveryTargets(c,projectId,second),[]);await c.query('ROLLBACK')
   }finally{c.release()}
  }
  if(mode==='exhausted')await db.query('UPDATE pd_section_agent_tasks SET research_count=3 WHERE job_id=$1',[second])
  await store.open({...run(third),resumeFromJobId:second,sourceInputHash:base.inputHash})
  const claim=await store.claim(third)
  assert.equal(claim.repairSource.attemptId,origin.attemptId);assert.equal(claim.repairSource.paidReply.attemptId,prior.attemptId)
  assert.equal(claim.lastGroundingSlot,mode!=='exhausted')
  const candidate={finding:{taskId:task.id,skillIds:task.skillIds,conclusions:Array.from({length:18},(_,i)=>({text:'原项'+i}))},evidence:[]}
  const free={scope:'section-replay',role:'research',...original,proof:{...original.proof,nativeHistory:{extraAuditing:true}},previousGrounding}
  const paid={...native(claim.attemptId),formatRetry:{...original,reason:'grounding_final',previousGrounding,originalCount:18,
    requestHash:'1'.repeat(64),responseHash:'2'.repeat(64),evidenceTableHash:'3'.repeat(64)}}
  const falsePatch={scope:'section-replay',role:'research',...original,replayedRepair:{...previousGrounding,patch:{taskId:task.id,responseHash:original.proof.responseHash}}}
  await assert.rejects(store.saveResearch(third,claim.attemptId,candidate,falsePatch),{code:'SECTION_RECEIPT_MISMATCH'})
  for(const mutate of [r=>r.previousGrounding.proof.responseHash='4'.repeat(64),r=>r.proof.promptHash='5'.repeat(64),r=>r.previousGrounding.sourceJobId=first,r=>r.previousGrounding.proof.eventCount=1]){
   const changed=structuredClone(free);mutate(changed);await assert.rejects(store.saveResearch(third,claim.attemptId,candidate,changed),{code:'SECTION_RECEIPT_MISMATCH'})
  }
  if(mode==='exhausted')await assert.rejects(store.saveResearch(third,claim.attemptId,candidate,paid),{code:'SECTION_RECEIPT_MISMATCH'})
  if(mode==='bad-last'||mode==='local-rejected'){
   await store.failAttempt(third,claim.attemptId,{...failure,code:'LAYOUT_INVALID'},paid);await close(third)
   assert.equal((await sectionRecoverySource(db,projectId,third))?.id,third)
   assert.equal((await store.status(projectId,third)).sections[0].attempts,3)
   const [three]=await listSectionRecoveryTargets(db,projectId,third)
   assert.deepEqual([three.mode,three.sourceAttemptId,three.paidAttemptId,three.finalAttemptId],['replay-final-grounding',origin.attemptId,prior.attemptId,claim.attemptId])
   for(const alter of [r=>r.formatRetry.previousGrounding.sourceJobId=first,r=>r.formatRetry.evidenceTableHash='bad',r=>r.formatRetry.proof.responseHash='9'.repeat(64),
    r=>r.formatRetry.previousGrounding.proof.responseHash='9'.repeat(64),r=>r.parent.requests=[],r=>r.outcome='uncertain']){
    const c=await db.connect();try{await c.query('BEGIN');const changed=structuredClone(paid);alter(changed);await c.query('UPDATE pd_section_agent_attempts SET receipt=$2 WHERE id=$1',[claim.attemptId,changed])
     assert.deepEqual(await listSectionRecoveryTargets(c,projectId,third),[]);await c.query('ROLLBACK')}finally{c.release()}
   }
   for(const wrong of [{code:'SECTION_EXECUTION_UNCERTAIN',uncertain:true},{code:'MODEL_RATE_LIMIT',uncertain:false}]){
    const c=await db.connect();try{await c.query('BEGIN');await c.query('UPDATE pd_section_agent_attempts SET failure=$2 WHERE id=$1',[claim.attemptId,wrong])
     assert.deepEqual(await listSectionRecoveryTargets(c,projectId,third),[]);await c.query('ROLLBACK')}finally{c.release()}
   }
   const successor=await job();await store.open({...run(successor),resumeFromJobId:third,sourceInputHash:base.inputHash})
   const verify=await store.claim(successor)
   assert.equal(verify.replayOnly,true);assert.equal(verify.repairSource.finalGrounding.attemptId,claim.attemptId)
   assert.equal((await store.status(projectId,successor)).sections[0].attempts,3)
   const finalGrounding={sourceAttemptId:claim.attemptId,sourceJobId:third,proof:{...proof(claim.attemptId,'f'),promptHash:paid.formatRetry.requestHash,responseHash:paid.formatRetry.responseHash}}
   const freeFinal={...free,finalGrounding,evidenceTableHash:paid.formatRetry.evidenceTableHash}
   await assert.rejects(store.saveResearch(successor,verify.attemptId,candidate,native(verify.attemptId)),{code:'SECTION_RECEIPT_MISMATCH'})
   for(const alter of [r=>delete r.finalGrounding,r=>r.evidenceTableHash='2'.repeat(64),r=>r.finalGrounding.proof.responseHash='3'.repeat(64)]){
    const changed=structuredClone(freeFinal);alter(changed);await assert.rejects(store.saveResearch(successor,verify.attemptId,candidate,changed),{code:'SECTION_RECEIPT_MISMATCH'})
   }
   if(mode==='local-rejected'){
    await store.failAttempt(successor,verify.attemptId,{code:'WORKFLOW_RESEARCH_INVALID',message:'原引用核验未通过',uncertain:false})
    await close(successor)
    const state=await store.status(projectId,successor)
    assert.equal(state.sections[0].attempts,3);assert.equal(state.sections[0].blockReason,'grounding_replay_failed')
    assert.equal(await sectionRecoverySource(db,projectId,successor),null);assert.equal(await store.claim(successor),null)
    continue
   }
   await store.saveResearch(successor,verify.attemptId,candidate,freeFinal)
   assert.equal((await store.status(projectId,successor)).sections[0].attempts,3)
   assert.equal((await store.claim(successor)).role,'review')
   continue
  }
  const tooShort={...candidate,finding:{...candidate.finding,conclusions:candidate.finding.conclusions.slice(0,17)}}
  await assert.rejects(store.saveResearch(third,claim.attemptId,tooShort,free),{code:'SECTION_RECEIPT_MISMATCH'})
  if(mode==='paid')await assert.rejects(store.saveResearch(third,claim.attemptId,candidate,{...paid,formatRetry:{...paid.formatRetry,evidenceTableHash:'wrong'}}),{code:'SECTION_RECEIPT_MISMATCH'})
  await store.saveResearch(third,claim.attemptId,candidate,mode==='paid'?paid:free)
  assert.equal((await store.status(projectId,third)).sections[0].attempts,mode==='free'?2:3)
  assert.equal((await store.claim(third)).role,'review')
 }
})
