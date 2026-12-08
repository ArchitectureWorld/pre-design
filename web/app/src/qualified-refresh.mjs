import {isDeepStrictEqual as same} from 'node:util'
import {applyQualifiedFields} from './repair-writer.mjs'
// Rows and plans are created server-side from the same-project completed write and earlier audit.
export function proveQualifiedRefresh({current,original,plan,target,originalSource}){
 if(!current||!original||!plan||!target||current.id===original.id||
    current.sourceDraftId!==original.id||current.version!==original.version+1||
    current.outlineVersion!==original.outlineVersion||current.inputHash!==original.inputHash||
    current.research?.reviewStatus!=='approved'||current.sourceOnlyResearchJobId!==originalSource||
    original.sourceOnlyResearchJobId!==originalSource||
    !same(current.research,original.research)||!same(current.evidence,original.evidence)||
    !same(current.clientReport,original.clientReport))return null
 const block=current.blocks.find(b=>b.id===target.blockId)
 const item=block?.items.find(i=>i.id===target.itemId)
 if(!item)return null
 const changes=plan.edits.map(x=>({path:x.path,text:x.path==='sectionText'?block.sectionText:x.path.split('.').reduce((h,k)=>h?.[k],item)}))
 let reconstructed
 try{reconstructed=applyQualifiedFields(original,plan,JSON.stringify({changes}))}catch{return null}
 if(!same(reconstructed.blocks,current.blocks))return null
 const oldItem=original.blocks.find(b=>b.id===target.blockId)?.items.find(i=>i.id===target.itemId)
 return {sourceVisualId:target.visualId,pageId:target.pageId,oldDraftId:original.id,newDraftId:current.id,oldItem,newItem:item}
}
export function qualifiedRefreshPages(source,draft,config,request,proof,digest){
 if(!proof||source?.id!==request.sourceVisualId||source.id!==proof.sourceVisualId||source.reviewPreview!==true||
    source.draftId!==proof.oldDraftId||draft.id!==proof.newDraftId||
    config.revision!==request.bindingRevision||source.layoutBindingRevision!==config.revision||
    config.draftId!==null&&config.draftId!==draft.id||
    !Array.isArray(source.pages)||!same(source.evidence,draft.evidence)||proof.pageId!==request.pageId)return null
 const hits=source.pages.filter(pg=>pg.itemId===proof.oldItem.id)
 const [page]=hits
 if(hits.length!==1||page.id!==request.pageId||page.tablePart||page.contentMappingSource||!page.nativeLayout||
    !same(page.item,proof.oldItem)||digest(page.item)!==request.expectedItemDigest)return null
 return source.pages.map(pg=>pg===page?{...pg,item:proof.newItem}:pg)
}
export function preservesQualifiedPages(source,pages,proof){
 if(!source||!proof||source.pages.length!==pages?.length)return false
 let replaced=0
 for(const [i,page] of source.pages.entries()){
  const next=pages[i]
  if(page.id!==proof.pageId){if(!same(page,next))return false;continue}
  if(!same(next,{...page,item:proof.newItem}))return false
  replaced++
 }
 return replaced===1
}
