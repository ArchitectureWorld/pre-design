import {createHash} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {auditBoundCoverage} from '../src/bound-coverage.mjs'
const id=(suffix)=>'10000000-0000-4000-8000-'+suffix.toString().padStart(12,'0')
const hash=(x)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const source={taskId:'inventory',candidateHash:'e'.repeat(64),reviewStatus:'approved',rows:[['地表','待查'],['地下','待查']]}
const draft={projectId:id(1),id:id(2),inputHash:'a'.repeat(64),version:2,sourceJobId:id(3),pages:[
 {id:'actions',table:{rows:[['地表','待核：动作尚待确认'],['地下','待核：动作尚待确认']]}}
]}
const keys=[{key:'surface',names:['地表']},{key:'below',names:['地下']}]
const pin={projectId:id(1),draftId:id(2),inputHash:draft.inputHash,draftVersion:2,sourceJobId:id(3),sourceTaskId:'inventory',
 sourceCandidateHash:source.candidateHash,sourceRowsHash:hash(source.rows),keys,pages:[{pageId:'actions',mode:'complete'}]}
const map=[{key:'surface',row:0,column:0,status:'pending'},{key:'below',row:1,column:0,status:'pending'}]
const input={projectId:id(1),draft,source,pin,mappingByPage:{actions:{bindings:map}}}
test('pinned trusted current approved asset passes and returns a version-specific proof',()=>{
 const r=auditBoundCoverage(input);assert.equal(r.ok,true);assert.match(r.digest,/^[0-9a-f]{64}$/u)
})
test('the candidate cannot opt out of checking a required page',()=>{
 assert.equal(auditBoundCoverage({...input,mappingByPage:{actions:{mode:'independent',bindings:[]}}}).ok,false)
 assert.equal(auditBoundCoverage({...input,mappingByPage:{}}).ok,false)
})
test('wrong project, stale draft version, wrong source or swapped object set fails',()=>{
 for(const patch of [{projectId:id(9)},{draft:{...draft,version:3}},{source:{...source,candidateHash:'f'.repeat(64)}},
  {source:{...source,reviewStatus:'revise'}},{source:{...source,rows:source.rows.toReversed()}},
  {pin:{...pin,sourceJobId:id(9)}},{pin:{...pin,keys:[{key:'other',names:['无关项']}]}}])assert.equal(auditBoundCoverage({...input,...patch}).ok,false)
})
test('a pinned page ID cannot be duplicated, missing or replaced by request payload',()=>{
 const other={...draft.pages[0],table:{rows:[['不是该对象','待核']]}}
 assert.equal(auditBoundCoverage({...input,draft:{...draft,pages:[draft.pages[0],other]}}).ok,false)
 assert.equal(auditBoundCoverage({...input,draft:{...draft,pages:[]}}).ok,false)
 assert.equal(auditBoundCoverage({...input,draft:{...draft,pages:[other]},mappingByPage:{actions:{bindings:map,target:draft.pages[0].table}}}).ok,false)
})
test('a newly generated caption or reused page ID changes the proof hash',()=>{
 const a=auditBoundCoverage(input);const b=auditBoundCoverage({...input,draft:{...draft,pages:[{...draft.pages[0],title:'新标题'}]}});
 assert.equal(a.ok,true);assert.equal(b.ok,true);assert.notEqual(a.digest,b.digest)
})
