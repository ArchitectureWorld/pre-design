import {measuredPreviewClaimFit} from './preview-measured-claims.mjs'
import {fitPlainCopyStack} from './plain-copy-stack.mjs'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {preservesCopyOnlyPage} from './copy-only-revision.mjs'
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(x)
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/u.test(x)
const omit=(obj,keys)=>Object.fromEntries(Object.entries(obj??{}).filter(([k])=>!keys.includes(k)))
const docFields=['id','version','jobId','createdAt','blocks','sourceDraftId','changedBlockId','changedItemId','sourceOnlyResearchJobId','research']
const bodyFields=['title','paragraphs','points']
const previewDigest=d=>createHash('sha256').update(JSON.stringify([d.id,d.version,d.inputHash,d.research?.jobId,d.evidence,d.blocks])).digest('hex')
function itemsEqualApartFromCopy(current,prior,blockId,itemId){
 if(!Array.isArray(current.blocks)||!Array.isArray(prior.blocks)||current.blocks.length!==prior.blocks.length)return false
 let changes=0
 for(const [index,older] of prior.blocks.entries()){
  const block=current.blocks[index]
  if(older.id!==block?.id)return false
  if(older.id!==blockId){if(!same(older,block))return false;continue}
  if(!same(omit(older,['items']),omit(block,['items']))||!Array.isArray(older.items)||!Array.isArray(block.items)||older.items.length!==block.items.length)return false
  for(const [position,item] of older.items.entries()){
   const next=block.items[position]
   if(!next||item.id!==next.id)return false
   if(item.id!==itemId){if(!same(item,next))return false;continue}
   if(!preservesCopyOnlyPage(prior,{blocks:[{id:blockId,items:[next]}]},blockId,itemId)||same(item,next))return false
   changes++
  }
 }
 return changes===1
}
// Query rows must come from the authenticated project's DB, not from the request.
export function deriveStrictCopyPreview({projectId,current,prior,research,frozen}){
 if(!uuid(projectId)||![current,prior,research,frozen].every(x=>x?.projectId===projectId))return null
 const a=current.document,b=prior.document,x=current.payload
 const partial=b?.research?.researchContinuationVersion===1&&b.research.completion==='partial'
 const expectedStatus=partial?'partial':'completed'
 if(partial&&(!Array.isArray(b.research.findings)||!b.research.findings.length||
    !Array.isArray(b.research.deferredTasks)||!b.research.deferredTasks.length||
    research.payload?.researchContinuationVersion!==1))return null
 if(![current,prior].every(r=>r.jobKind==='workflow'&&r.jobStatus===expectedStatus&&r.id===r.document?.id&&r.jobId===r.document?.jobId&&r.version===r.document?.version&&r.document?.formatVersion===2))return null
 if(x?.copyOnlyRevision!==true||x.baseDraftId!==b.id||current.result?.workflowDraftId!==a.id||
    x.generatePresentation||x.publicResearch||x.policyResearch||x.sectionAgents||x.researchMatrix||x.imageEdits||x.archivedCarry||
    !uuid(b.sourceOnlyResearchJobId)||a.sourceOnlyResearchJobId&&a.sourceOnlyResearchJobId!==b.sourceOnlyResearchJobId||
    a.sourceDraftId!==b.id||a.version!==b.version+1||!hash(a.inputHash)||x.outlineInputHash!==a.inputHash||x.outlineVersion!==a.outlineVersion||
    !same(omit(a,docFields),omit(b,docFields))||!Array.isArray(a.evidence)||!a.evidence.length)return null
 if(a.research?.reviewStatus!=='approved'||a.research?.writingOnlyRevision!==true||
    a.research.jobId!==b.sourceOnlyResearchJobId||b.research?.jobId!==research.id||research.id!==b.sourceOnlyResearchJobId||
    !same(omit(a.research,['writingOnlyRevision']),omit(b.research,['writingOnlyRevision']))||
    research.kind!=='workflow'||research.status!==expectedStatus||research.payload?.projectSourceOnly!==true||
    research.payload?.sectionResearchOnly!==true||research.payload?.publicResearch||research.payload?.policyResearch||
    research.payload?.automaticPublicResearch||research.payload?.publicEvidence?.length)return null
 if(!hash(frozen.snapshotHash)||!hash(frozen.inputHash)||frozen.taskInstructionSourceId!=='job:'+current.jobId||
    frozen.sourceTaskId||frozen.recoveryOfJobId)return null
 const {changedBlockId,changedItemId}=a
 if(!changedBlockId||!changedItemId?.startsWith(changedBlockId+'-item-')||x.blockId!==changedBlockId||x.itemId!==changedItemId||
    !itemsEqualApartFromCopy(a,b,changedBlockId,changedItemId))return null
 const get=d=>d.blocks.find(r=>r.id===changedBlockId).items.find(r=>r.id===changedItemId)
 return {draftId:a.id,researchJobId:research.id,documentDigest:previewDigest(a),copyOnlyProof:{
  previousDraftId:b.id,blockId:changedBlockId,itemId:changedItemId,oldItem:get(b),newItem:get(a)
 }}
}
export function rebindStrictCopyPages({source,draft,proof,options,digest}){
 if(!proof||draft.sourceDraftId!==(proof.directSourceDraftId??proof.previousDraftId)||source?.draftId!==proof.previousDraftId||source.reviewPreview!==true||
   source.id!==options.sourceVisualId||source.layoutBindingRevision!==options.bindingRevision||!Array.isArray(source.pages)||
   !same(source.evidence,draft.evidence))return null
 const candidates=source.pages.filter(p=>p.itemId===proof.itemId)
 const page=candidates[0]
 if(candidates.length!==1||page.id!==options.pageId||page.blockId!==proof.blockId||!page.nativeLayout||
    page.contentMappingSource||!same(page.item,proof.oldItem)||digest(page.item)!==options.expectedItemDigest)return null
 const changed={...page,item:Object.fromEntries(Object.entries(page.item).map(([k,v])=>[k,bodyFields.includes(k)?proof.newItem[k]:v]))}
 if(!same(changed.item,proof.newItem))return null
 return source.pages.map(p=>p===page?changed:p)
}
export function preservesStrictCopyPreview(source,pages,proof,options){
 if(!Array.isArray(pages)||source.pages.length!==pages.length)return false
 let changes=0
 for(let i=0;i<pages.length;i++){
  const before=source.pages[i],after=pages[i]
  if(before.id!==after?.id)return false
  if(before.id!==options.pageId){if(!same(before,after))return false;continue}
  if(!same(omit(before,['item']),omit(after,['item']))||!same(after.item,proof.newItem))return false
  changes++
 }
 return changes===1
}


// A bounded, opt-in repair of one overflowing claim slot; nothing touches the
// authored objects, font sizes, total page bounds or the other pages.
export function fitStrictCopyClaim(source,pages,proof,options,error,config){
 if(options.fitMeasuredClaim!==true||!preservesStrictCopyPreview(source,pages,proof,options)||
    error?.code!=='LAYOUT_PAGE_UNFIT'||!error.pageIssues?.length)return null
 const plain=pages.find(p=>p.id===options.pageId)
 const resized=fitPlainCopyStack(plain,error.pageIssues,config)
 if(resized)return pages.map(p=>p===plain?resized:p)
 if(error.pageIssues.length!==1)return null
 const [issue]=error.pageIssues
 if(issue.pageId!==options.pageId||issue.code!=='overflow'||issue.slot!=='claim')return null
 const page=pages.find(p=>p.id===options.pageId),layout=page.nativeLayout
 if(layout.renderer!=='pre-design-native-html-v2.0'||layout.layout?.kind!=='composition'||
    !Number.isFinite(layout.canvas?.height)||layout.canvas.height<500||
    layout.layout.slots?.some(s=>s.id&&s.id!==s.role||s.binding||s.layer!=null&&s.layer!==0))return null
 // Both versions use the same simple, stacked native table geometry here.
 const fixture={...page,nativeLayout:{...layout,renderer:'pre-design-native-html-v1.0',layout:{...layout.layout,kind:'table'}}}
 const adjusted=measuredPreviewClaimFit(fixture,issue,config)
 if(!adjusted)return null
 const slots=adjusted.nativeLayout.layout.slots
 const giveBack=Math.min(12/layout.canvas.height,slots[2].rect.h*.10)
 const balanced=slots.map((s,i)=>i===2?{...s,rect:{...s.rect,h:s.rect.h-giveBack}}:
    i===3?{...s,rect:{...s.rect,y:s.rect.y-giveBack,h:s.rect.h+giveBack}}:s)
 return pages.map(p=>p===page?{...page,nativeLayout:{...layout,layout:{...layout.layout,slots:balanced}}}:p)
}
