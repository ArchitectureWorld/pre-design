import {createHash} from 'node:crypto'
import {deriveSourceOnlyPreview} from '../derived-source-preview.mjs'
import {inputFingerprint} from './contract.mjs'
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/u.test(s)
const sha=s=>createHash('sha256').update(s,'utf8').digest('hex')
const noResearch=x=>!['generatePresentation','researchMatrix','sectionAgents','publicResearch','policyResearch','automaticPublicResearch','imageEdits','archivedCarry','annotationIds','noteTargets','allowAssumptions','sitePlan','approvedSourceJobId','sectionRecovery'].some(k=>Boolean(x?.[k]))
const isInstruction=(s,j,textRequired=false)=>s?.sourceId==='job:'+j.jobId&&s.jobId===j.jobId&&s.kind==='conversation'&&s.intent==='requirement'&&s.sha256===sha(j.payload.text)&&(!textRequired||s.text===j.payload.text)
const one=(list,sourceId)=>{const hits=list.filter(s=>s.sourceId===sourceId);return hits.length===1?hits[0]:null}
function correctFrozen(record,j,snapshot){
 return record?.projectId===snapshot.projectId&&record.snapshotHash===snapshot.snapshotHash&&record.inputHash===snapshot.inputHash&&
  record.taskInstructionSourceId==='job:'+j.jobId&&!record.sourceJobId&&!record.sourceTaskId&&Array.isArray(record.pendingSources)&&
  isInstruction(one(record.pendingSources,record.taskInstructionSourceId),j)
}
// A consumed instruction cannot be dropped by resemblance (same words or path).
// The original frozen request, completed archive and snapshot must all agree.
export function proveArchiveCopyTaskInputs({projectId,request,active,latest,prior,base,archiveJob,priorFrozen,archiveFrozen,snapshot,inputs}){
 const grant=deriveSourceOnlyPreview({projectId,current:latest,prior,base,archiveJob})
 if(!grant||snapshot?.projectId!==projectId||inputs?.projectId!==projectId||
    !hash(snapshot.inputHash)||!hash(snapshot.snapshotHash)||!Array.isArray(snapshot.sources)||!Array.isArray(inputs.sources))return null
 if(request?.copyOnlyRevision!==true||!noResearch(request)||request.baseDraftId!==latest.id||
    request.outlineVersion!==latest.document.outlineVersion||request.baseRevision!==latest.payload.baseRevision||
    request.outlineInputHash!==latest.document.inputHash||typeof request.text!=='string'||!request.text.trim()||
    !request.blockId||!request.itemId?.startsWith(request.blockId+'-item-')||
    !latest.document.blocks.find(b=>b.id===request.blockId)?.items?.some(i=>i.id===request.itemId))return null
 const archive={jobId:archiveJob.id,payload:archiveJob.payload},a=archive.payload,b=prior.payload
 if(!noResearch(a)||!noResearch(b)||typeof a?.text!=='string'||!a.text.trim()||typeof b?.text!=='string'||!b.text.trim()||
    !correctFrozen(priorFrozen,prior,snapshot)||!correctFrozen(archiveFrozen,archive,snapshot)||
    priorFrozen.discussionJobId||archiveFrozen.discussionJobId!==prior.jobId||
    !isInstruction(one(archiveFrozen.pendingSources,'job:'+prior.jobId),prior))return null
 const consumed=[prior,archive]
 if(consumed.some(j=>snapshot.sources.some(s=>s.sourceId==='job:'+j.jobId)||
    !isInstruction(one(inputs.sources,'job:'+j.jobId),j,true)))return null
 const ids=consumed.map(j=>'job:'+j.jobId)
 if(active){
  const key='job:'+active.id
  if(active.projectId!==projectId||active.kind!=='workflow'||!['queued','running'].includes(active.status)||
     active.payload.copyOnlyRevision!==true||['baseDraftId','blockId','itemId','text'].some(k=>active.payload[k]!==request[k])||
     snapshot.sources.some(s=>s.sourceId===key)||!isInstruction(one(inputs.sources,key),{jobId:active.id,payload:active.payload},true))return null
  ids.push(key)
 }
 if(inputFingerprint({...inputs,sources:inputs.sources.filter(x=>!ids.includes(x.sourceId))})!==snapshot.inputHash)return null
 return {draftId:latest.id,scopeSnapshot:snapshot.snapshotHash,archiveJobId:archive.jobId,priorWriterJobId:prior.jobId,
  originalInputHash:snapshot.inputHash,archiveCopyDigest:grant.documentDigest,blockId:request.blockId,itemId:request.itemId}
}
