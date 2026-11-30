import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {zstdCompressSync} from 'node:zlib'
import {ProjectWorkers} from '../../worker/runtime.mjs'
const project={id:randomUUID(),session_id:'web-'+randomUUID(),workspace:'/verified/test-owner/project'}
const job={id:randomUUID(),kind:'dossier',status:'interrupted',payload:{}}
const sessionId=project.session_id+'-outline-'+job.id
const events=reason=>[{type:'session',id:sessionId,cwd:project.workspace},{type:'turn/start',data:{turn:1}},
 {type:'request/header',data:{turn:1}}, {type:'turn/end',data:{reason}}]
test('从原始DSH日志核对一次明确的上游限流，只认可该项目的独立只读尝试',async t=>{
 const base=await mkdtemp(join(tmpdir(),'rate-receipt-'));t.after(()=>rm(base,{recursive:true,force:true}))
 const folder=join(base,project.id,'dsh','sessions','test',sessionId);await mkdir(folder,{recursive:true})
 const file=join(folder,'session.v4.jsonl.zstd'),workers=new ProjectWorkers({privateRoot:base})
 async function save(es){await writeFile(file,zstdCompressSync(Buffer.from(es.map(e=>JSON.stringify(e)).join('\n')+'\n')))}
 const limited=events({kind:'error',error:{code:'RATE_LIMIT',message:'429 rpm exhausted'}})
 await save(limited)
 assert.deepEqual(await workers.readOnlyRetryEvidence(project,job),{projectId:project.id,jobId:job.id,retryable:true,code:'MODEL_RATE_LIMIT',evidence:'dsh-turn-end'})
 for(const changed of [events({kind:'completed'}),limited.slice(0,-1),[...limited,...limited.slice(1)], [{...limited[0],id:'other'},...limited.slice(1)],events({kind:'error',error:{code:'PROVIDER_ERROR',message:'unknown'}})]){
  await save(changed);assert.equal((await workers.readOnlyRetryEvidence(project,job)).retryable,false)
 }
 await save(events({kind:'max-tokens'}));assert.equal((await workers.readOnlyRetryEvidence(project,job)).code,'MODEL_OUTPUT_LIMIT')
 await save(limited)
 assert.equal((await workers.readOnlyRetryEvidence(project,{...job,status:'running'})).retryable,false)
 assert.equal((await workers.readOnlyRetryEvidence({...project,workspace:'/different'},job)).retryable,false)
 assert.equal((await workers.readOnlyRetryEvidence(project,{...job,kind:'chat'})).retryable,false)
})


test('总档和目录的备用请求沿用主模型的本轮输出预算，整套长稿保留其各自的能力配置',async()=>{
 const {defaultPolicy}=await import('../src/model-policy.mjs')
 const policy=defaultPolicy(),primary=policy.models.find(x=>x.model==='yaoguang02-gpt-6-astra'),fallback=policy.models.find(x=>x.provider==='SenseNova'&&x.model==='glm-5.3')
 const last=policy.models.find(x=>x.model==='sensenova-6.8-flash-lite');last.maxOutputTokens=65536
 for(const row of [primary,fallback,last]){row.status='verified';row.capabilities.tools=true}
 primary.maxOutputTokens=8192;fallback.maxOutputTokens=131072
 const ref=x=>({provider:x.provider,model:x.model})
 policy.routes.parent={primary:ref(primary),fallbacks:[ref(fallback),ref(last)]}
 const workers=new ProjectWorkers({}),observed=[]
 workers.withTask=async(_p,snapshot)=>{observed.push(snapshot);return {}}
 await workers.run({...project,read_only:true,outline_task_session:true},'合成目录校核',()=>{},policy,undefined,{structuredWorkflow:true})
 await workers.run({...project,read_only:true,workflow_task_session:true},'整套汇报',()=>{},policy,undefined,{structuredWorkflow:true})
 const cap=snap=>snap.models.find(x=>x.provider===fallback.provider&&x.model===fallback.model).maxOutputTokens
 assert.equal(cap(observed[0]),8192);assert.equal(cap(observed[1]),131072);assert.equal(cap(policy),131072)
 assert.equal(observed[0].models.find(m=>m.model===last.model).maxOutputTokens,65536)
 assert.deepEqual(observed[0].routes,policy.routes)
})

