import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {applyOriginalPhotoMatch, prepareOriginalPhotoMatch} from './source-only-photo-match.mjs'

const hex=/^[0-9a-f]{64}$/u
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const json=value=>JSON.stringify(value,(_key,part)=>part&&typeof part==='object'&&!Array.isArray(part)
 ?Object.fromEntries(Object.keys(part).sort().map(key=>[key,part[key]])):part)
const digest=value=>createHash('sha256').update(json(value)).digest('hex')
const single=items=>items.length===1?items[0]:null

// All records passed here must be loaded server-side. This proof binds bytes and versions;
// it does not grant project access, certify the current source, or authenticate a job record.
export function preparePhotoOnlyPreview({projectId,draft,visual,binding,targetPageId,asset,approvedTaskIds}){
 if(!uuid.test(projectId)||!uuid.test(draft?.id)||!uuid.test(visual?.id)||!uuid.test(draft?.sourceOnlyResearchJobId)||
    draft.stale||draft.formatVersion!==2||visual.stale||visual.reviewPreview!==true||visual.draftId!==draft.id||
    visual.layoutBindingRevision!==0||binding?.revision!==0||binding.draftId!==null||
    binding.global||Object.keys(binding.local??{}).length||Object.keys(binding.manual??{}).length||
    !hex.test(draft.inputHash)||!Array.isArray(visual.pages)||!Array.isArray(draft.blocks)||
    approvedTaskIds?.constructor!==Set||
    asset?.projectId!==projectId||asset.contentStatus!=='metadata-only'||!uuid.test(asset.materialId)||
    !hex.test(asset.sha256)||!Number.isSafeInteger(asset.bytes)||asset.bytes<=0||
    !Number.isSafeInteger(asset.width)||asset.width<=0||!Number.isSafeInteger(asset.height)||asset.height<=0)return null
 const page=single(visual.pages.filter(row=>row.id===targetPageId))
 if(!page||!approvedTaskIds.has(page.blockId)||page.finalVisual!==true||
    page.nativeAssets?.generated||page.nativeAssets?.webImages)return null
 const block=single(draft.blocks.filter(row=>row.id===page.blockId))
 if(!Array.isArray(block?.items))return null
 const index=block.items.findIndex((item,i)=>page.itemId===block.id+'-item-'+(i+1)&&isDeepStrictEqual(item,page.item))
 if(index<0)return null
 const figures=item=>[item?.figure,...(item?.figures??[])]
 if(draft.blocks.some(row=>row.items?.some(item=>figures(item).some(figure=>figure?.materialId===asset.materialId)))||
    visual.pages.some(row=>figures(row.item).some(figure=>figure?.materialId===asset.materialId)))return null
 const only={...block,items:[block.items[index]]}
 // Reuse the existing eligibility, prompt and exact-copy-anchor rules for this one page.
 const plan=prepareOriginalPhotoMatch(json({blocks:[only]}),[asset],new Set([block.id]))
 if(!plan||plan.pages.length!==1)return null
 const bindingProof={projectId,draftId:draft.id,visualId:visual.id,sourceResearchId:draft.sourceOnlyResearchJobId,
    inputHash:draft.inputHash,expectedBindingRevision:binding.revision,targetPageId,
    oldPageDigest:digest(page),oldOrderDigest:digest(visual.pages.map(row=>row.id)),
    exactAsset:{id:asset.materialId,sha256:asset.sha256,bytes:asset.bytes,width:asset.width,height:asset.height}}
 return {scopeHash:digest(bindingProof),bindingProof,plan,page}
}

// Invoke only with the project's separately retrieved, terminal native DSH job, never
// a client-supplied match. The caller must recompute freshPlan before opening a revision.
export function applyPhotoOnlyPreview(freshPlan,receipt){
 if(!freshPlan||receipt?.kind!=='source-photo-review'||receipt.status!=='completed'||
    !uuid.test(receipt.id)||receipt.scopeHash!==freshPlan.scopeHash||
    receipt.projectId!==freshPlan.bindingProof.projectId||
    !isDeepStrictEqual(receipt.inputAsset,freshPlan.bindingProof.exactAsset))return null
 let matched
 try{matched=applyOriginalPhotoMatch(freshPlan.plan,receipt.response)}catch{return null}
 if(!matched)return null
 const old=freshPlan.page.item, item=matched.page.item
 const {figure,pageIntent,presentation,...copy}=item
 const {pageIntent:oldIntent,presentation:_oldPresentation,...oldCopy}=old
 if(!isDeepStrictEqual(copy,oldCopy)||!isDeepStrictEqual(pageIntent,{...oldIntent,visualPriority:'balanced'}))return null
 return {targetPageId:freshPlan.page.id,item:{...old,figure,pageIntent,presentation},
    expectedScopeHash:freshPlan.scopeHash,reviewJobId:receipt.id}
}

// Verify after rendering and before a visible revision is persisted. The browser
// fit check is separate; evidence for an image's visibility is not a boolean here.
export function photoOnlyRenderPreservesContent({previousPages,nextPages,change,bindingProof}){
 if(!change||!bindingProof?.exactAsset||change.expectedScopeHash!==digest(bindingProof)||previousPages?.length!==nextPages?.length||
    !Array.isArray(previousPages)||!Array.isArray(nextPages)||
    digest(previousPages.map(row=>row.id))!==bindingProof.oldOrderDigest)return false
 const id=change.targetPageId
 if(id!==bindingProof.targetPageId)return false
 let found=0
 for(let i=0;i<previousPages.length;i++){
  const previous=previousPages[i],next=nextPages[i]
  if(previous.id!==next?.id)return false
  if(previous.id!==id){
   if(!isDeepStrictEqual(previous,next))return false
   continue
  }
  found++
  if(digest(previous)!==bindingProof.oldPageDigest||
     ['itemId','blockId','chapterId','number','itemCount','finalVisual','chapterTitle','sectionTitle','hierarchyNumber','hierarchyChapterNumber']
      .some(key=>!isDeepStrictEqual(previous[key],next[key]))||
     !isDeepStrictEqual(next.item,change.item))return false
  const expected=bindingProof.exactAsset
  const actual=single(next.nativeAssets?.images??[])
  if(!actual||actual.materialId!==expected.id||actual.source!=='project'||actual.sourceHash!==expected.sha256||
    actual.provenance?.source!=='project'||actual.provenance?.materialId!==expected.id||
    actual.provenance?.sourceHash!==expected.sha256||!next.nativeLayout)return false
 }
 return found===1
}
