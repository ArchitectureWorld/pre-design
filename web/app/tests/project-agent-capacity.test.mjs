import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {createSectionAgentStore} from '../src/section-agent-store.mjs'
import {createProjectAgentCapacity} from '../src/project-agent-capacity.mjs'
import {SECTION_AGENT_ROLES} from '../src/section-agent-roles.mjs'

for(const {id,label} of SECTION_AGENT_ROLES){
 test(label+' 按项目独立等待、补位和取消',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE,timeout:10000},async t=>{
  const env=await createTestDb()
  t.after(env.close)
  await createBaseTables(env.db)
  await createSectionAgentStore(env.db)
  const a=randomUUID(),b=randomUUID()
  await env.db.query("INSERT INTO projects(id,name) VALUES($1,'甲'),($2,'乙')",[a,b])
  const limits={sectionAgentInstanceLimits:{[id]:1}}
  const capacity=createProjectAgentCapacity(env.db,async()=>limits)
  const first=Promise.withResolvers(), release=Promise.withResolvers(), queued=Promise.withResolvers(), cancel=new AbortController()
  const running=capacity.run(a,id,async()=>{first.resolve();await release.promise})
  const blocked=capacity.run(a,id,()=>assert.fail('取消的实例不应启动'),{signal:cancel.signal,onWait:queued.resolve})
  const rejected=assert.rejects(blocked,{name:'AbortError'})
  try{
   await first.promise
   await queued.promise
   assert.equal(await capacity.run(b,id,()=>42),42)
   cancel.abort()
   await rejected
   const nextWaiting=Promise.withResolvers()
   const next=capacity.run(a,id,()=>43,{onWait:nextWaiting.resolve})
   await nextWaiting.promise
   limits.sectionAgentInstanceLimits[id]=2
   assert.equal(await next,43)
  }finally{cancel.abort();release.resolve();await running}
  await assert.rejects(capacity.run(a,id,()=>{throw Error('failed')}),/failed/)
  assert.equal((await env.db.query('select count(*)::int as n from pd_project_agent_slots')).rows[0].n,0)
 })
}

test('已完成操作的名额释放失败时可补清，不重发已完成的外部请求',{skip:!process.env.PRE_DOSSIER_TEST_DATABASE},async t=>{
 const env=await createTestDb()
 t.after(env.close)
 await createBaseTables(env.db)
 await createSectionAgentStore(env.db)
 const projectId=randomUUID()
 await env.db.query("INSERT INTO projects(id,name) VALUES($1,'测试项目')",[projectId])
 let failDelete=true
 const db={connect:()=>env.db.connect(),query(sql,params){
  if(failDelete&&sql.includes('DELETE FROM pd_project_agent_slots')){
   failDelete=false
   return Promise.reject(Error('temporary database disconnect'))
  }
  return env.db.query(sql,params)
 }}
 const capacity=createProjectAgentCapacity(db,async()=>({maxConcurrentSectionAgents:1}))
 assert.equal(await capacity.run(projectId,'image',()=>42),42)
 assert.equal(failDelete,false)
 assert.equal((await env.db.query('select count(*)::int as n from pd_project_agent_slots')).rows[0].n,1)
 assert.equal(await capacity.run(projectId,'image',()=>43),43)
 assert.equal((await env.db.query('select count(*)::int as n from pd_project_agent_slots')).rows[0].n,0)
})
