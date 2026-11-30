import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {sectionRecoverySource} from '../src/section-recovery-source.mjs'

test('原生审核回复恢复与受限二审均须绑定当次任务、原候选和完整收执',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const {db,close}=await createTestDb();t.after(close)
 await createBaseTables(db);await db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb')
 await createSectionAgentStore(db)
 const project=randomUUID(),job=randomUUID(),card=randomUUID(),review=randomUUID(),task='outline-02-1'
 await db.query('INSERT INTO projects(id,name) VALUES($1,$2)',[project,'隔离回归'])
 await db.query("INSERT INTO jobs(id,project_id,kind,status,payload,policy_snapshot) VALUES($1,$2,'workflow','partial',$3,$4)",[job,project,{sectionAgents:true},{revision:2}])
 await db.query('INSERT INTO pd_section_agent_runs(job_id,project_id,owner_id,outline_version,input_hash,policy_revision,plan_hash,status) VALUES($1,$2,$3,1,$4,2,$5,$6)',[job,project,'tester','input','plan','partial'])
 const finding={taskId:task,status:'insufficient',conclusions:[{evidenceIndexes:[0]}],gaps:['尚缺实测记录']}
 const receipt={outcome:'completed',attemptId:review,role:'review'}
 await db.query("INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,result) VALUES($1,$2,$3,'research',0,'saved',$4)",[card,job,task,{finding,candidateHash:'a'.repeat(64)}])
 await db.query("INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,state,receipt,failure) VALUES($1,$2,$3,'review',0,'failed',$4,$5)",[review,job,task,receipt,{code:'SECTION_INVALID',uncertain:false}])
 await db.query("INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,candidate_id,block_reason) VALUES($1,$2,0,$3,'{}','blocked',$4,'review_failed')",[job,task,{depth:'inventory'},card])
 const source=()=>sectionRecoverySource(db,project,job)
 assert.equal(await source(),null,'缺少真实原生请求不能作为审核回放入口')
 await db.query('UPDATE pd_section_agent_attempts SET receipt=$2 WHERE id=$1',[review,{...receipt,scope:'section-agent',sessionId:'section-review-'+review,
  actualRoute:{provider:'test',model:'configured'},parent:{requests:[{model:'configured'}]}}])
 assert.equal((await source()).id,job)
 assert.equal(await sectionRecoverySource(db,randomUUID(),job),null)
 await db.query("UPDATE pd_section_agent_attempts SET failure=$2 WHERE id=$1",[review,{code:'SECTION_INVALID',uncertain:true}])
 assert.equal(await source(),null)
 await db.query("UPDATE pd_section_agent_attempts SET state='saved',failure=NULL,result=$2 WHERE id=$1",[review,{decision:'blocked',issues:['资料未达到任务深度'],modelDecision:'blocked'}])
 await db.query("UPDATE pd_section_agent_tasks SET review_id=$2,block_reason='review' WHERE job_id=$1",[job,review])
 assert.equal(await source(),null)
 await db.query('UPDATE pd_section_agent_attempts SET result=$2 WHERE id=$1',[review,{decision:'blocked',issues:finding.gaps}])
 assert.equal((await source()).id,job)
 await db.query("UPDATE pd_section_agent_tasks SET review_count=3 WHERE job_id=$1",[job])
 assert.equal(await source(),null)
})
