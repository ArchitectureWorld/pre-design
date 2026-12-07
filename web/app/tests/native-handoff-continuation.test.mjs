import test from 'node:test'
import assert from 'node:assert/strict'
import {readProjectSourceHandoff} from '../src/native-handoff.mjs'
import {compileResearchPlan} from '../src/research-matrix.mjs'
import {buildSectionTasks,sectionCandidate,sectionHandoff,sectionInputHash} from '../src/section-agents.mjs'
import {parseWorkflowResult,workflowFingerprint,workflowPrompt,workflowTargets} from '../src/workflow-contract.mjs'
import {draft} from './fixtures/outline.mjs'

const sourceId='e8221326-e03b-4b7e-8a69-2fcd23216924'
const writerId='d8221326-e03b-4b7e-8a69-2fcd23216924'
const projectId='f8221326-e03b-4b7e-8a69-2fcd23216924'
const ownerId='a8221326-e03b-4b7e-8a69-2fcd23216924'
const sourceOnlyError={code:'SOURCE_ONLY_HANDOFF',statusCode:409}

function fixture(options={}){
 const sourceVersion=Object.hasOwn(options,'sourceVersion')?options.sourceVersion:1
 const writerVersion=Object.hasOwn(options,'writerVersion')?options.writerVersion:sourceVersion
 const data=draft('original-project-material')
 data.chapters.find(chapter=>chapter.id==='01').tasks=['入口与场地']
 data.chapters.find(chapter=>chapter.id==='02').tasks=['周边服务与到达']
 for(const chapter of data.chapters)chapter.cannotDo=[]
 data.evidence=[
  {...data.evidence[0],quote:'南侧入口连接既有街道。'},
  {...data.evidence[0],quote:'入口周边有可利用的服务空间。'},
 ]
 const outline={version:3,status:'confirmed',flow:['01','02'],draft:data,waivers:[],retainedWaivers:[]}
 const plan=compileResearchPlan(outline),tasks=buildSectionTasks(plan,outline),targets=workflowTargets(outline,{sectionPages:true})
 const card=(task,index,text=data.evidence[index].quote)=>sectionCandidate(JSON.stringify({
  finding:{taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',answer:text,
   conclusions:[{kind:'fact',text,evidenceIndexes:[index],assumptions:[]}],gaps:[]},
  materials:[],policySources:[],externalSources:[],
 }),{task,baseEvidence:data.evidence,materials:[],materialReads:[],webReads:[]})
 const approved=tasks.map((task,index)=>({taskId:task.id,candidate:card(task,index),review:{decision:'pass',issues:[]}}))
 const sourceJob={id:sourceId,project_id:projectId,owner_id:ownerId,policy_snapshot:{revision:7},dossierTask:{snapshotHash:'b'.repeat(64),state:'ready'},
  payload:{sectionPages:true,sectionAgents:true,sectionResearchOnly:true,projectSourceOnly:true,researchPlan:plan,
   inputFingerprint:workflowFingerprint(outline),outlineVersion:outline.version,text:'仅按本项目原资料核对入口与周边服务。',
   ...(sourceVersion!==undefined?{researchContinuationVersion:sourceVersion}:{})}}
 const job=structuredClone(sourceJob)
 job.id=writerId;job.payload.approvedSourceJobId=sourceId;delete job.payload.sectionResearchOnly
 job.payload.text='按已经独立审核通过的成果编制汇报。'
 if(writerVersion!==undefined)job.payload.researchContinuationVersion=writerVersion
 else delete job.payload.researchContinuationVersion
 const path={jobId:sourceId,projectId,ownerId,status:'completed',jobStatus:'completed',outlineVersion:outline.version,
  policyRevision:sourceJob.policy_snapshot.revision,payload:structuredClone(sourceJob.payload),inputHash:sectionInputHash(sourceJob)}
 const reads=[];let snapshot
 const read=()=>readProjectSourceHandoff({job,outline,tasks:buildSectionTasks,hash:sectionInputHash,handoff:sectionHandoff,
  getRun:async(project,id)=>{reads.push(['run',project,id]);return path},
  getApproved:async id=>{reads.push(['approved',id]);return approved},getStatus:async(project,id)=>{reads.push(['status',project,id]);return snapshot}})
 const copy={
  '01':[['南侧入口位置','项目入口位于南侧，与既有街道相连。'],['街道连接条件','现有街道通过南侧入口与项目联系。']],
  '02':[['周边服务空间','入口周边分布着可利用的服务空间。'],['现有服务条件','可利用的服务空间位于项目入口附近。']],
 }
 const response={reportTitle:'入口与周边条件成果',editorial:{subtitle:'街道连接与服务空间',chapters:tasks.map((task,index)=>({id:task.chapterId,
  heading:index?'周边服务':'入口条件',lead:data.evidence[index].quote}))},
  blocks:targets.map(target=>{const index=target.chapterId==='01'?0:1,[heading,text]=copy[target.chapterId][target.taskIndex];return {id:target.id,heading,sectionText:text,sectionEvidenceIndexes:[index],
   items:[{title:heading,paragraphs:[data.evidence[index].quote],points:[],evidenceIndexes:[index],
    pageIntent:{purpose:'说明已核实的项目条件',relationship:'explanation',visualPriority:'text'},
    presentation:{layout:'focus',note:'用正文说明原资料已核实的条件。'}}],internalNotes:[]}})}
 const write=handoff=>parseWorkflowResult(JSON.stringify(response),outline,undefined,{
  requireStructured:true,requireReport:true,sectionPages:true,deepReport:true,sourceOnlyEditorial:true,
  researchPlan:plan,sectionHandoff:handoff,requireSectionHandoff:true,researchContinuationVersion:job.payload.researchContinuationVersion,
 })
 return {outline,plan,tasks,targets,card,approved,sourceJob,job,path,reads,read,response,write,setStatus:value=>{snapshot=value}}
}

test('新版完整项目原资料研究经真实交接进入正式写稿，保留研究版本和已审来源',async()=>{
 const f=fixture(),before=structuredClone({job:f.job,path:f.path,approved:f.approved})
 assert.notEqual(sectionInputHash(f.job),f.path.inputHash,'成稿指令不同，只能用源研究指令核对同一研究输入')
 const handoff=await f.read()
 assert.equal(handoff.runJobId,sourceId)
 assert.equal(handoff.researchContinuationVersion,1)
 assert.equal(handoff.completion,'completed')
 assert.deepEqual(handoff.deferredTasks,[])
 assert.deepEqual(handoff.sourceVersions,f.approved.map(row=>({taskId:row.taskId,candidateHash:row.candidate.candidateHash})))
 assert.deepEqual(handoff.evidence,[])
 assert.deepEqual(handoff.webReads,[])
 assert.deepEqual(f.reads,[['run',projectId,sourceId],['approved',sourceId]])
 const prompt=workflowPrompt({name:'项目原资料成稿'},f.outline,{...f.job,sectionHandoff:handoff})
 const input=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.deepEqual(input.researchContinuation,{version:1,completion:'completed',deferredTasks:[]})
 assert.deepEqual(input.approvedFindings,handoff.findings)
 const result=f.write(handoff)
 assert.deepEqual(result.researchFindings,handoff.findings)
 assert.deepEqual(result.blocks.map(block=>block.sourceTaskId),f.targets.map(target=>target.sourceTaskId))
 assert.ok(result.blocks.every(block=>block.publication!=='notes-only'&&block.items.length===1))
 assert.deepEqual({job:f.job,path:f.path,approved:f.approved},before,'读取、交接与写稿均不修改冻结源任务或审核卡')
})

test('旧项目原资料研究保持旧交接结构，不因新成稿入口而升级版本',async()=>{
 const f=fixture({sourceVersion:undefined}),handoff=await f.read()
 assert.deepEqual(handoff,sectionHandoff(sourceId,f.outline.draft.evidence,[],f.tasks,f.approved))
 for(const key of ['researchContinuationVersion','completion','deferredTasks','sourceVersions'])assert.equal(Object.hasOwn(handoff,key),false)
 assert.equal(Object.hasOwn(f.job.payload,'researchContinuationVersion'),false)
 assert.equal(Object.hasOwn(f.path.payload,'researchContinuationVersion'),false)
 assert.deepEqual(f.write(handoff).researchFindings,handoff.findings)
 const prompt=workflowPrompt({name:'历史项目资料成稿'},f.outline,{...f.job,sectionHandoff:handoff})
 assert.equal(JSON.parse(prompt.split('任务数据：').at(-1)).researchContinuation,undefined)
})

test('未知版本和源任务与成稿任务版本不一致时拒绝复用审核',async()=>{
 for(const sourceVersion of [0,2,'1',null]){
  const f=fixture({sourceVersion})
  await assert.rejects(f.read(),sourceOnlyError)
 }
 for(const [sourceVersion,writerVersion] of [[1,undefined],[undefined,1],[1,2],[2,1]]){
  const f=fixture({sourceVersion,writerVersion})
  await assert.rejects(f.read(),sourceOnlyError)
 }
})

test('阶段研究源保持不可复用为完整原资料成稿，即使已有部分通过审核',async()=>{
 const f=fixture(),missing=f.tasks[1]
 f.approved.pop()
 const partial=sectionHandoff(sourceId,f.outline.draft.evidence,[],f.tasks,f.approved,{researchContinuationVersion:1,
  sections:[{taskId:missing.id,status:'blocked',blockReason:'insufficient_gate',platformGate:{gaps:['周边服务条件仍待补充。']}}]})
 assert.equal(partial.completion,'partial')
 assert.equal(partial.findings.length,1)
 for(const [status,jobStatus] of [['partial','completed'],['completed','partial'],['partial','partial']]){
  f.path.status=status;f.path.jobStatus=jobStatus;f.reads.length=0
  await assert.rejects(f.read(),sourceOnlyError)
  assert.deepEqual(f.reads,[['run',projectId,sourceId]],'阶段源在读取已审候选前即被拒绝')
 }
 f.path.status='completed';f.path.jobStatus='completed'
 await assert.rejects(f.read(),{code:'SECTION_HANDOFF_INVALID'},'状态字段错误标全完成也不能掩盖缺失的已审任务')
})

test('来源版本绑定审核实际采用的候选，证据重编号后仍保留同一候选哈希',async()=>{
 const f=fixture(),row=f.approved[1]
 const adopted=row.candidate
 row.candidate=f.card(f.tasks[1],1,'入口附近存在可利用的服务空间。')
 row.review={decision:'pass',issues:[],adoptedCandidate:adopted}
 assert.notEqual(row.candidate.candidateHash,adopted.candidateHash)
 assert.deepEqual(adopted.finding.conclusions[0].evidenceIndexes,[0],'已审候选使用自己的局部证据表')
 const handoff=await f.read(),version=handoff.sourceVersions.find(source=>source.taskId===row.taskId)
 assert.equal(version.candidateHash,adopted.candidateHash)
 assert.notEqual(version.candidateHash,row.candidate.candidateHash)
 const finding=handoff.findings.find(finding=>finding.taskId===row.taskId)
 assert.deepEqual(finding.conclusions[0].evidenceIndexes,[1],'交接只将证据位置映射到大纲表')
 assert.equal(finding.conclusions[0].text,adopted.finding.conclusions[0].text)
 assert.deepEqual(f.write(handoff).researchFindings,handoff.findings)
})

test('新版交接执行真实候选哈希核验，不能丢掉版本后走旧版宽松路径',async()=>{
 for(const mutate of [
  candidate=>{candidate.candidateHash='f'.repeat(64)},
  candidate=>{candidate.finding.conclusions[0].text='未审核的新结论。'},
 ]){
  const f=fixture();mutate(f.approved[0].candidate)
  await assert.rejects(f.read(),/已审候选内容与交接版本不一致/u)
 }
})


function partialSource(options={}){
 const f=fixture(options);f.path.status=f.path.jobStatus='partial';f.job.payload.allowStageDraft=true
 const [accepted,deferred]=f.tasks
 f.approved.pop()
 const terminal={jobId:sourceId,status:'partial',inputHash:f.path.inputHash,outlineVersion:f.outline.version,sections:[
  {taskId:accepted.id,status:'approved'},
  {taskId:deferred.id,status:'blocked',blockReason:'insufficient_gate',platformGate:{gaps:['实际服务范围仍待复核。']}}
 ]}
 f.setStatus(terminal);return {f,terminal,accepted,deferred}
}

test('explicit project-only stage hands over only the matching confirmed subset and exact frozen candidate',async()=>{
 const {f,accepted,deferred}=partialSource()
 const result=await f.read()
 assert.equal(result.completion,'partial')
 assert.deepEqual(result.findings.map(row=>row.taskId),[accepted.id])
 assert.deepEqual(result.sourceVersions,[{taskId:accepted.id,candidateHash:f.approved[0].candidate.candidateHash}])
 assert.deepEqual(result.deferredTasks.map(row=>[row.taskId,row.reason]),[[deferred.id,'missing_input']])
 assert.ok(result.deferredTasks[0].gaps.includes('实际服务范围仍待复核。'))
 assert.deepEqual(result.webReads,[])
})

test('stage source rejects old runs, open tasks, conflicting rosters, modified proof and zero accepted rows',async()=>{
 await assert.rejects(partialSource({sourceVersion:undefined}).f.read(),sourceOnlyError)
 for(const invalidate of [
  ({terminal})=>{terminal.status='running'},
  ({terminal})=>{terminal.inputHash='b'.repeat(64)},
  ({terminal})=>{terminal.sections[1].taskId=terminal.sections[0].taskId},
  ({terminal})=>{terminal.sections[1].status='researching'},
  ({terminal})=>{terminal.sections[1].status='approved'},
  ({f})=>{f.path.jobStatus='completed'},
  ({f})=>{f.approved.pop()},
  ({f})=>{f.job.payload.policyResearch=true},
 ]){
  const data=partialSource();invalidate(data)
  await assert.rejects(data.f.read(),sourceOnlyError)
 }
 const {f}=partialSource()
 f.approved[0].candidate.candidateHash='e'.repeat(64)
 await assert.rejects(f.read(),/已审候选内容与交接版本不一致/u)
})
