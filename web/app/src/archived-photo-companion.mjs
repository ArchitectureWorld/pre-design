import {isDeepStrictEqual as eq} from 'node:util'
import {createHash} from 'node:crypto'
import {carryPinnedSourcePhoto} from './source-only-archive-publication.mjs'
const sha=x=>createHash('sha256').update(JSON.stringify(x,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?
 Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item)).digest('hex')
const safe=/^[\p{L}·]{4,18}$/u
const accessLimited=/权属|红线|合法|违法|批准|距离|面积|原件|现状航拍|朝向|水质|方位|政策|污染|洪水/u
const one=a=>a.length===1?a[0]:null
const clean=({filename,...other}={})=>other

// Reuse a verbatim visual observation that already passed an independent
// native image check. No image reinterpretation or fresh model request.
export function carryArchivedPhotoCompanion({
 companion,projectId,prior,match,oldCard,newCard,newEvidence,asset,compiledAsset,evidencePhrase,
}){
 if(!companion||!safe.test(evidencePhrase??'')||accessLimited.test(evidencePhrase)||!Array.isArray(newEvidence)||
    companion.request.taskId!==match?.blockId||companion.request.materialId!==match.materialId||companion.request.materialHash!==match.sourceHash||
    !Array.isArray(newCard?.finding?.conclusions)||!Array.isArray(newCard?.evidence)||
    !eq(oldCard,newCard))return null
 const page=one((prior?.pages??[]).filter(p=>p.blockId===match.blockId&&p.itemId===match.blockId+'-item-'+match.pagePosition))
 const original=page?.item?.figure
 if(!original?.textAnchor||original.caption!==original.textAnchor)return null
 const options=original.caption.split(/[、，,；;。]/u).map(x=>x.trim())
 const anchor=one(options.filter(x=>safe.test(x)&&!accessLimited.test(x)&&x.includes(evidencePhrase)))
 if(!anchor||!page.item.paragraphs?.some(p=>p.includes(original.textAnchor)))return null
 const referenced=one((page.item.evidenceIndexes??[]).filter(i=>prior.evidence?.[i]?.kind==='content'&&prior.evidence[i].quote?.includes(evidencePhrase)&&
  one(newCard.finding.conclusions.filter(f=>f.kind==='fact'&&f.text.includes(evidencePhrase)&&
    f.evidenceIndexes?.some(j=>eq(clean(newCard.evidence[j]),clean(prior.evidence[i])))))))
 // Match the same evidence index as the archived publisher, not merely similar text.
 if(!Number.isSafeInteger(referenced)||!eq(clean(prior.evidence[referenced]),clean(newEvidence[referenced])))return null
 const item={...companion.item,paragraphs:[anchor+'。',...companion.item.paragraphs],
  evidenceIndexes:[...new Set([...companion.item.evidenceIndexes,referenced])]}
 const f=carryPinnedSourcePhoto({doc:{blocks:[{id:match.blockId,items:[item]}]},projectId,prior,match,oldCard,newCard,newEvidence,asset,
  renderedAsset:compiledAsset})
 if(!f||f.receipt.anchor!==anchor)return null
 const result=f.doc.blocks[0].items[0]
 return {targetPageId:companion.request.companionId,insertAfter:companion.insertAfter,companion:true,
  item:{...result,presentation:{...result.presentation,figureReference:'见图'}},binding:{
   previousVisualId:prior.id,scopeHash:companion.scopeHash,priorPageHash:sha(page),manifestHash:sha(f.receipt),
   originalAssetDigest:asset.sha256,evidenceIndex:referenced,evidenceHash:sha(clean(prior.evidence[referenced])),
  }}
}
