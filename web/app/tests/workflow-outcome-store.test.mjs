import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createOutlineStore} from '../src/outline-store.mjs'
import {outlineInputHash} from '../src/outline-contract.mjs'
import {createWorkflowStore} from '../src/workflow-store.mjs'
import {workflowTargets} from '../src/workflow-contract.mjs'
import {researchFindingHash} from '../src/report-research-refs.mjs'
import {createBaseTables,createTestDb} from './support/dossier-db.mjs'
import {draft} from './fixtures/outline.mjs'

test('PostgreSQL preserves cross-professional references, scope and hashes through save, reopen and page revision',{
 skip:!process.env.PRE_DOSSIER_TEST_DATABASE,
},async t=>{
 const env=await createTestDb();t.after(env.close);assert.equal(env.engine,'postgresql')
 const db=env.db;await createBaseTables(db);await createOutlineStore(db)
 const store=await createWorkflowStore(db),p={id:randomUUID(),name:'入口服务成果交接测试',metadata:{}},materialId=randomUUID()
 await db.query('INSERT INTO projects(id,name,metadata) VALUES($1,$2,$3)',[p.id,p.name,p.metadata])
 await db.query('INSERT INTO materials(id,project_id,filename,relative_path,path,sha256) VALUES($1,$2,$3,$3,$4,$5)',
  [materialId,p.id,'项目条件.txt','/tmp/outcome-fixture.txt','a'.repeat(64)])
 const {rows:files}=await db.query('SELECT * FROM materials WHERE project_id=$1',[p.id])
 const data=draft(materialId);data.questions=[]
 data.chapters.find(c=>c.id==='01').tasks=['入口与场地']
 data.chapters.find(c=>c.id==='02').tasks=['周边服务与到达']
 data.evidence=[{...data.evidence[0],quote:'南侧入口连接既有街道。'},
  {...data.evidence[0],locator:'第2行',quote:'入口周边有可利用的服务空间。',startLine:2,endLine:2}]
 const hash=outlineInputHash(p,files),outline={version:1,status:'confirmed',confirmedAt:'2026-12-07T00:00:00Z',inputHash:hash,currentInputHash:hash,
  flow:['01','02'],draft:data,waivers:[],retainedWaivers:[]}
 await db.query('INSERT INTO outline_versions(project_id,version,input_hash,draft,confirmed_at,flow) VALUES($1,1,$2,$3,now(),$4)',
  [p.id,hash,data,JSON.stringify(outline.flow)])
 async function makeJob(body){
  const payload={outlineVersion:1,...body,...await store.prepare(p,outline,{outlineVersion:1,...body})},id=randomUUID()
  await db.query("INSERT INTO jobs(id,project_id,kind,status,payload) VALUES($1,$2,'workflow','running',$3)",[id,p.id,payload])
  return {id,payload}
 }
 const job=await makeJob({researchMatrix:true,deepReport:true})
 const findings=job.payload.researchPlan.tasks.map((task,i)=>({taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',
  answer:data.evidence[i].quote,conclusions:[{kind:'fact',text:data.evidence[i].quote,evidenceIndexes:[i],assumptions:[]}],gaps:[]}))
 job.sectionHandoff={runJobId:randomUUID(),findings,evidence:[],webReads:[]}
 job.payload.scopedResearch={'outline-02-1':{instruction:'使用已审项目条件。',groundingEvidence:true}}
 const targets=workflowTargets(outline,{sectionPages:true})
 const blocks=targets.map((target,index)=>({id:target.id,heading:['入口区位','街道联系','周边服务','服务组织'][index],
  sectionText:['南侧入口与既有街道共同形成服务组织基础。','街道联系有助于集中安排入口功能。','周边可利用空间支撑服务配置。','首期功能可依托既有服务空间组织。'][index],
  sectionEvidenceIndexes:target.chapterId==='01'?[0,1]:[1],
  ...(target.chapterId==='01'?{researchRefs:[{taskId:'outline-02-1',conclusionIndexes:[0]}]}:{}),
  items:[{title:['南侧入口联系','街道与入口','服务空间条件','首期服务组织'][index],
   paragraphs:[target.chapterId==='01'?'南侧入口连接既有街道。':'入口周边有可利用的服务空间。','首期服务拟结合入口条件集中布置。'],points:[],
   evidenceIndexes:target.chapterId==='01'?[0,1]:[1],
   ...(target.chapterId==='01'?{researchRefs:[{taskId:'outline-02-1',conclusionIndexes:[0]}]}:{}),
   pageIntent:{relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'用两段正文说明条件与拟议安排。'}}],internalNotes:[]}))
 const writing={reportTitle:'入口与服务组织',editorial:{subtitle:'场地条件与功能安排',chapters:outline.flow.map(id=>({id,
  heading:id==='01'?'入口条件':'周边服务',lead:blocks.find(b=>b.id.startsWith('outline-'+id+'-')).items[0].paragraphs[0]}))},blocks}
 const saved=await store.save(p,outline,job,JSON.stringify(writing),[])
 const expectedHash=researchFindingHash(findings[1])
 assert.equal(saved.blocks[0].researchRefs[0].findingHash,expectedHash)
 assert.equal(saved.blocks[0].items[0].researchRefs[0].findingHash,expectedHash)
 assert.deepEqual(saved.research.reportReferenceScopes,{'outline-02-1':{groundingEvidence:true}})
 const reopened=await createWorkflowStore(db)
 assert.deepEqual((await reopened.current(p,false)).current.blocks,saved.blocks)
 const revision=await makeJob({baseDraftId:saved.id,blockId:saved.blocks[0].id,itemId:saved.blocks[0].items[0].id,text:'调整页标题。'})
 assert.deepEqual(revision.payload.inheritedResearch.reportReferenceScopes,saved.research.reportReferenceScopes)
 const updated={...saved.blocks[0].items[0],title:'南侧入口与首期服务'}
 const next=await reopened.save(p,outline,revision,JSON.stringify({blocks:[{id:saved.blocks[0].id,items:[updated],internalNotes:[]}]}),[])
 assert.equal(next.blocks[0].items[0].title,updated.title)
 assert.equal(next.blocks[0].items[0].researchRefs[0].findingHash,expectedHash)
 assert.deepEqual(next.blocks[0].researchRefs,saved.blocks[0].researchRefs)
 assert.deepEqual(next.blocks.slice(1),saved.blocks.slice(1))
 assert.deepEqual(next.research.findings,saved.research.findings)
 const unrestricted=await makeJob({researchMatrix:true,deepReport:true})
 unrestricted.sectionHandoff=job.sectionHandoff
 const unscoped=await reopened.save(p,outline,unrestricted,JSON.stringify(writing),[])
 assert.deepEqual(unscoped.research.reportReferenceScopes,{},'新已审稿没有附加来源限制时也必须明确保存空范围')
})
