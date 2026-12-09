import {createHash} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {verifyCoveragePreview} from '../src/coverage-preview-gate.mjs'
const id=n=>'60000000-0000-4000-8000-'+String(n).padStart(12,'0')
const rows=[['排水'],['植被']]
const h=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const source={taskId:'inventory',reviewStatus:'approved',candidateHash:'b'.repeat(64),rows}
const project={id:id(1),owner_id:'demo-owner'}
const row={id:id(2),projectId:id(1),version:2,jobStatus:'completed',document:{
 inputHash:'c'.repeat(64),sourceOnlyResearchJobId:id(3),blocks:[{items:[
  {id:'action-page',title:'核查清单',table:{rows:[['排水','拟议核对'],['植被','拟议核对']]}}
 ]}]
}}
const pin={projectId:project.id,ownerId:project.owner_id,draftId:row.id,draftVersion:row.version,
 inputHash:row.document.inputHash,sourceJobId:id(3),sourceTaskId:source.taskId,
 sourceCandidateHash:source.candidateHash,sourceRowsHash:h(rows),keys:[{key:'drainage',names:['排水']},{key:'vegetation',names:['植被']}],
 pages:[{pageId:'action-page',mode:'complete'}]}
const mappingByPage={'action-page':{bindings:[{key:'drainage',row:0,column:0,status:'mapped'},{key:'vegetation',row:1,column:0,status:'mapped'}]}}
const spec={pin,mappingByPage}
const defaults={project,row,loadSpec:async()=>spec,loadSource:async()=>source}
test('configured valid preview gets actual coverage approval from stored pages',async()=>{
 await assert.doesNotReject(async()=>{assert.match((await verifyCoveragePreview(defaults)).digest,/^[a-f0-9]{64}$/u)})
})
test('legacy project without a coverage contract is untouched',async()=>{
 const v=await verifyCoveragePreview({...defaults,loadSpec:async()=>null,loadSource:async()=>{throw Error('unexpected source read')}})
 assert.deepEqual(v,{skipped:true})
})
test('pinned source and page mismatch closes gate, cannot use invented request target',async()=>{
 const wrong=structuredClone(row);wrong.document.blocks[0].items[0].table.rows.pop()
 await assert.rejects(verifyCoveragePreview({...defaults,row:wrong}),e=>e.statusCode===409&&e.code==='REPORT_COVERAGE')
 await assert.rejects(verifyCoveragePreview({...defaults,row:{...row,id:id(9)}}),e=>e.statusCode===409)
 await assert.rejects(verifyCoveragePreview({...defaults,project:{...project,owner_id:'other-owner'}}),e=>e.statusCode===409)
 await assert.rejects(verifyCoveragePreview({...defaults,loadSource:async()=>({...source,reviewStatus:'revise'})}),e=>e.statusCode===409)
})
test('invalid pin cannot fail open; only explicit absent pin is legacy',async()=>{
 await assert.rejects(verifyCoveragePreview({...defaults,loadSpec:async()=>undefined}),e=>e.statusCode===409)
 await assert.rejects(verifyCoveragePreview({...defaults,loadSpec:async()=>{throw Error('secret path')}}),
  e=>e.code==='REPORT_COVERAGE'&&!e.message.includes('secret path'))
})

test('the project pin must be a private regular file, never a symlink or world-readable',async()=>{
 const {mkdtemp,mkdir,writeFile,chmod,symlink,rm}=await import('node:fs/promises')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {readCoveragePreviewSpec}=await import('../src/coverage-preview-gate.mjs')
 const root=await mkdtemp(join(tmpdir(),'precoverage-test-'));const dir=join(root,'.report-coverage-checks')
 const file=join(dir,project.id+'.json')
 try{
  assert.equal(await readCoveragePreviewSpec(root,project.id),null)
  await mkdir(dir,{mode:0o700})
  await writeFile(file,JSON.stringify(spec),{mode:0o600})
  assert.deepEqual(await readCoveragePreviewSpec(root,project.id),spec)
  await chmod(file,0o644)
  await assert.rejects(readCoveragePreviewSpec(root,project.id),e=>e.code==='REPORT_COVERAGE')
  await rm(file)
  await symlink(join(root,'elsewhere.json'),file)
  await assert.rejects(readCoveragePreviewSpec(root,project.id),e=>e.code==='REPORT_COVERAGE')
  await assert.rejects(readCoveragePreviewSpec(root,'../non-project'),e=>e.code==='REPORT_COVERAGE')
 }finally{await rm(root,{recursive:true,force:true})}
})
