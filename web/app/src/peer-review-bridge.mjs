import {isDeepStrictEqual as same} from 'node:util'
// Establishes that a different one-page correction did not touch the audited
// peer. The caller must obtain predecessor from a project-owned verified
// publication receipt, never from a client or the content being reviewed.
export function proveUntouchedPeerReview({old,current,oldVisual,currentVisual,selectedBlockId,selectedPageId,predecessor:p}={}){
 if(!old?.id||!current?.id||old.id===current.id||current.sourceDraftId!==old.id||current.version!==old.version+1||
    !old.inputHash||current.inputHash!==old.inputHash||current.outlineVersion!==old.outlineVersion||
    !old.sourceOnlyResearchJobId||current.sourceOnlyResearchJobId!==old.sourceOnlyResearchJobId||
    !Array.isArray(old.evidence)||!same(old.evidence,current.evidence)||
    p?.kind!=='verified-qualified-refresh'||p.sourceDraftId!==old.id||p.draftId!==current.id||
    !oldVisual?.id||oldVisual.draftId!==old.id||p.sourceVisualId!==oldVisual.id||
    !currentVisual?.id||currentVisual.id===oldVisual.id||currentVisual.draftId!==current.id||p.visualId!==currentVisual.id||
    !selectedBlockId||!selectedPageId||!p.blockId||!p.pageId||p.blockId===selectedBlockId||p.pageId===selectedPageId)return null
 const allUnchangedExcept=(before,after,key,wanted,selected)=>{
  if(!Array.isArray(before)||!Array.isArray(after)||before.length!==after.length||
     before.filter(x=>x[key]===wanted).length!==1||before.filter(x=>x[key]===selected).length!==1||
     new Set(before.map(x=>x[key])).size!==before.length)return false
  return before.every((x,i)=>x[key]===after[i]?.[key]&&(x[key]===wanted||same(x,after[i])))
 }
 if(!allUnchangedExcept(old.blocks,current.blocks,'id',p.blockId,selectedBlockId)||
    !allUnchangedExcept(oldVisual.pages,currentVisual.pages,'id',p.pageId,selectedPageId)||
    ![oldVisual,currentVisual].every(v=>v.pages.find(x=>x.id===p.pageId)?.blockId===p.blockId&&v.pages.find(x=>x.id===selectedPageId)?.blockId===selectedBlockId))return null
 return {originalDraftId:old.id,currentDraftId:current.id,pageId:selectedPageId,blockId:selectedBlockId}
}
