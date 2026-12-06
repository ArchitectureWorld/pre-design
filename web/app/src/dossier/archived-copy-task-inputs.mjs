import {isDeepStrictEqual} from 'node:util'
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
export function proveArchiveCopyTaskInputs({projectId,request,active,completedDocument,latest,prior,base,archiveJob,priorFrozen,archiveFrozen,snapshot,inputs}){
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
  if(active.projectId!==projectId||active.kind!=='workflow'||(!['queued','running'].includes(active.status)&&!(active.status==='completed'&&completedDocument?.sourceDraftId===latest.id&&active.result?.workflowDraftId===completedDocument.id&&completedDocument.jobId===active.id&&completedDocument.changedItemId===request.itemId))||
     active.payload.copyOnlyRevision!==true||['baseDraftId','blockId','itemId','text'].some(k=>active.payload[k]!==request[k])||
     snapshot.sources.some(s=>s.sourceId===key)||!isInstruction(one(inputs.sources,key),{jobId:active.id,payload:active.payload},true))return null
  ids.push(key)
 }
 if(inputFingerprint({...inputs,sources:inputs.sources.filter(x=>!ids.includes(x.sourceId))})!==snapshot.inputHash)return null
 return {draftId:latest.id,scopeSnapshot:snapshot.snapshotHash,archiveJobId:archive.jobId,priorWriterJobId:prior.jobId,
  originalInputHash:snapshot.inputHash,archiveCopyDigest:grant.documentDigest,blockId:request.blockId,itemId:request.itemId}
}


// A single correction to a completed, frozen copy-only operation can use the
// same evidentiary boundary. The earlier result is not a research source.
export function proveArchiveCopySuccessor({projectId,request,active,newer,older,prior,base,archiveJob,priorFrozen,archiveFrozen,completedFrozen,snapshot,inputs,allowFailedArchive=false}){
 const a=newer?.document,b=older?.document,j=newer?.payload
 if(!a||!b||!j||![newer,older].every(x=>x.projectId===projectId&&x.jobKind==='workflow'&&x.jobStatus==='completed'&&
    x.document.id===x.id&&x.document.version===x.version&&x.document.jobId===x.jobId)||
    !noResearch(j)||!noResearch(request)||request.copyOnlyRevision!==true||j.copyOnlyRevision!==true||
    a.sourceDraftId!==b.id||j.baseDraftId!==b.id||a.version!==b.version+1||
    request.baseDraftId!==a.id||request.blockId!==j.blockId||request.itemId!==j.itemId||
    a.changedBlockId!==j.blockId||a.changedItemId!==j.itemId||request.outlineVersion!==a.outlineVersion||
    request.outlineInputHash!==a.inputHash||request.baseRevision!==j.baseRevision||
    typeof request.text!=='string'||!request.text.trim()||
    !sameExcept(a,b,['id','version','jobId','createdAt','sourceDraftId','changedBlockId','changedItemId','blocks'])||
    !Array.isArray(a.blocks)||!Array.isArray(b.blocks)||a.blocks.length!==b.blocks.length)return null
 for(const [i,oldBlock] of b.blocks.entries()){
  const current=a.blocks[i]
  if(current.id!==oldBlock.id)return null
  if(oldBlock.id!==j.blockId){if(!isDeepStrictEqual(current,oldBlock))return null;continue}
  if(!sameExcept(current,oldBlock,['items'])||current.items?.length!==oldBlock.items?.length||
     !current.items?.some(item=>item.id===j.itemId))return null
  for(const [n,item] of oldBlock.items.entries()){
   const x=current.items[n]
   if(x.id!==item.id)return null
   if(item.id===j.itemId){if(!sameExcept(item,x,['title','paragraphs','points']))return null}
   else if(!isDeepStrictEqual(item,x))return null
  }
 }
 if(newer.result?.workflowDraftId!==a.id||!correctFrozen(completedFrozen,{jobId:newer.jobId,payload:j},snapshot)||
    !completedFrozen.archivedWritingSource||completedFrozen.discussionJobId)return null
 let filtered=inputs
 if(active){
  const key='job:'+active.id
  if(active.kind!=='workflow'||active.projectId!==projectId||(!['queued','running'].includes(active.status)&&!(allowFailedArchive&&active.status==='failed'&&active.error==='模型未返回有效的阶段稿结构；原稿保留，请重试。'))||
     active.payload?.copyOnlyRevision!==true||['baseDraftId','blockId','itemId','text'].some(k=>active.payload[k]!==request[k])||
     snapshot.sources.some(x=>x.sourceId===key)||!isInstruction(one(inputs.sources,key),{jobId:active.id,payload:active.payload},true))return null
  filtered={...inputs,sources:inputs.sources.filter(x=>x.sourceId!==key)}
 }
 const oldProof=proveArchiveCopyTaskInputs({projectId,request:j,
  active:{id:newer.jobId,projectId,kind:'workflow',status:'completed',payload:j,result:newer.result},completedDocument:a,
  latest:older,prior,base,archiveJob,priorFrozen,archiveFrozen,snapshot,inputs:filtered})
 if(!oldProof||!isDeepStrictEqual(oldProof,completedFrozen.archivedWritingSource))return null
 return {...oldProof,draftId:a.id,correctedJobId:newer.jobId,baseArchiveDraftId:b.id}
}
function sameExcept(a,b,skip){
 const omit=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!skip.includes(k)))
 return isDeepStrictEqual(omit(a),omit(b))
}
