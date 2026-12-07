import {isDeepStrictEqual as same} from 'node:util'
import {createHash} from 'node:crypto'
import {deriveSourceOnlyPreview} from './derived-source-preview.mjs'
import {preservesCopyOnlyPage} from './copy-only-revision.mjs'
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(x)
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/u.test(x)
const lineage=new Set(['id','version','jobId','createdAt','blocks','sourceDraftId','changedBlockId','changedItemId'])
const stable=d=>Object.fromEntries(Object.entries(d).filter(([k])=>!lineage.has(k)))
const digest=d=>createHash('sha256').update(JSON.stringify([d.id,d.version,d.inputHash,d.research?.jobId,d.evidence,d.blocks])).digest('hex')
const normal=x=>x?.copyOnlyRevision===true&&typeof x.text==='string'&&x.text.trim()&&
  !['generatePresentation','publicResearch','policyResearch','automaticPublicResearch','researchMatrix','sectionAgents','imageEdits','allowAssumptions','noteTargets','annotationIds','approvedSourceJobId','sectionRecovery'].some(k=>x[k])
const validRow=(r,p)=>r?.projectId===p&&r.jobKind==='workflow'&&r.jobStatus==='completed'&&r.document?.formatVersion===2&&
  r.id===r.document.id&&r.jobId===r.document.jobId&&r.version===r.document.version
const requestFields=['baseDraftId','baseRevision','outlineVersion','outlineInputHash','blockId','itemId','inputFingerprint','reportSkillHash','carryOutlineEvidence','publicEvidence']
// Only callers with project-scoped persisted rows can supply this proof.
export function copyEnvelopeReceipt(projectId,current,interim,failed){
 if(!uuid(projectId)||![current,interim].every(r=>validRow(r,projectId))||
    !failed||failed.projectId!==projectId||failed.kind!=='workflow'||failed.status!=='failed'||
    failed.error!=='模型未返回有效的阶段稿结构；原稿保留，请重试。')return false
 const a=current.document,b=interim.document,x=current.payload,y=failed.payload,z=interim.payload,sel=x?.archivedCarry,res=current.result
 return x?.text===undefined&&normal({...x,text:y?.text})&&normal(y)&&normal(z)&&!y.archivedCarry&&!z.archivedCarry&&hash(sel?.responseHash)&&sel.mode==='copy-only-envelope'&&
  sel.sourceJobId===failed.id&&res?.archivedCarrySourceJobId===failed.id&&res.archiveResponseHash===sel.responseHash&&res.modelCalls===0&&
  res.workflowDraftId===a.id&&res.workflowVersion===a.version&&Array.isArray(res.archiveEditorialEdits)&&
  (res.archiveEditorialEdits.length===0||same(res.archiveEditorialEdits,['two-candidate-project-subject-v1']))&&
  requestFields.every(k=>same(x[k],y[k]))&&hash(x.outlineInputHash)&&x.outlineInputHash===a.inputHash&&x.outlineVersion===a.outlineVersion&&
  a.sourceDraftId===b.id&&x.baseDraftId===b.id&&a.version===b.version+1&&same(stable(a),stable(b))&&
  !!x.blockId&&x.itemId?.startsWith(x.blockId+'-item-')&&[a,b].every(d=>d.changedBlockId===x.blockId&&d.changedItemId===x.itemId)&&
  z.blockId===x.blockId&&z.itemId===x.itemId
}
function compare(a,b,blockId,itemId,checkQuantities){
 if(!same(stable(a),stable(b))||!Array.isArray(a.blocks)||!Array.isArray(b.blocks)||a.blocks.length!==b.blocks.length)return null
 let result=null
 for(const [i,old] of b.blocks.entries()){
  const next=a.blocks[i];if(old.id!==next?.id)return null
  if(old.id!==blockId){if(!same(old,next))return null;continue}
  const rest=({items,...r})=>r
  if(!same(rest(old),rest(next))||!Array.isArray(old.items)||!Array.isArray(next.items)||old.items.length!==next.items.length)return null
  for(const [j,item] of old.items.entries()){
   const candidate=next.items[j];if(item.id!==candidate?.id)return null
   if(item.id!==itemId){if(!same(item,candidate))return null;continue}
   if(result||same(item,candidate))return null
   const nonCopy=({title,paragraphs,points,...rest})=>rest
   if(!same(nonCopy(item),nonCopy(candidate)))return null
   if(checkQuantities&&!preservesCopyOnlyPage(b,{blocks:[{id:blockId,items:[candidate]}]},blockId,itemId))return null
   result={oldItem:item,newItem:candidate}
  }
 }
 return result
}
export function deriveRecoveredCopyPreview({projectId,current,interim,published,prior,base,archiveJob,failed}){
 if(!copyEnvelopeReceipt(projectId,current,interim,failed)||!validRow(published,projectId))return null
 const grant=deriveSourceOnlyPreview({projectId,current:published,prior,base,archiveJob})
 if(!grant)return null
 const a=current.document,b=interim.document,d=published.document,{changedBlockId:blockId,changedItemId:itemId}=a;
 // The intermediate copy may contain the error being recovered. Bind its exact
 // receipt and structure, but preserve quantities and qualifications against
 // the verified published source below, never against that intermediate error.
 if(b.sourceDraftId!==d.id||interim.payload.baseDraftId!==d.id||b.version!==d.version+1||a.research?.jobId!==grant.researchJobId||
    !compare(b,d,blockId,itemId,false)||!compare(a,b,blockId,itemId,false))return null
 const changed=compare(a,d,blockId,itemId,true);if(!changed)return null
 return {draftId:a.id,researchJobId:grant.researchJobId,documentDigest:digest(a),copyEnvelopeProof:{sourceJobId:failed.id,draftId:a.id},
  copyOnlyProof:{previousDraftId:d.id,directSourceDraftId:b.id,blockId,itemId,...changed}}
}
