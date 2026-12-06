import {createHash} from 'node:crypto';
export const expected='f421fd546ef400b4d11da65fcf7d87f06b56febcaf5dbda21e9b6f0f3f5cd44e';
const insert=String.raw`async function completedScopedWriter(c,p,request,snapshot,inputs,activeJobId){
 if(!request?.baseDraftId||!request?.blockId||!request?.itemId)return null;
 const [proof]=await rows(c,`
 .concat(String.fromCharCode(96),`SELECT d.id AS draft_id,d.version,d.outline_version,d.input_hash,
          d.document->>'sourceDraftId' AS source_draft_id,
          d.document->>'changedBlockId' AS changed_block,
          d.document->>'changedItemId' AS changed_item,
          d.document->'research'->>'writingOnlyRevision' AS writing_only,
          prev.id AS previous_id,prev.version AS previous_version,prev.outline_version AS previous_outline,
          prev.input_hash AS previous_inputs,
          j.id AS job_id,j.kind,j.status,j.payload AS writer_payload,
          t.id AS task_id,t.payload AS archived
   FROM workflow_drafts d
   JOIN workflow_drafts prev ON prev.project_id=d.project_id
    AND prev.id::text=d.document->>'sourceDraftId' AND prev.version=d.version-1
   JOIN jobs j ON j.project_id=d.project_id AND j.id=d.job_id AND j.kind='workflow' AND j.status='completed'
   JOIN pd_dossier_tasks t ON t.project_id=d.project_id AND t.job_id=j.id
   WHERE d.project_id=$1 AND d.id=$2 AND d.version=(SELECT max(r.version) FROM workflow_drafts r WHERE r.project_id=d.project_id)`)
 .concat(String.fromCharCode(96),String.raw`,[p.id,request.baseDraftId]);
 if(!proof)return null;
 let sourceInputs=inputs;
 if(activeJobId){
  const [active]=await rows(c,"SELECT id,status,kind,payload FROM jobs WHERE project_id=$1 AND id=$2",[p.id,activeJobId]);
  if(!active||!['queued','running'].includes(active.status)||active.kind!=='workflow'||
     active.payload.baseDraftId!==request.baseDraftId||active.payload.blockId!==request.blockId||
     active.payload.itemId!==request.itemId||active.payload.text!==request.text)return null;
  const curr=inputs.sources.filter(s=>s.sourceId==='job:'+activeJobId);
  if(curr.length>1||curr.some(s=>s.kind!=='conversation'||s.intent!=='requirement'||s.jobId!==activeJobId||
     s.text!==request.text||s.sha256!==digest(request.text)))return null;
  sourceInputs={...inputs,sources:inputs.sources.filter(s=>s.sourceId!=='job:'+activeJobId)};
 }
 return proveScopedWriter({projectId:p.id,request,snapshot,inputs:sourceInputs,fingerprint:inputFingerprint,
  latest:{id:proof.draft_id,projectId:p.id,version:proof.version,outlineVersion:proof.outline_version,inputHash:proof.input_hash,
    sourceDraftId:proof.source_draft_id,changedBlockId:proof.changed_block,changedItemId:proof.changed_item,writingOnlyRevision:proof.writing_only==='true',jobId:proof.job_id},
  previous:{id:proof.previous_id,projectId:p.id,version:proof.previous_version,outlineVersion:proof.previous_outline,inputHash:proof.previous_inputs},
  writer:{id:proof.job_id,projectId:p.id,status:proof.status,kind:proof.kind,payload:proof.writer_payload},
  task:{id:proof.task_id,projectId:p.id,jobId:proof.job_id,payload:proof.archived}});
}
`);
export function patchStore(source,{exact=true}={}){
 if(exact&&createHash('sha256').update(source).digest('hex')!==expected)throw Error('Live dossier baseline changed.');
 const suffix=' return {snapshot,inputs,discussionJobId,annotationIds,publishedImageSource,stale:taskInputHash(inputs,snapshot,job.id,discussionJobId,annotationIds)!==snapshot.inputHash}';
 const use=String.raw` let publishedWritingSource=null;
 if(job.kind==='workflow'&&!discussionJobId&&taskInputHash(inputs,snapshot,job.id,null,annotationIds)!==snapshot.inputHash){
  const binding=await completedScopedWriter(c,p,job.payload,snapshot,inputs,job.id);
  if(binding&&taskInputHash(inputs,snapshot,job.id,binding.jobId,annotationIds)===snapshot.inputHash){
   discussionJobId=binding.jobId;
   publishedWritingSource=binding;
  }
 }`;
 const edits=[
 ["import {randomUUID} from 'node:crypto';","import {randomUUID} from 'node:crypto';\nimport {proveScopedWriter} from './scoped-writing-continuation.mjs';"],
 ['async function taskDossier(c,p,job){',insert+'\nasync function taskDossier(c,p,job){'],
 [suffix,use+'\n'+suffix.replace('publishedImageSource,stale','publishedImageSource,publishedWritingSource,stale')],
 ['annotationIds=[],publishedImageSource=null){return request(', 'annotationIds=[],publishedImageSource=null,publishedWritingSource=null){return request('],
 ["   if(publishedImageSource)requireThat(discussionJobId",String.raw`   if(publishedWritingSource){
    const [row]=await rows(c,"SELECT payload FROM jobs WHERE project_id=$1 AND id=$2",[p.id,jobId]);
    const now=row&&await completedScopedWriter(c,p,row.payload,snapshot,inputs,jobId);
    requireThat(!publishedImageSource&&discussionJobId===publishedWritingSource.jobId&&now&&digest(now)===digest(publishedWritingSource),'TASK_STALE','同页改稿依据已变化，请刷新版本后重新提交。');
   }
   if(publishedImageSource)requireThat(discussionJobId`],
 ['context.annotationIds,context.publishedImageSource);','context.annotationIds,context.publishedImageSource,context.publishedWritingSource);']
 ];
 for(const [a,b] of edits){if(source.split(a).length!==2||source.includes(b))throw Error('Ambiguous dossier hunk: '+a.slice(0,50));source=source.replace(a,b);}
 return source;
}
