import assert from 'node:assert/strict'
import {test} from 'node:test'
import {copyEnvelopeReceipt,deriveRecoveredCopyPreview} from '../src/recovered-copy-preview.mjs'
const u=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0'), projectId=u(1), root=u(2), scope='a'.repeat(64)
const row=(v,prev,title1,title2,changed,carry)=>{
 const id=u(v+5),jobId=u(v+15), itemId=changed&&'chapter-item-'+changed;
 const payload={baseDraftId:prev?.id,outlineInputHash:scope,outlineVersion:2,baseRevision:4,text:'Clarify the recommendations',blockId:'chapter',itemId,copyOnlyRevision:v>=4,...(carry?{archivedCarry:carry}:{})}
 const document={id,jobId,version:v,formatVersion:2,outlineVersion:2,inputHash:scope,evidence:[{kind:'original'}],
   research:{jobId:root,reviewStatus:'approved',findings:[{}],...(v>1?{writingOnlyRevision:true}:{})},
   ...(v===1?{sourceOnlyResearchJobId:root}:{sourceDraftId:prev.id,changedBlockId:'chapter',changedItemId:itemId}),
   blocks:[{id:'chapter',items:[{id:'chapter-item-1',title:title1,evidenceIndexes:[0]},{id:'chapter-item-2',title:title2,evidenceIndexes:[0]}]}]}
 const result={workflowDraftId:id,workflowVersion:v,...(carry?{modelCalls:0,archiveResponseHash:carry.responseHash,archivedCarrySourceJobId:carry.sourceJobId,archiveEditorialEdits:[]}:{})}
 return {id,jobId,version:v,projectId,jobKind:'workflow',jobStatus:'completed',document,payload,result};
};
const carry=(mode,id)=>({mode,sourceJobId:u(id),responseHash:scope});
const base=row(1,null,'Overall','Two places first'),prior=row(2,base,'Overall clarified','Two places first',1);
const published=row(3,prior,'Overall plan','Two places first',1,carry('formal-focus',21));
const interim=row(4,published,'Overall plan','Hold for 30 days',2),current=row(5,interim,'Overall plan','Prepare both; confirm eligibility',2,carry('copy-only-envelope',22));
const original=(id,payload)=>({projectId,id:u(id),kind:'workflow',status:'failed',error:'模型未返回有效的阶段稿结构；原稿保留，请重试。',payload});
const archiveJob=original(21,{blockId:'chapter',itemId:'chapter-item-1',outlineVersion:2,baseDraftId:prior.id});
const {archivedCarry,...originalRequest}=current.payload,failed=original(22,originalRequest);
delete current.payload.text;
const seed={projectId,current,interim,published,prior,base,archiveJob,failed};
test('verified zero-model receipt binds exact current target to last published visual base',()=>{
 assert.ok(copyEnvelopeReceipt(projectId,current,interim,failed));
 const g=deriveRecoveredCopyPreview(seed);assert.ok(g);
 assert.equal(g.draftId,current.id);assert.equal(g.copyOnlyProof.previousDraftId,published.id);
 assert.equal(g.copyOnlyProof.directSourceDraftId,interim.id);
 assert.equal(g.copyOnlyProof.newItem.title,current.document.blocks[0].items[1].title);
});
test('recovery restores the published qualification instead of preserving an interim assertion',()=>{
 const s=structuredClone(seed);
 for(const stage of [s.base,s.prior,s.published,s.current])stage.document.blocks[0].items[1].paragraphs=['River access is unverified.'];
 s.interim.document.blocks[0].items[1].paragraphs=['River access is approved.'];
 assert.ok(copyEnvelopeReceipt(projectId,s.current,s.interim,s.failed));
 const grant=deriveRecoveredCopyPreview(s);assert.ok(grant);
 assert.deepEqual(grant.copyOnlyProof.newItem.paragraphs,s.published.document.blocks[0].items[1].paragraphs);
});
test('a number shared with an interim draft is not authority to add it to the published copy',()=>{
 const s=structuredClone(seed);
 s.interim.document.blocks[0].items[1].title='Hold for 30 days; Draft wording';
 s.current.document.blocks[0].items[1].title='Hold for 30 days; Revised wording';
 assert.ok(copyEnvelopeReceipt(projectId,s.current,s.interim,s.failed));
 assert.equal(deriveRecoveredCopyPreview(s),null);
});
test('an interim permission cannot become a published qualification through archive recovery',()=>{
 const s=structuredClone(seed);
 s.interim.document.blocks[0].items[1].title='Draft wording';
 s.current.document.blocks[0].items[1].title='Revised wording';
 for(const stage of [s.interim,s.current])stage.document.blocks[0].items[1].paragraphs=['River access is approved.'];
 assert.ok(copyEnvelopeReceipt(projectId,s.current,s.interim,s.failed));
 assert.equal(deriveRecoveredCopyPreview(s),null);
});
for(const [name,change] of [
 ['cross-project archive',s=>s.failed.projectId=u(77)],
 ['non-designated failure',s=>s.failed.error='timed out'],
 ['response digest',s=>s.current.result.archiveResponseHash='b'.repeat(64)],
 ['extra model call',s=>s.current.result.modelCalls=1],
 ['authored recovery instructions',s=>s.current.payload.text='Other'],
 ['missing original instruction',s=>delete s.failed.payload.text],
 ['different result draft',s=>s.current.result.workflowDraftId=u(77)],
 ['skipped parent',s=>s.interim.document.sourceDraftId=s.prior.id],
 ['unrecognized edit',s=>s.current.result.archiveEditorialEdits=['rewrite']],
 ['changed evidence index',s=>s.current.document.blocks[0].items[1].evidenceIndexes=[]],
 ['changed earlier item',s=>s.interim.document.blocks[0].items[0].title='Bad'],
 ['published-incompatible fact',s=>s.current.document.blocks[0].items[1].title='Hold 30 days; conditional'],
 ['different scope',s=>s.current.document.outlineVersion++],
 ['interim graphics changed',s=>s.interim.document.blocks[0].items[1].chart={type:'bar'}],
 ['interim original changed',s=>s.interim.document.evidence=[]],
])test('rejects '+name,()=>{const s=structuredClone(seed);change(s);assert.equal(deriveRecoveredCopyPreview(s),null)});
