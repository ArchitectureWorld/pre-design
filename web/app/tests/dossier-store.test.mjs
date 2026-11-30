import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createTestDb,createBaseTables} from './support/dossier-db.mjs';
import {createDossierStore,dossierHistory} from '../src/dossier/store.mjs';
import {validateCandidate} from '../src/dossier/contract.mjs';
test('重复的未完成整稿要求不让已归档总档过期，保留不同要求与已归档记录',()=>{
 const payload={deepReport:true,outlineInputHash:'frozen',text:'本轮整稿按同一批原件生成'};
 const old={id:'archive',kind:'workflow',payload,status:'failed',archived:true};
 const same={...old,id:'retry',archived:false,status:'interrupted'};
 const changed={...same,id:'new',payload:{...payload,text:'增加建设范围'}};
 const newMaterials={...same,id:'new-data',payload:{...payload,outlineInputHash:'new'}};
 const completed={...same,id:'complete',status:'completed'};
 assert.deepEqual(dossierHistory([old,same,changed,newMaterials,completed]),[old,changed,newMaterials,completed]);
 assert.deepEqual(dossierHistory([same]),[same]);
});
test('历史DWG和压缩包留在来源清单，默认整理只选可用输入，显式复核原件不会入队',async t=>{
 const f=await fixture(t);
 const ids={};
 for(const [i,name] of ['原图.DWG','资料.RAR','原图.pdf'].entries()){
  const id=randomUUID();ids[name]='material:'+id;
  await f.db.query('INSERT INTO materials(id,project_id,filename,path,sha256,bytes) VALUES($1,$2,$3,$4,$5,$6)',[id,f.p.id,name,f.p.workspace+'/原始资料/'+id+'/'+name,String(i+1).repeat(64),100]);
 }
 await f.store.addInteraction(f.p,{requestId:randomUUID(),intent:'requirement',text:'使用本轮可读资料'},'tester');
 const current=await f.store.current(f.p);
 assert.match(current.inventory.find(s=>s.sourceId===ids['原图.DWG']).preparation?.message??'',/DWG.*PDF/);
 assert.match(current.inventory.find(s=>s.sourceId===ids['资料.RAR']).preparation?.message??'',/解压/);
 const prepared=await f.store.prepare(f.p,{expectedDossierRevision:0});
 assert.deepEqual(prepared.dossierSourceIds,current.pendingSources.map(s=>s.sourceId));
 assert.equal(prepared.dossierSourceIds.length,3);
 assert.ok(prepared.dossierSourceIds.includes(ids['原图.pdf']));
 for(const name of ['原图.DWG','资料.RAR'])await assert.rejects(f.store.prepare(f.p,{expectedDossierRevision:0,sourceIds:[ids[name]]}),e=>e.statusCode===415);
 const original=await f.store.source(f.p,ids['资料.RAR']);assert.equal(original.name,'资料.RAR');
});

test('含受限原件的旧空结果批次把原话列回待复核，一次独立复核后即退出',async t=>{
 const f=await fixture(t),state=await publishUser(f);
 const materialId=randomUUID(),materialSource='material:'+materialId;
 await f.db.query('INSERT INTO materials(id,project_id,filename,path,sha256,bytes) VALUES($1,$2,$3,$4,$5,$6)',[materialId,f.p.id,'测绘.rar',f.p.workspace+'/原始资料/测绘.rar','a'.repeat(64),12]);
 const note=await f.store.addInteraction(f.p,{requestId:randomUUID(),text:'待核对的项目要求',intent:'requirement'},'tester');
 // Reproduce an older version that captured the text but published zero records
 // after a batch containing the now-excluded archive.
 const oldJob={id:randomUUID(),payload:{...(await f.store.prepare(f.p,{expectedDossierRevision:state.snapshot.revision})),dossierSourceIds:[materialSource,note.sourceId]}};
 await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[oldJob.id,f.p.id,'dossier',oldJob.payload,'running']);
 const sourceList=[await f.store.source(f.p,materialSource),await f.store.source(f.p,note.sourceId)];
 const prior=await f.store.publish(f.p,oldJob,{records:[],limitations:['旧批次未处理原话']},sourceList,[]);
 let current=await f.store.current(f.p);
 assert.deepEqual(current.pendingSources.map(s=>s.sourceId),[note.sourceId]);
 assert.equal(current.inventory.find(s=>s.sourceId===note.sourceId).reviewPreviousBatch,true);
 const next={id:randomUUID(),payload:await f.store.prepare(f.p,{expectedDossierRevision:prior.revision})};
 assert.deepEqual(next.payload.dossierSourceIds,[note.sourceId]);
 await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[next.id,f.p.id,'dossier',next.payload,'running']);
 const context=await f.store.inputsForJob(f.p,next);
 // A clean text-only review can legitimately decide there is no new fact.
 const saved=await f.store.publish(f.p,next,{records:[],limitations:[]},context.sources,[]);
 current=await f.store.current(f.p);
 assert.equal(current.pendingSources.length,0);
 assert.deepEqual((await f.store.version(f.p,prior.revision)).snapshotHash,prior.snapshotHash);
 assert.equal(saved.previousHash,prior.snapshotHash);
});
async function fixture(t){const env=await createTestDb();t.after(env.close);await createBaseTables(env.db);const p={id:randomUUID(),name:'隔离总档测试项目',workspace:'/isolated/project'},other={id:randomUUID(),workspace:'/isolated/other'};await env.db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[p.id,p.name,{}]);await env.db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[other.id,'另一个项目',{}]);const store=await createDossierStore(env.db);return {...env,p,other,store};}
async function publishUser(f,text='服务对象为周边居民。',field='audience'){
 await f.store.addInteraction(f.p,{requestId:randomUUID(),text,intent:'requirement'},'tester');const before=await f.store.current(f.p);
 const prepared=await f.store.prepare(f.p,{expectedDossierRevision:before.revision,inputHash:before.inputHash});const job={id:randomUUID(),payload:prepared};
 await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[job.id,f.p.id,'dossier',job.payload,'running']);
 const context=await f.store.inputsForJob(f.p,job),src=context.sources.find(s=>s.text===text);
 const raw={entityKey:'project',entityLabel:'本项目',field,label:field,scope:'project',valueText:text,informationClass:'user_requirement',chapters:['04'],evidence:{sourceId:src.sourceId,quote:text,startLine:1,endLine:1}};
 const candidate=validateCandidate(JSON.stringify({records:[raw]}),{projectId:f.p.id,sources:context.sources,reads:[]});
 return {snapshot:await f.store.publish(f.p,job,candidate,context.sources,[]),job};
}
test('R5真实持久化适配：保存后重新加载同一版本',async t=>{const f=await fixture(t);const {snapshot}=await publishUser(f);if(f.reopen)f.reopen();const reopened=await createDossierStore(f.db),current=await reopened.current(f.p);assert.equal(current.revision,1);assert.equal(current.snapshot.snapshotHash,snapshot.snapshotHash);assert.equal(current.jobs[0].status,'completed');assert.equal(current.hasUnmergedInputs,false);});
test('更正幂等，旧版本可回读且旧任务失效',async t=>{const f=await fixture(t),{snapshot}=await publishUser(f);const task=await f.store.captureTask(f.p,{requestId:randomUUID(),expectedDossierRevision:1,query:{fields:['audience']}});const b={requestId:randomUUID(),expectedDossierRevision:1,recordId:snapshot.records[0].recordId,valueText:'服务对象为老人。',reason:'明确更正'};const a=await f.store.correct(f.p,b,'tester');assert.deepEqual(await f.store.correct(f.p,b,'tester'),a);assert.equal((await f.store.version(f.p,1)).records[0].status,'active');assert.equal((await f.store.current(f.p)).snapshot.records[0].status,'superseded');assert.equal((await f.store.task(f.p,task.taskId)).status,'stale');await assert.rejects(f.store.assertTaskCurrent(f.p,task.taskId),{code:'DOSSIER_TASK_STALE'});});
test('跨项目取版本、任务和来源都被拒绝',async t=>{const f=await fixture(t),{snapshot}=await publishUser(f);const task=await f.store.captureTask(f.p,{requestId:randomUUID(),expectedDossierRevision:1,query:{all:true}});await assert.rejects(f.store.version(f.other,1),{code:'DOSSIER_NOT_FOUND'});await assert.rejects(f.store.task(f.other,task.taskId),{code:'DOSSIER_TASK'});await assert.rejects(f.store.source(f.other,snapshot.records[0].evidence.sourceId),{code:'DOSSIER_SOURCE'});});
test('请求ID重用不同内容拒绝',async t=>{const f=await fixture(t),b={requestId:randomUUID(),text:'原要求',intent:'requirement'};await f.store.addInteraction(f.p,b,'tester');await assert.rejects(f.store.addInteraction(f.p,{...b,text:'不同要求'},'tester'),{code:'DOSSIER_REQUEST_CONFLICT'});});
test('更正期间另有新输入时不得声称全部已归并',async t=>{const f=await fixture(t),{snapshot}=await publishUser(f);await f.store.addInteraction(f.p,{requestId:randomUUID(),text:'还有一条未归并要求',intent:'requirement'},'tester');await f.store.correct(f.p,{requestId:randomUUID(),expectedDossierRevision:1,recordId:snapshot.records[0].recordId,valueText:'修改服务人群',reason:'更正'},'tester');assert.equal((await f.store.current(f.p)).hasUnmergedInputs,true);});
test('过期修订拒绝且不产生新版本',async t=>{const f=await fixture(t),{snapshot}=await publishUser(f);await assert.rejects(f.store.correct(f.p,{requestId:randomUUID(),expectedDossierRevision:0,recordId:snapshot.records[0].recordId,valueText:'changed',reason:'更正'},'tester'),{code:'DOSSIER_STALE'});assert.equal((await f.store.current(f.p)).revision,1);});
test('发布时输入改变，候选不能覆盖',async t=>{const f=await fixture(t);await f.store.addInteraction(f.p,{requestId:randomUUID(),text:'原要求',intent:'requirement'},'tester');const prepared=await f.store.prepare(f.p,{expectedDossierRevision:0});const job={id:randomUUID(),payload:prepared};await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[job.id,f.p.id,'dossier',job.payload,'running']);const context=await f.store.inputsForJob(f.p,job);await f.store.addInteraction(f.p,{requestId:randomUUID(),text:'新增要求',intent:'requirement'},'tester');await assert.rejects(f.store.publish(f.p,job,{records:[],limitations:[]},context.sources,[]),{code:'DOSSIER_STALE'});assert.equal((await f.store.current(f.p)).revision,0);});
test('取消后不能发布或抬高任务为完成',async t=>{const f=await fixture(t),prepared=await f.store.prepare(f.p,{expectedDossierRevision:0}),job={id:randomUUID(),payload:prepared};await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[job.id,f.p.id,'dossier',job.payload,'cancelling']);const context=await f.store.inputsForJob(f.p,job);await assert.rejects(f.store.publish(f.p,job,{records:[],limitations:[]},context.sources,[]),{code:'DOSSIER_CANCELLED'});assert.equal((await f.store.current(f.p)).revision,0);});
test('普通聊天、章节问答、修订要求和批注都进入输入集合',async t=>{const f=await fixture(t);for(const kind of ['chat','outline','workflow'])await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[randomUUID(),f.p.id,kind,{text:kind+'原话'},'completed']);await f.db.query('INSERT INTO annotations(id,project_id,text,anchor,status,reference) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),f.p.id,'批注原话','PS01','pending',{}]);const current=await f.store.current(f.p);assert.equal(current.inventory.filter(s=>s.kind==='conversation').length,3);assert.equal(current.inventory.filter(s=>s.kind==='annotation').length,1);});
test('空查询成员新增后任务失效，无关字段任务保持可复用',async t=>{const f=await fixture(t);await publishUser(f);const empty=await f.store.captureTask(f.p,{requestId:randomUUID(),expectedDossierRevision:1,query:{fields:['public_service']}}),old=await f.store.captureTask(f.p,{requestId:randomUUID(),expectedDossierRevision:1,query:{fields:['audience']}});await publishUser(f,'需要补充养老服务。','public_service');assert.equal((await f.store.task(f.p,empty.taskId)).status,'stale');assert.equal((await f.store.task(f.p,old.taskId)).status,'current');});
test('未知图片不会通过资料归档而变为现场结论',async t=>{const f=await fixture(t);await f.db.query('INSERT INTO materials(id,project_id,filename,path,sha256,bytes) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),f.p.id,'a.png','/isolated/project/原始资料/1/a.png','1'.repeat(64),30]);const current=await f.store.current(f.p);assert.equal(current.inventory.find(s=>s.kind==='material').kind,'material');assert.equal(current.snapshot,null);});
test('没有总档时兼容已有任务；有新输入时正式阶段稿须由协调器阻断',async t=>{const f=await fixture(t);assert.equal(await f.store.freezeForJob(f.p,{id:randomUUID(),kind:'workflow',payload:{}}),null);await publishUser(f);await f.store.addInteraction(f.p,{requestId:randomUUID(),text:'新要求',intent:'requirement'},'tester');const context=await f.store.freezeForJob(f.p,{id:randomUUID(),kind:'workflow',payload:{}});assert.equal(context.available,false);assert.equal(context.state,'pending_inputs');});
test('用户原话改版后仍能按来源哈希回查当时完整原话',async t=>{const f=await fixture(t),{snapshot}=await publishUser(f);const r=snapshot.records[0];await f.db.query('UPDATE pd_dossier_interactions SET text=$1 WHERE project_id=$2',['新原话，仅用于测试历史定位',f.p.id]);const src=await f.store.source(f.p,r.evidence.sourceId,r.evidence.sourceHash);assert.equal(src.text,'服务对象为周边居民。');assert.equal(src.sha256,r.evidence.sourceHash);});

test('续排绑定原写稿时的总档，新总档及待归并决定都应阻止旧稿发布',async t=>{
 const f=await fixture(t),sourceId=randomUUID();
 await f.store.assertLayoutSourceCurrent(f.p,sourceId);
 await publishUser(f);
 await assert.rejects(f.store.assertLayoutSourceCurrent(f.p,sourceId),{code:'DOSSIER_TASK_STALE'});
 await f.db.query('INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[sourceId,f.p.id,'workflow',{},'failed']);
 const frozen=await f.store.freezeForJob(f.p,{id:sourceId,kind:'workflow',payload:{}});
 assert.ok(frozen.taskId);
 await f.store.assertLayoutSourceCurrent(f.p,sourceId);
 await f.store.addInteraction(f.p,{requestId:randomUUID(),text:'改变本轮开放对象。',intent:'requirement'},'tester');
 await assert.rejects(f.store.assertLayoutSourceCurrent(f.p,sourceId),{code:'DOSSIER_TASK_STALE'});
});

async function repairJobPair(f,change={},project=f.p){
 const original={id:randomUUID(),kind:'workflow',payload:{sectionAgents:true,deepReport:true,generatePresentation:true,baseRevision:0,outlineVersion:2,
   sectionContractHash:'1'.repeat(64),inputFingerprint:'2'.repeat(64),outlineInputHash:'3'.repeat(64),text:'按当前原件和已确认目录完成整套图文'}}
 const insert=(p,j,status)=>f.db.query("INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)",[j.id,p.id,j.kind,j.payload,status])
 await insert(f.p,original,'running')
 const frozen=await f.store.freezeForJob(f.p,original)
 await f.db.query("UPDATE jobs SET status='partial' WHERE id=$1",[original.id])
 const recovery={id:randomUUID(),kind:'workflow',payload:{...original.payload,sectionContractHash:'4'.repeat(64),
  sectionRecovery:{jobId:original.id,contractHash:original.payload.sectionContractHash},...change}}
 await insert(project,recovery,'running')
 return {original,recovery,frozen}
}

test('仅具备完整冻结来源和契约的逐节恢复指令可从来源流去重',()=>{
 const payload={sectionAgents:true,deepReport:true,generatePresentation:true,baseRevision:0,outlineVersion:1,outlineInputHash:'3'.repeat(64),
  inputFingerprint:'2'.repeat(64),sectionContractHash:'1'.repeat(64),text:'同一条指令'}
 const old={id:'old',kind:'workflow',payload,status:'partial'},link={id:'new',kind:'workflow',status:'running',
  payload:{...payload,sectionContractHash:'4'.repeat(64),sectionRecovery:{jobId:'old',contractHash:payload.sectionContractHash}}}
 assert.deepEqual(dossierHistory([old,link]),[old])
 for(const invalid of [{...link,payload:{...link.payload,sectionContractHash:null}},{...link,payload:{...link.payload,sectionRecovery:{jobId:'old',contractHash:'not-the-source'}}}]){
  assert.deepEqual(dossierHistory([old,invalid]),[old,invalid])
 }
 assert.deepEqual(dossierHistory([{...old,payload:null},link]).map(j=>j.id),['old','new'])
 assert.deepEqual(dossierHistory([old,{...link,archived:true}]).map(j=>j.id),['old','new'])
})

test('逐节恢复按原资料包关联新作业，指令同文不让自己过期；原任务、资料和评审依据可回查',async t=>{
 const {taskContextText}=await import('../src/dossier/service.mjs')
 const f=await fixture(t);await publishUser(f)
 const {original,recovery,frozen}=await repairJobPair(f)
 const current=await f.store.current(f.p)
 assert.ok(current.inventory.some(s=>s.sourceId==='job:'+original.id))
 assert.ok(!current.inventory.some(s=>s.sourceId==='job:'+recovery.id),'经冻结指纹核准的技术重试不会成为另一条用户输入')
 await f.store.assertLayoutSourceCurrent(f.p,original.id)
 const [a,b]=await Promise.all([f.store.freezeForJob(f.p,recovery),f.store.freezeForJob(f.p,recovery)])
 assert.notEqual(a.taskId,frozen.taskId)
 assert.equal(a.taskId,b.taskId)
 assert.equal(a.sourceTaskId,frozen.taskId);assert.equal(a.sourceJobId,original.id)
 assert.equal(taskContextText(a),taskContextText((await f.store.task(f.p,frozen.taskId)).payload))
 assert.equal(a.taskInstructionSourceId,'job:'+original.id)
 await f.store.assertJobCurrent(f.p,a);await f.store.assertLayoutSourceCurrent(f.p,recovery.id)
 const byJob=(await f.db.query('SELECT id,job_id,payload FROM pd_dossier_tasks WHERE project_id=$1 ORDER BY created_at',[f.p.id])).rows
 assert.equal(byJob.length,2)
 assert.deepEqual(byJob.find(row=>row.job_id===original.id).payload,frozen)
 assert.equal(byJob.find(row=>row.job_id===recovery.id).id,a.taskId)
 // The same words in an independent discussion are a new user input.
 await f.db.query("INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,'chat',$3,'completed')",[randomUUID(),f.p.id,{text:original.payload.text}])
 await assert.rejects(f.store.freezeForJob(f.p,recovery),{code:'DOSSIER_TASK_STALE'})
 await assert.rejects(f.store.assertJobCurrent(f.p,a),{code:'DOSSIER_TASK_STALE'})
 await assert.rejects(f.store.assertLayoutSourceCurrent(f.p,recovery.id),{code:'DOSSIER_TASK_STALE'})
})
test('逐节资料包恢复拒绝不同指纹、不同业务指令、外项目来源、追加的原件及新总档版本',async t=>{
 for(const mutation of ['changedText','changedFingerprint','foreign','material','version']){
  const f=await fixture(t);await publishUser(f)
  const change=mutation==='changedText'?{text:'改为新的任务'}:mutation==='changedFingerprint'?{inputFingerprint:'9'.repeat(64)}:{}
  const target=mutation==='foreign'?f.other:f.p
  const {recovery}=await repairJobPair(f,change,target)
  if(mutation==='material')await f.db.query('INSERT INTO materials(id,project_id,filename,path,sha256,bytes) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),f.p.id,'新增.txt',f.p.workspace+'/原始资料/新增.txt','a'.repeat(64),3])
  if(mutation==='version'){
   const link=await f.store.freezeForJob(f.p,recovery)
   await publishUser(f,'新增的来源陈述','scope.requirement')
   await assert.rejects(f.store.assertJobCurrent(f.p,link),{code:'DOSSIER_TASK_STALE'})
  }
  await assert.rejects(f.store.freezeForJob(target,recovery))
 }
})

test('普通重试只可排除自身冻结指令，同文聊天、批注和新增文件仍需归档；旧档回查须核对真实来源和指令字节',async t=>{
 const f=await fixture(t);await publishUser(f)
 const {original,recovery,frozen}=await repairJobPair(f)
 await f.db.query('DELETE FROM jobs WHERE id=$1',[recovery.id])
 const selected=async()=>original
 await assert.rejects(f.store.assertWorkflowInputsCurrent(f.p,original.payload),{code:'DOSSIER_PENDING_INPUTS'})
 assert.equal((await f.store.assertWorkflowInputsCurrent(f.p,original.payload,f.db,selected)).id,original.id)
 const id=randomUUID(),sourceId='job:'+original.id,pending=frozen.pendingSources.find(s=>s.sourceId===sourceId),bytes={...pending,text:original.payload.text}
 for(const mutation of [
   ['INSERT INTO jobs(id,project_id,kind,payload,status) VALUES($1,$2,$3,$4,$5)',[id,f.p.id,'chat',{text:original.payload.text},'completed']],
   ['INSERT INTO annotations(id,project_id,text,anchor,status) VALUES($1,$2,$3,$4,$5)',[id,f.p.id,original.payload.text,'本项目图像','pending']],
   ['INSERT INTO materials(id,project_id,path,filename,sha256,bytes) VALUES($1,$2,$3,$4,$5,$6)',[id,f.p.id,f.p.workspace+'/原始资料/补件.txt','补件.txt','c'.repeat(64),10]]
 ]){
  const c=await f.db.connect()
  try{await c.query('BEGIN');await c.query(...mutation)
   await assert.rejects(f.store.assertWorkflowInputsCurrent(f.p,original.payload,c,selected),{code:'DOSSIER_PENDING_INPUTS'})
   await c.query('ROLLBACK')
  }finally{c.release()}
 }
 const older=structuredClone(frozen);delete older.pendingSources
 await f.db.query('UPDATE pd_dossier_tasks SET payload=$1 WHERE id=$2',[older,frozen.taskId])
 const check=()=>f.store.assertWorkflowInputsCurrent(f.p,original.payload,f.db,selected)
 await assert.rejects(check(),{code:'DOSSIER_PENDING_INPUTS'})
 await f.db.query('INSERT INTO pd_dossier_sources(project_id,source_id,source_hash,payload) VALUES($1,$2,$3,$4)',[f.p.id,sourceId,bytes.sha256,bytes])
 assert.equal((await check()).id,original.id)
 for(const invalid of [{...bytes,text:bytes.text+'。'},{...bytes,sourceId:'job:'+randomUUID()},{...bytes,jobId:randomUUID()}]){
  await f.db.query('UPDATE pd_dossier_sources SET payload=$1 WHERE project_id=$2 AND source_id=$3',[invalid,f.p.id,sourceId])
  await assert.rejects(check(),{code:'DOSSIER_PENDING_INPUTS'})
 }
 assert.deepEqual((await f.db.query('SELECT payload FROM pd_dossier_tasks WHERE id=$1',[frozen.taskId])).rows[0].payload,older)
})
