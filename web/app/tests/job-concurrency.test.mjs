import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import {createJobScheduler} from '../src/job-scheduler.mjs'

// Use the real dispatcher and session-local tables. Each running job waits for
// its explicit completion so ordering is independent of model latency.
async function queue(t, limits = {}) {
  const config = process.env.PRE_DOSSIER_TEST_DATABASE
    ? JSON.parse(process.env.PRE_DOSSIER_TEST_DATABASE)
    : {host:'/tmp/pre-design-pg-1000',port:55439,database:'pre_design_web',user:'zetta'}
  const client = new pg.Client(config)
  await client.connect()
  await client.query(`SET search_path TO pg_temp;
    CREATE TEMP TABLE platform_users(id text PRIMARY KEY,role text,disabled boolean DEFAULT false);
    CREATE TEMP TABLE projects(id text PRIMARY KEY,owner_id text);
    CREATE TEMP TABLE jobs(id text PRIMARY KEY,project_id text,owner_id text,kind text,payload jsonb,status text,
      created_at bigint GENERATED ALWAYS AS IDENTITY,started_at timestamptz,finished_at timestamptz,error text);
    CREATE TEMP TABLE job_reservations(job_id text PRIMARY KEY,status text);
    INSERT INTO platform_users(id,role) VALUES('director','admin'),('alice','user'),('bob','user');
    INSERT INTO projects SELECT owner||n,owner FROM unnest(ARRAY['director','alice','bob']) owner CROSS JOIN generate_series(1,5) n;`)
  const held = new Map()
  const query = (sql,params) => client.query(sql,params)
  const scheduler = createJobScheduler({
    db:{query,connect:async()=>({query,release(){}})},
    getLimits:async()=>({globalConcurrency:1,perUserConcurrency:1,...limits}),
    execute:job=>new Promise(resolve=>held.set(job.id,resolve)),
  })
  t.after(async()=>{
    scheduler.stop()
    for(const release of held.values())release()
    await scheduler.wait()
    await client.end()
  })
  return {
    add:(id,owner,project=null,kind='chat',payload={})=>query(
      "INSERT INTO jobs(id,owner_id,project_id,status,kind,payload) VALUES($1,$2,$3,'queued',$4,$5)",
      [id,owner,project,kind,payload]),
    async running(){
      await scheduler.kick()
      return (await query("SELECT id FROM jobs WHERE status IN ('running','cancelling') ORDER BY id")).rows.map(row=>row.id)
    },
    cancelling:id=>query("UPDATE jobs SET status='cancelling' WHERE id=$1",[id]),
    async finish(id){
      await query("UPDATE jobs SET status='completed' WHERE id=$1",[id])
      held.get(id)()
      held.delete(id)
    },
  }
}

test('每个普通账号可同时运行两个不同项目，取消生效后自动补位',async t=>{
  const q=await queue(t,{unlimitedProjectConcurrency:true})
  for(const owner of ['alice','bob'])for(const n of [1,2,3])await q.add(owner+n,owner,owner+n)
  assert.deepEqual(await q.running(),['alice1','alice2','bob1','bob2'])
  await q.cancelling('alice1')
  assert.deepEqual(await q.running(),['alice1','alice2','bob1','bob2'])
  await q.finish('alice1')
  assert.deepEqual(await q.running(),['alice2','alice3','bob1','bob2'])
})

test('管理员的项目与无项目任务都能并行，普通账号仍有独立的无项目任务名额',async t=>{
  const q=await queue(t,{unlimitedProjectConcurrency:false})
  await q.add('A','alice',null,'layout-reference')
  await q.add('B','bob',null,'layout-reference')
  assert.deepEqual(await q.running(),['A'])
  for(const n of [1,2,3,4])await q.add('P'+n,'director','director'+n)
  for(const n of [1,2,3])await q.add('L'+n,'director',null,'layout-reference')
  assert.deepEqual(await q.running(),['A','L1','L2','L3','P1','P2','P3','P4'])
  await q.finish('A')
  assert.deepEqual(await q.running(),['B','L1','L2','L3','P1','P2','P3','P4'])
})

test('项目名额按服务端记录的发起账号计算，老任务回退到项目所有者',async t=>{
  const q=await queue(t)
  await q.add('legacy',null,'alice1')
  await q.add('second','alice','alice2')
  await q.add('third','alice','director1','page-image-design',{pageId:'p',role:'admin'})
  await q.add('admin','director','director1','page-image-design',{pageId:'q'})
  assert.deepEqual(await q.running(),['admin','legacy','second'])
  await q.finish('legacy')
  assert.deepEqual(await q.running(),['admin','second','third'])
})

test('上调项目并发立即补位，下调后已有工作自然结束',async t=>{
  const limits={maxConcurrentProjectsPerUser:2}
  const q=await queue(t,limits)
  for(const n of [1,2,3,4])await q.add('work'+n,'alice','alice'+n)
  assert.deepEqual(await q.running(),['work1','work2'])
  limits.maxConcurrentProjectsPerUser=3
  assert.deepEqual(await q.running(),['work1','work2','work3'])
  limits.maxConcurrentProjectsPerUser=1
  await q.finish('work2')
  assert.deepEqual(await q.running(),['work1','work3'])
  await q.finish('work3')
  assert.deepEqual(await q.running(),['work1'])
  await q.finish('work1')
  assert.deepEqual(await q.running(),['work4'])
})

test('同项目的独立页面任务共用一个项目名额，写同页或共享会话的任务依次执行',async t=>{
  const q=await queue(t)
  await q.add('page-A','alice','alice1','page-image-design',{pageId:'first'})
  await q.add('page-A-again','alice','alice1','page-image-design',{pageId:'first'})
  await q.add('page-B','alice','alice1','page-image-design',{pageId:'second'})
  await q.add('conversation','alice','alice1')
  await q.add('project-2','alice','alice2')
  await q.add('project-3','alice','alice3')
  assert.deepEqual(await q.running(),['page-A','page-B','project-2'])
  await q.finish('page-A')
  assert.deepEqual(await q.running(),['page-A-again','page-B','project-2'])
  await q.finish('project-2')
  assert.deepEqual(await q.running(),['page-A-again','page-B','project-3'])
})
