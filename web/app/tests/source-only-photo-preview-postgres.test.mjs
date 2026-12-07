import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import pg from 'pg'
import {PHOTO_REVIEW_RECEIPTS_DDL,sourcePhotoReceiptStore} from '../src/source-only-photo-preview-receipts.mjs'

test('PostgreSQL permits one durable attempt per scope, and only completed same-project receipts can be read',
 {skip:process.env.PD_TEST_TEMP_POSTGRES!=='1'},async()=>{
 const pool=new pg.Pool({max:3})
 const schema='photo_preview_fixture_'+randomUUID().replaceAll('-','')
 const t=await pool.connect(),u=await pool.connect()
 try{
  await t.query('CREATE SCHEMA '+schema)
  for(const conn of [t,u])await conn.query('SET search_path TO '+schema)
  await t.query('CREATE TABLE projects(id uuid PRIMARY KEY); CREATE TABLE jobs(id uuid PRIMARY KEY,project_id uuid NOT NULL,kind text,status text,payload jsonb)')
  await t.query(PHOTO_REVIEW_RECEIPTS_DDL)
  const p=randomUUID(), foreign=randomUUID(), a=randomUUID(), duplicate=randomUUID(), hash='f'.repeat(64)
  await t.query('INSERT INTO projects VALUES ($1),($2)',[p,foreign])
  for(const id of [a,duplicate])await t.query('INSERT INTO jobs VALUES ($1,$2,$3,$4,$5)',[id,p,'source-photo-review','running',{scopeHash:hash}])
  const s=sourcePhotoReceiptStore(t)
  const call=id=>({id,projectId:p,scopeHash:hash})
  assert.deepEqual(await Promise.all([s.claimAttempt(call(a),t),s.claimAttempt(call(duplicate),u)]).then(r=>r.sort()),[false,true])
  const {rows}=await t.query('SELECT job_id FROM source_photo_review_attempts')
  const request=call(rows[0].job_id)
  const data={id:request.id,projectId:p,scopeHash:hash,kind:'source-photo-review',status:'completed',response:'{}'}
  assert.equal(await s.finishAttempt({...request,receipt:{...data,projectId:foreign}}),false)
  assert.equal(await s.finishAttempt({...request,receipt:data}),true)
  assert.equal(await s.finishAttempt({...request,receipt:null}),false)
  assert.equal(await s.readCompleted(request),null)
  await t.query("UPDATE jobs SET status='completed' WHERE id=$1",[request.id])
  assert.deepEqual(await s.readCompleted(request),data)
  assert.equal(await s.readCompleted({...request,projectId:foreign}),null)
  assert.equal(await s.readCompleted({...request,scopeHash:'d'.repeat(64)}),null)
  await t.query("UPDATE jobs SET status='running' WHERE id=$1",[request.id])
  assert.equal(await s.claimAttempt(request),false)
 }finally{
  await t.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE')
  t.release();u.release()
  await pool.end()
 }
})
