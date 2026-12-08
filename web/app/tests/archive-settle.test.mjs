import test from 'node:test'
import a from 'node:assert/strict'
import * as api from '../src/archive-settle.mjs'
const observed=()=>Object.assign(new Error('原模型请求、实际调用或回合边界与平台留存收执不一致。'),{code:'SECTION_REPLAY_UNAVAILABLE'})
const tests=[
 ['returns first verified receipt immediately',1,false,null],
 ['reads the same archive again after transient discrepancy',2,true,null],
 ['never releases a permanent discrepancy',3,true,observed()],
 ['does not retry bad path or rejected session',1,true,Object.assign(new Error('逐节尝试存储路径已变化。'),{code:'SECTION_REPLAY_UNAVAILABLE'})],
 ['does not retry after abort',1,true,new DOMException('Stopped','AbortError')],
]
for(const [name,n,fail,end] of tests)test(name,async()=>{
 let reads=0, sleeps=0
 const ac=new AbortController()
 const original=Object.freeze({id:'attempt-sealed',signal:ac.signal}),expected={id:'sealed-receipt'}
 const run=()=>api.readSettledSectionArchive?.({options:original,wait:async(ms,{signal})=>{
  a.equal(signal,ac.signal);a.equal(ms,[100,350][sleeps]);sleeps++
 },replay:async arg=>{
  a.equal(arg,original);reads++
  if(end?.name==='AbortError'){ac.abort(end);throw observed()}
  if(end)throw end
  if(fail&&reads===1)throw observed()
  return expected
 }})
 if(end)await a.rejects(async()=>await run(),error=>error===end)
 else a.equal(await run(),expected)
 a.equal(reads,n);a.equal(sleeps,n-1)
})
