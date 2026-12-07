import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {proveScopedWriter as prove} from '../src/dossier/scoped-writing-continuation.mjs'
import {inputFingerprint} from '../src/dossier/contract.mjs'

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const hash=s=>createHash('sha256').update(s).digest('hex')
function fixture({partial=false}={}){
 const projectId=id(1),blockId='outline-03-1',itemId=blockId+'-item-1'
 const research={jobId:id(9),reviewStatus:'approved',researchContinuationVersion:1,completion:'partial',
  findings:[{taskId:blockId,status:'conditional'}],deferredTasks:[{taskId:'outline-03-2'}],sourceVersions:[{taskId:blockId,candidateHash:hash('finding')}]}
 const previous={id:id(2),projectId,version:1,outlineVersion:2,inputHash:hash('outline'),...(partial?{research}:{})}
 const latest={...previous,id:id(3),jobId:id(4),version:2,sourceDraftId:previous.id,changedBlockId:blockId,changedItemId:itemId,writingOnlyRevision:true,
  ...(partial?{research:{...research,writingOnlyRevision:true}}:{})}
 const original={sourceId:'material:x',kind:'material',sha256:hash('original bytes')}
 const snapshot={projectId,inputHash:inputFingerprint({sources:[original]}),snapshotHash:hash('retained snapshot'),sources:[original]}
 const writer={id:latest.jobId,projectId,kind:'workflow',status:partial?'partial':'completed',payload:{baseDraftId:previous.id,outlineVersion:2,blockId,itemId,text:'first page request',copyOnlyRevision:true}}
 const local={sourceId:'job:'+writer.id,jobId:writer.id,kind:'conversation',intent:'requirement',sha256:hash(writer.payload.text)}
 const task={id:id(5),projectId,jobId:writer.id,payload:{projectId,taskId:id(5),snapshotHash:snapshot.snapshotHash,inputHash:snapshot.inputHash,taskInstructionSourceId:local.sourceId,pendingSources:[original,local]}}
 const inputs={projectId,sources:[original,{...local,text:writer.payload.text}]}
 return {projectId,request:{baseDraftId:latest.id,outlineVersion:2,blockId,itemId,text:'follow-up correction',copyOnlyRevision:true},latest,previous,writer,task,snapshot,inputs}
}
const run=data=>prove({...data,fingerprint:inputFingerprint})
function advance(previous){
 const previousWriter=run(previous),ordinal=previous.latest.version+1
 const writer={...previous.writer,id:id(ordinal*10),payload:{...previous.request}}
 const latest={...previous.latest,id:id(ordinal*10+1),jobId:writer.id,version:ordinal,sourceDraftId:previous.latest.id,
  changedBlockId:writer.payload.blockId,changedItemId:writer.payload.itemId}
 const local={sourceId:'job:'+writer.id,jobId:writer.id,kind:'conversation',intent:'requirement',sha256:hash(writer.payload.text)}
 const task={id:id(ordinal*10+2),projectId:previous.projectId,jobId:writer.id,payload:{...previous.task.payload,
  taskId:id(ordinal*10+2),discussionJobId:previous.writer.id,publishedWritingSource:previousWriter,
  taskInstructionSourceId:local.sourceId,pendingSources:[...previous.task.payload.pendingSources,local]}}
 return {...previous,previous:previous.latest,latest,writer,task,previousWriter,
  inputs:{...previous.inputs,sources:[...previous.inputs.sources,{...local,text:writer.payload.text}]},
  request:{...previous.request,baseDraftId:latest.id,text:'next page correction '+ordinal}}
}

test('verified complete and partial same-page writers retain the original input fingerprint',()=>{
 for(const partial of [false,true])assert.equal(run(fixture({partial}))?.jobId,id(4))
})
test('strict copy edits can move to another page while every earlier writer keeps its own target',()=>{
 const first=fixture({partial:true});first.request.itemId=first.request.blockId+'-item-2'
 assert.equal(run(first)?.jobId,first.writer.id)
 const second=advance(first);second.request.itemId=first.writer.payload.itemId
 const secondGrant=run(second)
 assert.equal(secondGrant?.jobId,second.writer.id)
 assert.deepEqual(secondGrant.instructions.map(i=>i.jobId),[second.writer.id,first.writer.id])
 const third=advance(second)
 assert.deepEqual(run(third)?.instructions.map(i=>i.jobId),[third.writer.id,second.writer.id,first.writer.id])
})
for(const [name,change] of [
 ['new user information',s=>s.inputs.sources.push({sourceId:'interaction:new',kind:'interaction',sha256:hash('new fact')})],
 ['changed original material',s=>s.inputs.sources[0].sha256=hash('substituted bytes')],
 ['another project',s=>s.writer.projectId=id(99)],
 ['another page without the copy-only guard',s=>{s.request.itemId=s.request.blockId+'-item-2';delete s.request.copyOnlyRevision}],
 ['different parent draft',s=>s.latest.sourceDraftId=id(99)],
 ['changed archived instruction',s=>s.task.payload.pendingSources[1].sha256=hash('wrong text')],
 ['changed live instruction',s=>s.inputs.sources[1].text='a new instruction'],
 ['an already adopted instruction',s=>s.snapshot.sources.push(s.inputs.sources[1])],
 ['unfinished writer',s=>s.writer.status='running'],
 ['failed writer',s=>s.writer.status='failed'],
 ['promoted partial status',s=>s.latest.research.completion='completed'],
 ['removed deferred scope',s=>s.latest.research.deferredTasks=[]],
 ['new source version',s=>s.latest.research.sourceVersions=[{taskId:s.request.blockId,candidateHash:hash('substitute')}]],
 ['unreviewed research',s=>s.latest.research.reviewStatus='unreviewed'],
 ['partial writer without copy-only guard',s=>{delete s.writer.payload.copyOnlyRevision}],
 ['unproven predecessor instruction',s=>s.task.payload.discussionJobId=id(99)],
])test('scoped partial writing rejects '+name,()=>{const s=structuredClone(fixture({partial:true}));change(s);assert.equal(run(s),null)})
for(const [name,change] of [
 ['a different predecessor draft',s=>s.previousWriter.draftId=id(99)],
 ['a different predecessor snapshot',s=>s.previousWriter.snapshotHash=hash('another snapshot')],
 ['an unrelated discussion',s=>s.task.payload.discussionJobId=id(99)],
 ['rewritten old instruction bytes',s=>s.inputs.sources[1].text='changed prior instruction'],
 ['an old instruction absent from the frozen task',s=>s.task.payload.pendingSources=s.task.payload.pendingSources.filter(x=>x.jobId!==id(4))],
 ['a new user supplement',s=>s.inputs.sources.push({sourceId:'interaction:later',kind:'interaction',sha256:hash('new information')})],
 ['changed original material',s=>s.inputs.sources[0].sha256=hash('new original')],
 ['an altered frozen predecessor receipt',s=>s.task.payload.publishedWritingSource.sourceHash=hash('forged receipt')],
])test('transitive copy instructions reject '+name,()=>{const s=structuredClone(advance(fixture({partial:true})));change(s);assert.equal(run(s),null)})
