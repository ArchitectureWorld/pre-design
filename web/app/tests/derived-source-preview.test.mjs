import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deriveSourceOnlyPreview as derive,applyDerivedPreview as apply} from '../src/derived-source-preview.mjs';
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
function fixture(){
 const projectId=id(99),blockId='outline-08-1',itemId=blockId+'-item-1',target={blockId,itemId};
 const refs=[{quote:'公告仅证明历史道路维修'}],finding=[{kind:'fact'}],hash='a'.repeat(64);
 const d=(n,s)=>({formatVersion:2,outlineVersion:1,inputHash:'input',id:id(n),version:n,jobId:id(n+10),
   ...(n>1?{sourceDraftId:id(n-1),changedBlockId:blockId,changedItemId:itemId}:{sourceOnlyResearchJobId:id(55)}),
   evidence:structuredClone(refs),research:{reviewStatus:'approved',jobId:id(55),findings:structuredClone(finding),...(n>1?{writingOnlyRevision:true}:{})},
   blocks:[{id:blockId,sectionText:'本节冻结正文',items:[{id:itemId,title:'方案判断',paragraphs:[s],points:[],evidenceIndexes:[0]},{id:blockId+'-item-2',title:'相邻页'}]}]});
 const row=(n,s)=>({projectId,id:id(n),version:n,jobId:id(n+10),jobStatus:'completed',jobKind:'workflow',payload:{...target},document:d(n,s)});
 const current=row(3,'第三稿'),prior=row(2,'第二稿'),base=row(1,'第一稿');
 const archiveJob={projectId,id:id(14),status:'failed',kind:'workflow',payload:{...target,baseDraftId:prior.id,outlineVersion:1}};
 current.payload.archivedCarry={mode:'formal-focus',sourceJobId:archiveJob.id,responseHash:hash};
 current.result={modelCalls:0,archiveResponseHash:hash,archivedCarrySourceJobId:archiveJob.id};
 return {projectId,current,prior,base,archiveJob};
}
test('derives review preview without touching persisted draft',()=>{
 const f=fixture(),g=derive(f),d=f.current.document;
 assert.equal(g.draftId,d.id);assert.equal(apply(d,g).sourceOnlyResearchJobId,f.base.document.research.jobId);
 assert.equal(d.sourceOnlyResearchJobId,undefined);
 assert.equal(apply({...d,stale:true},g).sourceOnlyResearchJobId,undefined);
});
for(const [why,edit] of [
 ['foreign archive',f=>f.archiveJob.projectId=id(98)],
 ['new evidence',f=>f.current.document.evidence.push({quote:'西侧变动'})],
 ['different page reference',f=>f.current.document.blocks[0].items[0].evidenceIndexes=[1]],
 ['neighbor edit',f=>f.current.document.blocks[0].items[1].title='另一页'],
 ['new media',f=>f.current.document.blocks[0].items[0].figure={}],
 ['changed stage scope',f=>f.archiveJob.payload.itemId='wrong'],
 ['unreviewed ancestor',f=>f.base.document.research.reviewStatus='draft'],
 ['replay response not matched',f=>f.current.result.archiveResponseHash='b'.repeat(64)],
 ['no published source origin',f=>delete f.base.document.sourceOnlyResearchJobId]
])test('rejects '+why,()=>{const f=fixture();edit(f);assert.equal(derive(f),null)});
