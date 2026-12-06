import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {zstdCompressSync} from 'node:zlib'
import {ProjectWorkers} from '../../worker/runtime.mjs'
import {digest} from '../src/dossier/contract.mjs'
import {createDossierIntegration,dossierPrompt} from '../src/dossier/service.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {readFile} from 'node:fs/promises'

const skill=await readFile(new URL('../src/dossier/SKILL.md',import.meta.url),'utf8')
function transcript(p,jobId,prompt,response){
 const messages=[
  {type:'turn/start',data:{turn:1}},
  {type:'user/message',data:{role:'user',source:{kind:'user'},content:[{type:'text',text:prompt}]}},
  {type:'request/header',data:{header:{config:{provider:'checked-route',model:'checked-model'}}}},
  {type:'tool/call',data:{turn:1,name:'preplanning_get_context',callId:'ctx'}},
  {type:'tool/result',data:{turn:1,message:{role:'tool',toolCallId:'ctx',isError:false,content:[{type:'text',text:'{}'}]}}},
  {type:'assistant/message',data:{turn:1,message:{role:'assistant',content:[{type:'text',text:response}]}}},
  {type:'turn/end',data:{turn:1,reason:{kind:'completed'}}},
 ]
 return [{type:'session',version:4,id:p.session_id+'-outline-'+jobId,cwd:p.workspace},
  ...messages.map((e,seq)=>({...e,seq,time:Date.now()+seq}))]
}
async function writeTranscript(root,p,jobId,events){
 const dir=join(root,p.id,'dsh','sessions','test-project',p.session_id+'-outline-'+jobId)
 await mkdir(dir,{recursive:true})
 // DSH appends a new zstd frame for subsequent events.
 await writeFile(join(dir,'session.v4.jsonl.zstd'),Buffer.concat(events.map(e=>zstdCompressSync(JSON.stringify(e)+'\n'))))
}
test('完整逐帧只读回放校验作业会话、工作目录、原指令、模型和工具终态',async t=>{
 const root=await mkdtemp(join(tmpdir(),'dossier-replay-frames-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const id=randomUUID(),jobId=randomUUID(),p={id,workspace:root+'/workspace',session_id:'web-'+id},worker=new ProjectWorkers({privateRoot:root})
 const prompt='冻结的项目资料和总档任务',response='{"records":[]}',events=transcript(p,jobId,prompt,response)
 events.at(-2).data.message.source={kind:'model',provider:'checked-route',model:'checked-model'}
 const replay=()=>worker.replayDossier(p,jobId,new AbortController().signal,digest(prompt))
 assert.equal(typeof worker.replayDossier,'function')
 await writeTranscript(root,p,jobId,events)
 const result=await replay()
 assert.equal(result.response,response);assert.equal(result.replayedFromJobId,jobId)
 assert.deepEqual(result.proof.actualRoute,{provider:'checked-route',model:'checked-model'})
 assert.equal(result.proof.requests[0].model,'checked-model');assert.equal(result.proof.eventCount,events.length)
 assert.match(result.proof.transcriptHash,/^[0-9a-f]{64}$/)
 for(const mutate of [
  a=>a[0].id='another',a=>a[0].cwd+='/other',a=>a[2].data.content[0].text+='changed',
  a=>a.at(-1).data.reason.kind='max-tokens',a=>a[4].data.name='preplanning_apply_commands',
  a=>a[5].data.message.toolCallId='unrelated',a=>a.splice(5,1),
  a=>a[0].isSeeded=true,a=>a[0].delegationDepth=1,a=>a.at(-2).data.message.source.model='no-header',
  a=>a[2].data.source.kind='external-message',a=>a[3].type='session/title',a=>a.push({...a.at(-1),seq:100}),a=>a.at(-2).data.message.content=[{type:'tool-call'}],
 ]){
  const modified=structuredClone(events);mutate(modified)
  await writeTranscript(root,p,jobId,modified)
  await assert.rejects(replay(),{code:'DOSSIER_REPLAY_UNAVAILABLE'})
 }
})

test('独立总档作业只采用同一冻结输入的已拒完整回执，原作业、模型及每条证据可追溯',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb();t.after(env.close);await createBaseTables(env.db)
 await env.db.query('ALTER TABLE jobs ADD COLUMN policy_snapshot jsonb, ADD COLUMN owner_id text')
 const root=await mkdtemp(join(tmpdir(),'dossier-replay-job-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const id=randomUUID(),originalId=randomUUID(),p={id,owner_id:'owner',workspace:join(root,'workspace'),session_id:'web-'+id}
 await env.db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[id,'项目正式名称',{regionDetail:''}])
 const workers=new ProjectWorkers({privateRoot:root})
 workers.run=()=>{throw Error('回放作业不应发起模型调用')}
 const integration=await createDossierIntegration({db:env.db,workers,verifyMaterial:()=>{throw Error('这个样本无文件')}})
 const current=await integration.store.current(p)
 const input={requestId:randomUUID(),baseRevision:0,expectedDossierRevision:0,inputHash:current.inputHash}
 const original={...input,...await integration.prepare(p,input)}
 const context=await integration.store.inputsForJob(p,{payload:original})
 const prompt=dossierPrompt(skill,context),source=context.sources[0]
 const field=(key,valueText,quote,line)=>({entityKey:'project',entityLabel:'本项目',field:'task.'+key,label:key,scope:'project',valueText,
  informationClass:'user_statement',chapters:['01'],evidence:{sourceId:source.sourceId,quote,startLine:line,endLine:line}})
 const response=JSON.stringify({records:[field('name','项目正式名称','项目正式名称',2),field('regionDetail','','"regionDetail": ""',3)]})
 const history=transcript(p,originalId,prompt,response)
 await writeTranscript(root,p,originalId,history)
 const policy={revision:154,models:[]}
 await env.db.query("INSERT INTO jobs(id,project_id,kind,payload,policy_snapshot,status) VALUES($1,$2,'dossier',$3,$4,'failed')",[originalId,id,original,policy])
 await env.db.query("INSERT INTO pd_dossier_audits(id,project_id,job_id,kind,payload) VALUES($1,$2,$3,'candidate_rejected',$4)",[randomUUID(),id,originalId,{code:'DOSSIER_TEXT',currentUnchanged:true}])
 const body={...input,requestId:randomUUID(),resumeDossierJobId:originalId}
 assert.equal(typeof integration.prepareReplay,'function')
 const prepare=()=>integration.prepareReplay(p,body)
 const prepared=await prepare()
 assert.deepEqual(prepared.sourcePolicy,policy)
 assert.equal(prepared.payload.dossierReplay.sourceJobId,originalId)
 assert.equal((await integration.store.current(p)).revision,0)
 await assert.rejects(integration.prepareReplay({...p,id:randomUUID()},body))
 for(const changed of [{baseRevision:1},{expectedDossierRevision:1},{inputHash:'0'.repeat(64)},{sourceIds:['metadata:other']}]){
  await assert.rejects(integration.prepareReplay(p,{...body,...changed}))
 }
 await env.db.query("UPDATE jobs SET status='interrupted' WHERE id=$1",[originalId]);await assert.rejects(prepare())
 await env.db.query("UPDATE jobs SET status='failed',result=$2 WHERE id=$1",[originalId,{snapshotHash:'already-saved'}]);await assert.rejects(prepare())
 await env.db.query("UPDATE jobs SET result=NULL WHERE id=$1",[originalId])
 const next={id:randomUUID(),kind:'dossier',payload:{...body,...prepared.payload},policy_snapshot:prepared.sourcePolicy}
 await env.db.query("INSERT INTO jobs(id,project_id,kind,payload,policy_snapshot,status) VALUES($1,$2,'dossier',$3,$4,'running')",[next.id,id,next.payload,next.policy_snapshot])
 const args={signal:new AbortController().signal,report:()=>{},finalize:fn=>fn(),recordExecution:()=>{throw Error('不应记录新的模型执行')}}
 const altered=structuredClone(history);altered[3].data.header.config.model='changed-route'
 await writeTranscript(root,p,originalId,altered)
 await assert.rejects(integration.execute(p,next,args))
 assert.equal((await integration.store.current(p)).revision,0)
 await writeTranscript(root,p,originalId,history)
 await integration.execute(p,next,args)
 const after=await integration.store.current(p),result=after.jobs.find(j=>j.id===next.id).result
 assert.equal(after.revision,1);assert.equal(after.snapshot.jobId,next.id)
 assert.equal(after.snapshot.records.length,1)
 assert.equal(result.dossierReplay.sourceJobId,originalId)
 assert.equal(result.dossierReplay.sourcePolicyRevision,154)
 assert.equal(result.dossierReplay.requests[0].model,'checked-model')
 assert.equal(result.dossierReplay.transcriptHash,prepared.payload.dossierReplay.transcriptHash)
 assert.deepEqual(after.jobs.find(j=>j.id===originalId).result,null)
 const [published]=(await env.db.query("SELECT payload FROM pd_dossier_audits WHERE job_id=$1 AND kind='candidate_published'",[next.id])).rows
 assert.deepEqual(published.payload.dossierReplay,result.dossierReplay)
 await assert.rejects(prepare())
})

test('原总档入口只允许按真实作业编号续用，不接收客户端提供的回复或回执',async t=>{
 const {default:Fastify}=await import('fastify'),{registerDossierRoutes}=await import('../src/dossier/routes.mjs')
 const app=Fastify();t.after(()=>app.close())
 registerDossierRoutes({app,integration:{store:{}},enqueue:(_req,kind,body)=>({kind,body})})
 const jobId=randomUUID(),body={requestId:randomUUID(),baseRevision:0,expectedDossierRevision:0,resumeDossierJobId:jobId}
 const post=payload=>app.inject({method:'POST',url:'/api/projects/'+randomUUID()+'/dossier/sync',payload})
 const good=await post(body)
 assert.equal(good.statusCode,200,good.body)
 assert.equal(good.json().body.resumeDossierJobId,jobId)
 assert.equal((await post({...body,resumeDossierJobId:'bad'})).statusCode,400)
 assert.equal((await post({...body,dossierReplay:{sourceJobId:jobId}})).statusCode,400)
 assert.equal((await post({...body,response:'{"records":[]}'})).statusCode,400)
})

test('真实队列按原模型策略发布已复核回复，登录者隔离、原任务保持失败且没有新增模型额度',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:30000},async t=>{
 const {createApp}=await import('../src/server.mjs')
 const env=await createTestDb(),root=await mkdtemp(join(tmpdir(),'dossier-replay-api-')),privateRoot=join(root,'workers')
 const users=[{id:'owner',role:'admin',token:randomUUID()+randomUUID()},{id:'other',token:randomUUID()+randomUUID()}]
 const workers=new ProjectWorkers({privateRoot});let calls=0
 workers.call=async p=>({project:{projectId:p.id,currentRevision:0},proposals:[],stateObjects:[]})
 workers.run=async()=>{calls++;throw Error('回放不可重新派发模型')}
 const app=await createApp({db:env.db,workers,projectsRoot:join(root,'projects'),users})
 t.after(async()=>{await app.close();await env.close();await rm(root,{recursive:true,force:true})})
 const request=(method,url,payload,user=users[0])=>app.inject({method,url,payload,headers:{authorization:'Bearer '+user.token}})
 const created=await request('POST','/api/projects',{requestId:randomUUID(),name:'待回放的真实测试项目',metadata:{type:'测试',location:'当前区',regionDetail:'',brief:'整理委托'}})
 assert.equal(created.statusCode,200,created.body)
 const id=created.json().id,sourceId=randomUUID(),base='/api/projects/'+id
 const p=(await env.db.query('SELECT * FROM projects WHERE id=$1',[id])).rows[0]
 const integration=await createDossierIntegration({db:env.db,workers})
 const sourceBody={requestId:randomUUID(),baseRevision:0,expectedDossierRevision:0}
 const payload={...sourceBody,...await integration.prepare(p,sourceBody)},context=await integration.store.inputsForJob(p,{payload})
 const policy=(await request('GET','/api/admin/models')).json(),source=context.sources[0]
 const doc={records:[{entityKey:'project',entityLabel:'本项目',field:'task.name',label:'项目名',scope:'project',valueText:p.name,
  informationClass:'user_statement',chapters:['01'],evidence:{sourceId:source.sourceId,quote:p.name,startLine:2,endLine:2}}]}
 const history=transcript(p,sourceId,dossierPrompt(skill,context),JSON.stringify(doc))
 history.find(e=>e.type==='request/header').data.header.config=policy.routes.parent.primary
 await writeTranscript(privateRoot,p,sourceId,history)
 await env.db.query("INSERT INTO jobs(id,project_id,request_id,fingerprint,kind,payload,policy_snapshot,status) VALUES($1,$2,$3,$4,'dossier',$5,$6,'failed')",
   [sourceId,id,payload.requestId,digest(payload),payload,policy])
 await env.db.query("INSERT INTO pd_dossier_audits(id,project_id,job_id,kind,payload) VALUES($1,$2,$3,'candidate_rejected',$4)",[randomUUID(),id,sourceId,{code:'DOSSIER_TEXT',currentUnchanged:true}])
 const body={...sourceBody,requestId:randomUUID(),resumeDossierJobId:sourceId}
 assert.equal((await request('POST',base+'/dossier/sync',body,users[1])).statusCode,404)
 const started=await request('POST',base+'/dossier/sync',body)
 assert.equal(started.statusCode,200,started.body)
 await app.waitForJobs()
 const newId=started.json().id
 assert.notEqual(newId,sourceId)
 const row=(await env.db.query('SELECT status,result,execution_metadata,policy_snapshot FROM jobs WHERE id=$1',[newId])).rows[0]
 assert.equal(row.status,'completed',JSON.stringify(row.result))
 assert.equal(row.result.dossierReplay.sourceJobId,sourceId)
 assert.equal(row.result.dossierReplay.requests[0].provider,policy.routes.parent.primary.provider)
 assert.deepEqual(row.policy_snapshot,policy)
 assert.ok(!row.execution_metadata?.parent?.requests?.length)
 assert.equal((await env.db.query('SELECT 1 FROM job_reservations WHERE job_id=$1',[newId])).rowCount,0)
 const current=(await request('GET',base+'/dossier')).json()
 assert.equal(current.snapshot.records[0].valueText,p.name)
 assert.equal(current.jobs.find(job=>job.id===sourceId).status,'failed')
 assert.equal((await request('POST',base+'/dossier/sync',body)).json().id,newId)
 assert.equal(calls,0)
})
