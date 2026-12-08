import test from 'node:test'
import assert from 'node:assert/strict'
import {equalQualificationBuild} from '../src/qualified-refresh.mjs'
const old={research:{plan:{skillHash:'a'.repeat(64),tasks:['task']},findings:['evidence']},clientReport:{skillHash:'b'.repeat(64),title:'Report'}}
const build={researchSkillHash:'c'.repeat(64),reportSkillHash:'d'.repeat(64)}
const target={targets:[{separateSpatialRoles:true}]};
const next=()=>({research:{...structuredClone(old.research),plan:{...structuredClone(old.research.plan),skillHash:build.researchSkillHash}},
 clientReport:{...old.clientReport,skillHash:build.reportSkillHash}})
test('only two exact persisted build labels may change in a geography correction',()=>{
 assert.ok(equalQualificationBuild(next(),old,target,build))
 assert.equal(equalQualificationBuild(next(),old,target,{}),false)
 assert.equal(equalQualificationBuild(next(),old,{targets:[{requiredPeriod:'2020年'}]},build),false)
 for(const change of [d=>d.research.plan.tasks.push('other'),d=>d.research.findings[0]='false',d=>d.clientReport.title='Other']){
  const d=next();change(d);assert.equal(equalQualificationBuild(d,old,target,build),false)
 }
})

test('one admitted historical retry can also change build labels, never report substance',()=>{
 const history={targets:[{requiredPeriod:'2020年'}]}, lease={...build,qualificationPreflightRetryOf:'verified prior job'}
 assert.equal(equalQualificationBuild(next(),old,history,build),false)
 assert.ok(equalQualificationBuild(next(),old,history,lease))
 const body=next();body.research.findings=['substituted']
 assert.equal(equalQualificationBuild(body,old,history,lease),false)
 assert.equal(equalQualificationBuild(next(),old,{targets:[{requiredPeriod:'2020年'},{separateSpatialRoles:true}]},lease),false)
})
