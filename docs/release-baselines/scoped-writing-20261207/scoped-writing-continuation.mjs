import {createHash} from 'node:crypto';

const id=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
const nonempty=v=>typeof v==='string'&&v.trim().length>0;
const sameTarget=(payload,blockId,itemId)=>payload?.blockId===blockId&&payload.itemId===itemId;
const copyOnly=payload=>!!payload && !['generatePresentation','annotationIds','noteTargets','allowAssumptions','scopeFormatRetry','approvedSourceJobId','sectionRecovery','publishedReview','archivedCarry','sitePlan','researchMatrix','sectionAgents','resumeReportJobId','imageEdits','publicResearch','policyResearch'].some(key=>Boolean(payload[key]));

// Consumes server-selected rows, not identity claims supplied by the requested job.
// Even a valid grant only marks an exact earlier instruction as task-local. Callers
// still compare the entire native inputs fingerprint, including all real materials.
export function proveScopedWriter({projectId,request,latest,previous,writer,task,snapshot,inputs,fingerprint}){
 if(![projectId,latest?.id,previous?.id,writer?.id,task?.id].every(id)||
    ![sha(snapshot?.inputHash),sha(snapshot?.snapshotHash),sha(latest?.inputHash)].every(Boolean)||
    typeof fingerprint!=='function'||!Array.isArray(inputs?.sources)||!Array.isArray(snapshot?.sources))return null;
 const blockId=request?.blockId,itemId=request?.itemId;
 if(!nonempty(blockId)||!nonempty(itemId)||!itemId.startsWith(blockId+'-item-')||!copyOnly(request)||!nonempty(request.text)||
    latest.projectId!==projectId||previous.projectId!==projectId||writer.projectId!==projectId||task.projectId!==projectId||snapshot.projectId!==projectId||inputs.projectId!==projectId||
    latest.id!==request.baseDraftId||latest.version!==previous.version+1||latest.outlineVersion!==request.outlineVersion||
    latest.outlineVersion!==previous.outlineVersion||latest.inputHash!==previous.inputHash||
    latest.sourceDraftId!==previous.id||latest.changedBlockId!==blockId||latest.changedItemId!==itemId||
    latest.writingOnlyRevision!==true||latest.jobId!==writer.id||writer.status!=='completed'||writer.kind!=='workflow'||
    !copyOnly(writer.payload)||!sameTarget(writer.payload,blockId,itemId)||writer.payload.baseDraftId!==previous.id||
    writer.payload.outlineVersion!==latest.outlineVersion||!nonempty(writer.payload.text)||task.jobId!==writer.id)return null;
 const archived=task.payload,sourceId='job:'+writer.id;
 if(!archived||archived.sourceTaskId||archived.sourceJobId||archived.discussionJobId||
    archived.projectId!==projectId||archived.taskId!==task.id||archived.snapshotHash!==snapshot.snapshotHash||
    archived.inputHash!==snapshot.inputHash||archived.taskInstructionSourceId!==sourceId||
    snapshot.sources.some(s=>s.sourceId===sourceId))return null;
 const stored=archived.pendingSources?.filter(s=>s.sourceId===sourceId)??[];
 const current=inputs.sources.filter(s=>s.sourceId===sourceId);
 const proof=hash(writer.payload.text);
 if(stored.length!==1||current.length!==1||[stored[0],current[0]].some(s=>s.jobId!==writer.id||s.kind!=='conversation'||s.intent!=='requirement'||s.sha256!==proof)||current[0].text!==writer.payload.text)return null;
 const remaining=inputs.sources.filter(s=>s.sourceId!==sourceId);
 if(fingerprint({...inputs,sources:remaining})!==snapshot.inputHash)return null;
 return {jobId:writer.id,draftId:latest.id,blockId,itemId,snapshotHash:snapshot.snapshotHash,sourceHash:proof};
}
