import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {proveScopedWriter as prove} from './scoped-writing-continuation.mjs';
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const hash=s=>createHash('sha256').update(s).digest('hex');
const fp=x=>hash(JSON.stringify(x.sources.map(s=>[s.sourceId,s.sha256])));
const fixture=()=>{
 const projectId=id(1),blockId='outline-08-1',itemId=blockId+'-item-1';
 const previous={id:id(2),projectId,version:1,outlineVersion:2,inputHash:hash('outline')};
 const latest={...previous,id:id(3),jobId:id(4),version:2,sourceDraftId:previous.id,changedBlockId:blockId,changedItemId:itemId,writingOnlyRevision:true};
 const original={sourceId:'material:x',sha256:hash('original bytes')};
 const snapshot={projectId,inputHash:fp({sources:[original]}),snapshotHash:hash('retained snapshot'),sources:[original]};
 const writer={id:latest.jobId,projectId,kind:'workflow',status:'completed',payload:{baseDraftId:previous.id,outlineVersion:2,blockId,itemId,text:'first page request'}};
 const local={sourceId:'job:'+writer.id,jobId:writer.id,kind:'conversation',intent:'requirement',sha256:hash(writer.payload.text)};
 const task={id:id(5),projectId,jobId:writer.id,payload:{projectId,taskId:id(5),snapshotHash:snapshot.snapshotHash,inputHash:snapshot.inputHash,taskInstructionSourceId:local.sourceId,pendingSources:[original,local]}};
 const inputs={projectId,sources:[original,{...local,text:writer.payload.text}]};
 return {projectId,request:{baseDraftId:latest.id,outlineVersion:2,blockId,itemId,text:'follow-up correction'},latest,previous,writer,task,snapshot,inputs};
};
const run=d=>prove({...d,fingerprint:fp});
test('verified same-project, same-item continuation retains the entire original fingerprint',()=>assert.equal(run(fixture())?.jobId,id(4)));
for(const [label,mutation] of [
 ['new fact or user instruction',d=>d.inputs.sources.push({sourceId:'interaction:new',sha256:hash('new evidence')})],
 ['changed original',d=>{d.inputs.sources[0]={...d.inputs.sources[0],sha256:hash('substituted original')};}],
 ['different project',d=>{d.writer.projectId=id(99);}],
 ['stale revision',d=>{d.request.outlineVersion++;}],
 ['new or different target page',d=>{d.request.itemId='outline-08-1-item-2';}],
 ['proof not on latest parent',d=>{d.latest.sourceDraftId=id(99);}],
 ['parallel generation excluded',d=>{d.request.generatePresentation=true;}],
 ['stale archived instruction bytes',d=>{d.task.payload.pendingSources[1].sha256=hash('wrong');}],
 ['different live authored text',d=>{d.inputs.sources[1].text='another text';}],
 ['existing adopted instruction',d=>d.snapshot.sources.push(d.inputs.sources[1])],
 ['do not reuse a failed task',d=>{d.writer.status='failed';}],
 ['no transitive chain until explicitly proven',d=>{d.task.payload.discussionJobId=id(99);}],
])test('fails closed: '+label,()=>{const d=fixture();mutation(d);assert.equal(run(d),null);});
