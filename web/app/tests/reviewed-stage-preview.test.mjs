import test from 'node:test'
import a from 'node:assert/strict'
import {checkedStagePreview} from '../src/dossier/reviewed-stage-preview.mjs'
const p='p',draft='draft',source='source',old='old',job='job',snap='snapshot';
function fixture(){
 const grant={researchJobId:source,scope:{draftId:old,snapshotHash:snap}}
 const deferredTasks=[{taskId:'b'}]
 const row={projectId:p,id:draft,jobId:job,jobStatus:'partial',version:7,baseVersion:6,outlineVersion:4,inputHash:'outline',
  payload:{reviewedStageInput:grant,baseDraftId:old,approvedSourceJobId:source,outlineVersion:4,outlineInputHash:'outline'},
  result:{workflowDraftId:draft,approvedTaskCount:2,deferredTaskCount:1,researchCompletion:'partial'},
  frozen:{projectId:p,snapshotHash:snap,reviewedStageInput:grant},
  document:{id:draft,jobId:job,formatVersion:2,sourceDraftId:old,sourceOnlyResearchJobId:source,
    research:{jobId:source,completion:'partial',reviewStatus:'approved',deferredTasks},
    blocks:[{id:'a',items:[{}]},{id:'b',items:[]},{id:'c',items:[{}]}]}}
 return {projectId:p,draftId:draft,row,tasks:[{taskId:'a',state:'approved'},{taskId:'b',state:'blocked'},{taskId:'c',state:'approved'}]}
}
test('only immediate archived stage successor with exact complete saved roster can be rendered',()=>a.equal(checkedStagePreview(fixture()),true))
for(const [name,mutation] of Object.entries({
 'cross-project':o=>o.projectId='other',
 'active writer':o=>o.row.jobStatus='running',
 'different result draft':o=>o.row.result.workflowDraftId='other',
 'different source':o=>o.row.document.sourceOnlyResearchJobId='other',
 'intervening draft':o=>o.row.version++,
 'opaque partial approval':o=>o.row.document.research.reviewStatus='unreviewed',
 'dry roster hidden':o=>o.row.document.research.deferredTasks=[],
 'unreviewed task promoted':o=>o.row.document.blocks[1].items=[{}],
 'approved task omitted':o=>o.row.document.blocks.pop(),
 'new extra unbacked section':o=>o.row.document.blocks.push({id:'other',items:[{}]}),
 'unknown task state':o=>o.tasks[2].state='running',
 'frozen receipt diverged':o=>o.row.frozen.reviewedStageInput={...o.row.frozen.reviewedStageInput,researchJobId:'other'}
}))test('reject '+name,()=>{const x=fixture();mutation(x);a.equal(checkedStagePreview(x),false)})

test('a refreshed draft renders against the immediately prior reviewed preview, not the initial copy',()=>{
 const x=fixture(), {row}=x;
 const base={draftId:'00000000-0000-4000-8000-000000000006',visualId:'00000000-0000-4000-8000-000000000007',
  researchJobId:'00000000-0000-4000-8000-000000000008',documentDigest:'1'.repeat(64)}
 const g=row.payload.reviewedStageInput;
 g.base=base;
 row.payload.baseDraftId=row.document.sourceDraftId=base.draftId;
 a.equal(checkedStagePreview(x),true);
 row.document.sourceDraftId=old;
 a.equal(checkedStagePreview(x),false);
})
