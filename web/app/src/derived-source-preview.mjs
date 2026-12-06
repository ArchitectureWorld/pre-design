import {createHash} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s)
const hash=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
const media=['figure','figures','illustration','illustrations','diagram','chart','timeline','table','textBlocks','caseStudy','pageRole']
const contentOnly=i=>i&&!media.some(k=>i[k]!==undefined)
const changedFields=new Set(['title','paragraphs','points','presentation'])
const pageInvariant=i=>Object.fromEntries(Object.entries(i).filter(([k])=>!changedFields.has(k)))
const evidenceDigest=document=>createHash('sha256').update(JSON.stringify([document.id,document.version,document.inputHash,document.research?.jobId,document.evidence,document.blocks])).digest('hex')
function onlyOneTextPage(previous,draft,blockId,itemId){
 const blocks=draft.blocks,base=previous.blocks
 if(!Array.isArray(blocks)||!Array.isArray(base)||blocks.length!==base.length)return false
 let changes=0
 for(const [n,b] of base.entries()){
  const next=blocks[n]
  if(!b||!next||b.id!==next.id)return false
  if(b.id!==blockId){if(!same(b,next))return false;continue}
  const omit=x=>{const {items,internalNotes,...frozen}=x;return frozen}
  if(!Array.isArray(b.items)||!Array.isArray(next.items)||!same(omit(b),omit(next))||b.items.length!==next.items.length)return false
  for(const [index,item] of b.items.entries()){
   const updated=next.items[index]
   if(item.id!==updated?.id)return false
   if(item.id!==itemId){if(!same(item,updated))return false;continue}
   if(!contentOnly(item)||!contentOnly(updated)||!same(pageInvariant(item),pageInvariant(updated)))return false
   changes++
  }
 }
 return changes===1
}
// Uses verified server database rows fetched in a project-scoped transaction.
// The returned grant affects preview only, and never mutates the saved draft.
export function deriveSourceOnlyPreview({projectId,current,prior,base,archiveJob}){
 if(!uuid(projectId)||![current,prior,base,archiveJob].every(x=>x?.projectId===projectId))return null
 const a=current.document,b=prior.document,c=base.document
 if(![a,b,c].every(x=>x?.formatVersion===2&&x.research?.reviewStatus==='approved'&&Array.isArray(x.evidence)&&x.evidence.length&&x.inputHash===c?.inputHash&&x.outlineVersion===c?.outlineVersion))return null
 if(!uuid(c.sourceOnlyResearchJobId)||c.sourceOnlyResearchJobId!==c.research.jobId||
    ![a,b].every(x=>same(x.evidence,c.evidence)&&x.research.jobId===c.research.jobId&&same(x.research.findings,c.research.findings)&&x.research.writingOnlyRevision===true))return null
 if(a.sourceDraftId!==b.id||b.sourceDraftId!==c.id||a.version!==b.version+1||b.version!==c.version+1||
    [current,prior,base].some((r,i)=>r.jobStatus!=='completed'||r.jobKind!=='workflow'||r.jobId!==[a,b,c][i].jobId||
       r.version!==[a,b,c][i].version||r.id!==[a,b,c][i].id))return null
 const selector=current.payload?.archivedCarry;
 if(selector?.mode!=='formal-focus'||selector.sourceJobId!==archiveJob.id||!hash(selector.responseHash)||
    current.result?.modelCalls!==0||current.result?.archiveResponseHash!==selector.responseHash||
    current.result?.archivedCarrySourceJobId!==archiveJob.id||
    archiveJob.status!=='failed'||archiveJob.kind!=='workflow'||archiveJob.payload?.baseDraftId!==b.id||
    archiveJob.payload?.outlineVersion!==a.outlineVersion)return null
 const bId=a.changedBlockId,iId=a.changedItemId
 if(!bId||!iId||!iId.startsWith(bId+'-item-')||
    ![current.payload,prior.payload,archiveJob.payload].every(x=>x?.itemId===iId&&x.blockId===bId)||
    b.changedBlockId!==bId||b.changedItemId!==iId||!onlyOneTextPage(c,b,bId,iId)||!onlyOneTextPage(b,a,bId,iId))return null
 return {draftId:a.id,researchJobId:c.sourceOnlyResearchJobId,archiveJobId:archiveJob.id,documentDigest:evidenceDigest(a)}
}
export function applyDerivedPreview(draft,grant){
 if(!grant||draft?.id!==grant.draftId||draft.stale||draft.research?.jobId!==grant.researchJobId||evidenceDigest(draft)!==grant.documentDigest)return draft
 return {...draft,sourceOnlyResearchJobId:grant.researchJobId}
}
