import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';

const id=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
const nonempty=v=>typeof v==='string'&&v.trim().length>0;
const sameTarget=(payload,blockId,itemId)=>payload?.blockId===blockId&&payload.itemId===itemId;
const copyOnly=payload=>!!payload && !['generatePresentation','annotationIds','noteTargets','allowAssumptions','scopeFormatRetry','approvedSourceJobId','sectionRecovery','publishedReview','archivedCarry','sitePlan','researchMatrix','sectionAgents','resumeReportJobId','imageEdits','publicResearch','policyResearch'].some(key=>Boolean(payload[key]));
const reviewedPartial=research=>research?.reviewStatus==='approved'&&research.researchContinuationVersion===1&&
 research.completion==='partial'&&id(research.jobId)&&Array.isArray(research.findings)&&research.findings.length>0&&
 Array.isArray(research.deferredTasks)&&research.deferredTasks.length>0;
const researchBasis=research=>Object.fromEntries(Object.entries(research??{}).filter(([key])=>key!=='writingOnlyRevision'));

// A frozen receipt only excludes the exact earlier instruction bytes it proved.
// New files, supplements and unrelated instructions remain in the full fingerprint.
export function scopedWriterInstructionIds(binding,inputs,snapshot){
 if(!binding||binding.snapshotHash!==snapshot?.snapshotHash||!id(binding.jobId)||!sha(binding.sourceHash)||
    !Array.isArray(inputs?.sources)||!Array.isArray(snapshot?.sources))return null;
 const instructions=binding.instructions??[{jobId:binding.jobId,sourceHash:binding.sourceHash}];
 if(!Array.isArray(instructions)||!instructions.length||instructions.length>inputs.sources.length||
    instructions[0]?.jobId!==binding.jobId||instructions[0]?.sourceHash!==binding.sourceHash||
    new Set(instructions.map(x=>x?.jobId)).size!==instructions.length)return null;
 for(const instruction of instructions){
  if(!id(instruction?.jobId)||!sha(instruction.sourceHash))return null;
  const sourceId='job:'+instruction.jobId,live=inputs.sources.filter(s=>s.sourceId===sourceId);
  if(snapshot.sources.some(s=>s.sourceId===sourceId)||live.length!==1||live[0].jobId!==instruction.jobId||
     live[0].kind!=='conversation'||live[0].intent!=='requirement'||live[0].sha256!==instruction.sourceHash||
     typeof live[0].text!=='string'||hash(live[0].text)!==instruction.sourceHash)return null;
 }
 return instructions.map(x=>x.jobId);
}

// Consumes server-selected rows, not identity claims supplied by the requested job.
// Even a valid grant only marks an exact earlier instruction as task-local. Callers
// still compare the entire native inputs fingerprint, including all real materials.
export function proveScopedWriter({projectId,request,latest,previous,writer,task,snapshot,inputs,fingerprint,previousWriter=null}){
 if(![projectId,latest?.id,previous?.id,writer?.id,task?.id].every(id)||
    ![sha(snapshot?.inputHash),sha(snapshot?.snapshotHash),sha(latest?.inputHash)].every(Boolean)||
    typeof fingerprint!=='function'||!Array.isArray(inputs?.sources)||!Array.isArray(snapshot?.sources))return null;
 const blockId=latest?.changedBlockId,itemId=latest?.changedItemId;
 const samePage=blockId===request?.blockId&&itemId===request?.itemId;
 const finished=writer?.status==='completed'||writer?.status==='partial'&&request?.copyOnlyRevision===true&&
  writer.payload?.copyOnlyRevision===true&&reviewedPartial(latest?.research)&&reviewedPartial(previous?.research)&&
  same(researchBasis(latest.research),researchBasis(previous.research));
 if(!nonempty(blockId)||!nonempty(itemId)||!itemId.startsWith(blockId+'-item-')||
    !nonempty(request?.blockId)||!nonempty(request?.itemId)||!request.itemId.startsWith(request.blockId+'-item-')||
    (!samePage&&(request.copyOnlyRevision!==true||writer.payload?.copyOnlyRevision!==true))||!copyOnly(request)||!nonempty(request.text)||
    latest.projectId!==projectId||previous.projectId!==projectId||writer.projectId!==projectId||task.projectId!==projectId||snapshot.projectId!==projectId||inputs.projectId!==projectId||
    latest.id!==request.baseDraftId||latest.version!==previous.version+1||latest.outlineVersion!==request.outlineVersion||
    latest.outlineVersion!==previous.outlineVersion||latest.inputHash!==previous.inputHash||
    latest.sourceDraftId!==previous.id||
    latest.writingOnlyRevision!==true||latest.jobId!==writer.id||!finished||writer.kind!=='workflow'||
    !copyOnly(writer.payload)||!sameTarget(writer.payload,blockId,itemId)||writer.payload.baseDraftId!==previous.id||
    writer.payload.outlineVersion!==latest.outlineVersion||!nonempty(writer.payload.text)||task.jobId!==writer.id)return null;
 const archived=task.payload,sourceId='job:'+writer.id;
 if(!archived||archived.sourceTaskId||archived.sourceJobId||
    archived.projectId!==projectId||archived.taskId!==task.id||archived.snapshotHash!==snapshot.snapshotHash||
    archived.inputHash!==snapshot.inputHash||archived.taskInstructionSourceId!==sourceId||
    snapshot.sources.some(s=>s.sourceId===sourceId))return null;
 const earlierIds=previousWriter?scopedWriterInstructionIds(previousWriter,inputs,snapshot):[];
 if(!earlierIds||previousWriter&&(previousWriter.draftId!==previous.id||archived.discussionJobId!==previousWriter.jobId||
    archived.publishedWritingSource&&!same(archived.publishedWritingSource,previousWriter))||
    !previousWriter&&(archived.discussionJobId||archived.publishedWritingSource))return null;
 const earlier=previousWriter?.instructions??(previousWriter?[{jobId:previousWriter.jobId,sourceHash:previousWriter.sourceHash}]:[]);
 for(const instruction of earlier){
  const stored=archived.pendingSources?.filter(s=>s.sourceId==='job:'+instruction.jobId)??[];
  if(stored.length!==1||stored[0].jobId!==instruction.jobId||stored[0].kind!=='conversation'||
     stored[0].intent!=='requirement'||stored[0].sha256!==instruction.sourceHash)return null;
 }
 const stored=archived.pendingSources?.filter(s=>s.sourceId===sourceId)??[];
 const current=inputs.sources.filter(s=>s.sourceId===sourceId);
 const proof=hash(writer.payload.text);
 if(stored.length!==1||current.length!==1||[stored[0],current[0]].some(s=>s.jobId!==writer.id||s.kind!=='conversation'||s.intent!=='requirement'||s.sha256!==proof)||current[0].text!==writer.payload.text)return null;
 if(earlierIds.includes(writer.id))return null;
 const instructionIds=new Set([sourceId,...earlierIds.map(jobId=>'job:'+jobId)]);
 const remaining=inputs.sources.filter(s=>!instructionIds.has(s.sourceId));
 if(fingerprint({...inputs,sources:remaining})!==snapshot.inputHash)return null;
 return {jobId:writer.id,draftId:latest.id,blockId,itemId,snapshotHash:snapshot.snapshotHash,sourceHash:proof,
  instructions:[{jobId:writer.id,sourceHash:proof},...earlier]};
}
