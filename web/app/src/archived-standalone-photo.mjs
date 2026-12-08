import {isDeepStrictEqual as same} from 'node:util'
import {createHash} from 'node:crypto'
const json=x=>JSON.stringify(x,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)
 ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value)
const digest=x=>createHash('sha256').update(json(x)).digest('hex')
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u,hex=/^[a-f0-9]{64}$/u
const visiblePlanFields=['figure','figures','illustration','illustrations','timeline','diagram','chart','textBlocks','caseStudy']
const figures=item=>[item?.figure,...(item?.figures??[])]
export function prepareArchivedStandalonePhoto({projectId,draft,visual,binding,asset,approvedTaskIds},selection){
 if(selection?.projectId!==projectId||draft?.id!==selection.draftId||visual?.id!==selection.visualId||
    visual?.reviewPreview!==true||visual?.draftId!==draft.id||draft?.stale||visual?.stale||
    draft.formatVersion!==2||!uuid.test(projectId)||!uuid.test(draft.sourceOnlyResearchJobId)||
    !hex.test(draft.inputHash)||visual.layoutBindingRevision!==binding?.revision||binding.revision!==0||
    binding.draftId!==null||binding.global||Object.keys(binding.globalOverrides??{}).length||Object.keys(binding.local??{}).length||
    Object.keys(binding.manual??{}).length||Object.keys(binding.contentMappings??{}).length||
    asset?.projectId!==projectId||asset.materialId!==selection.materialId||asset.contentStatus!=='metadata-only'||
    !uuid.test(asset.materialId)||!hex.test(asset.sha256)||![asset.bytes,asset.width,asset.height].every(x=>Number.isSafeInteger(x)&&x>0)||
    !Array.isArray(visual.pages)||!Array.isArray(draft.blocks)||!(approvedTaskIds instanceof Set))return null
 const selected=visual.pages.filter(page=>page.id===selection.pageId),[source]=selected
 if(selected.length!==1||source.finalVisual!==true||!approvedTaskIds.has(source.blockId)||source.tablePart||source.contentMappingSource||
    !source.nativeLayout||Object.keys(source.nativeAssets??{}).length||
    source.item?.pageIntent?.relationship!=='spatial'||!Array.isArray(source.item.table?.rows)||!source.item.table.rows.length||
    !Array.isArray(source.item.paragraphs)||!Array.isArray(source.item.evidenceIndexes)||!source.item.evidenceIndexes.length||
    visiblePlanFields.some(key=>source.item[key]!==undefined))return null
 const matches=draft.blocks.filter(b=>b.id===source.blockId),[block]=matches
 if(matches.length!==1||block.publication==='notes-only'||!Array.isArray(block.items))return null
 const items=block.items.filter((_it,i)=>source.itemId===block.id+'-item-'+(i+1))
 if(items.length!==1||!same(items[0],source.item)||visual.pages.filter(p=>p.itemId===source.itemId).length!==1)return null
 const companionId=source.id+'-photo'
 if(companionId.length>140||visual.pages.some(p=>p.id===companionId||figures(p.item).some(f=>f?.materialId===asset.materialId))||
    draft.blocks.some(b=>b.items?.some(item=>figures(item).some(f=>f?.materialId===asset.materialId))))return null
 const request={sourcePageId:source.id,companionId,taskId:source.blockId,materialId:asset.materialId,materialHash:asset.sha256,
    sourceItemDigest:digest(source.item),layoutRevision:binding.revision}
 const companion={request,scopeHash:digest(request),insertAfter:source.id,item:{title:'场地空间影像',paragraphs:[],points:[],
  pageIntent:{relationship:'spatial',visualPriority:'text'},evidenceIndexes:[]}}
 const bindingProof={projectId,draftId:draft.id,visualId:visual.id,sourceResearchId:draft.sourceOnlyResearchJobId,
  inputHash:draft.inputHash,expectedBindingRevision:binding.revision,targetPageId:companionId,sourcePageId:source.id,
  companionHash:companion.scopeHash,oldPageDigest:digest(source),oldOrderDigest:digest(visual.pages.map(p=>p.id)),
  exactAsset:{id:asset.materialId,sha256:asset.sha256,bytes:asset.bytes,width:asset.width,height:asset.height}}
 return {plan:{bindingProof,companion},scopeHash:digest(bindingProof)}
}


// Bind a single caption to the existing item; keep layout, table and all old
// claims intact until native layout verification succeeds.
export function placeArchivedSpatialPhoto(ready,change,source){
 const old=ready?.plan.bindingProof,figure=change?.item?.figure
 if(!old||source?.id!==old.sourcePageId||digest(source)!==old.oldPageDigest||
    change.insertAfter!==source.id||change.targetPageId!==old.targetPageId||
    !figure?.textAnchor||figure.materialId!==old.exactAsset.id||
    !Number.isSafeInteger(change.binding?.evidenceIndex)||
    !same(change.item.paragraphs,[figure.textAnchor+'。']))return null
 const bindingProof={...old,targetPageId:source.id}
 const item={...source.item,figure,
  paragraphs:[...source.item.paragraphs,...change.item.paragraphs],
  presentation:{...source.item.presentation,figureReference:'见图'},
  evidenceIndexes:[...new Set([...source.item.evidenceIndexes,change.binding.evidenceIndex])]}
 return {change:{...change,companion:false,spatialInline:true,targetPageId:source.id,
  item,expectedScopeHash:digest(bindingProof)},bindingProof}
}

export function fitArchivedSpatialPhoto(page){
 const layout=page.nativeLayout,slots=layout?.layout?.slots,asset=page.nativeAssets?.images?.[0],item=page.item
 if(!Array.isArray(slots)||!item.table||!asset?.width||!asset.height||
    asset.width/asset.height<.6||asset.width/asset.height>.9||
    item.table.rows.length<4||item.table.rows.length>6||item.paragraphs.length>3||
    Object.keys(layout.manual??{}).some(k=>k!=='theme'))return page
 const rects={claim:{x:.355,y:.20,w:.605,h:.26},image:{x:.04,y:.20,w:.255,h:.72},table:{x:.355,y:.49,w:.605,h:.43}}
 if(Object.keys(rects).some(role=>slots.filter(s=>s.role===role).length!==1))return page
 return {...page,nativeLayout:{...layout,layout:{...layout.layout,
  slots:slots.map(slot=>rects[slot.role]?{...slot,rect:rects[slot.role]}:slot)}}}
}
