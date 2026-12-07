import {isDeepStrictEqual as same} from 'node:util'

// This is a bounded report-copy transformer, not an evidence classifier. A
// capacity number must already be labelled as merely reported and expressly
// excluded from land/ownership decisions, or it is not eligible for this repair.
const unverifiedScope=/(?:^|(?<=[。！？；\n]))(?<place>[\p{L}·]{2,24})[「“](?:可开发|可建设|可利用)面积\s*[0-9０-９][0-9０-９,.，．\s]*\s*(?:亩|公顷|万?平方米|万?m²|万?㎡)[」”]仅为(?:文档|招商|宣传|记载|推介)(?:说法|口径|描述)[，,]不(?:构成|作为)用地与权属(?:判断)?依据(?=[。！？；\n]|$)/gu
const residualScope=/[「“](?:可开发|可建设|可利用)面积\s*[0-9０-９][^」”]{0,35}[」”]仅为(?:文档|招商|宣传|记载|推介)(?:说法|口径|描述)/u
const maxNotesPerBlock=6

export function quarantineNonDecisionArea(doc){
 if(!Array.isArray(doc?.blocks))return null
 const result=structuredClone(doc), receipts=[]
 for(const b of result.blocks){
  const notes=new Set()
  const transform=(text,field)=>{
   if(typeof text!=='string')return text
   return text.replace(unverifiedScope,(verbatim,...args)=>{
    const groups=args.at(-1)
    notes.add('仅供追溯，不作面积依据：'+verbatim+'。')
    receipts.push({blockId:b.id,field,verbatim})
    return groups.place+'可开发范围尚未核定，不作为用地与权属判断依据'
   })
  }
  if(typeof b.sectionText==='string')b.sectionText=transform(b.sectionText,'sectionText')
  for(const [i,item] of (b.items??[]).entries()){
   for(const key of ['paragraphs','points'])if(Array.isArray(item[key]))
    item[key]=item[key].map((text,j)=>transform(text,'items.'+i+'.'+key+'.'+j))
  }
  if(notes.size>maxNotesPerBlock||notes.size&&b.internalNotes!==undefined&&!Array.isArray(b.internalNotes))return null
  if(notes.size)b.internalNotes=[...new Set([...(b.internalNotes??[]),...notes])]
  // No creative replacement in the remainder (including title, table,
  // diagram, metadata or callout). Escalate these shapes to stock review.
  const {internalNotes,...visible}=b
  if(residualScope.test(JSON.stringify(visible)))return null
 }
 if(residualScope.test(JSON.stringify({...result,blocks:[]})))return null
 return receipts.length&&receipts.length<=12?{doc:result,receipts}:null
}

const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u, sha=/^[a-f0-9]{64}$/u
const one=list=>list.length===1?list[0]:null
const content=item=>[...(item?.paragraphs??[]),...(item?.points??[])]
const disallowedFields=['figure','figures','illustration','illustrations','chart','table','diagram','timeline','textBlocks']
const semanticEvidence=({filename,...evidence}={})=>evidence
const validClause=/^[\p{L}·]{4,18}$/u

// Relate only a *narrower verbatim part* of an already reviewed image caption
// to the exact same reviewed scope and one target page. No new visual finding.
export function carryPinnedSourcePhoto({doc,projectId,prior,match,oldCard,newCard,newEvidence,asset,renderedAsset}){
 if(!id.test(projectId)||prior?.projectId!==projectId||prior.stale||prior.reviewPreview!==true||
    match?.status!=='paired'||match.stage!=='layout-fit'||match.visionCalled!==true||
    !id.test(match.materialId)||!sha.test(match.sourceHash)||
    oldCard?.taskId!==match.blockId||newCard?.taskId!==match.blockId||
    oldCard.state!=='approved'||newCard.state!=='approved'||
    !id.test(oldCard.candidateId)||!id.test(oldCard.reviewId)||!sha.test(oldCard.candidateHash)||
    !same(oldCard,newCard)||asset?.projectId!==projectId||asset.id!==match.materialId||asset.sha256!==match.sourceHash||
    renderedAsset?.source!=='project'||renderedAsset?.materialId!==asset.id||renderedAsset?.sourceHash!==asset.sha256||
    renderedAsset.provenance?.source!=='project'||renderedAsset.provenance.materialId!==asset.id||
    renderedAsset.provenance.sourceHash!==asset.sha256||
    !Number.isInteger(match.pagePosition)||match.pagePosition<1||!Array.isArray(doc?.blocks))return null
 const page=one((prior.pages??[]).filter(p=>p.blockId===match.blockId&&p.itemId===match.blockId+'-item-'+match.pagePosition))
 const f=page?.item.figure
 if(!f||f.source!=='project'||f.materialId!==asset.id||f.caption!==f.textAnchor||
    typeof f.caption!=='string'||!content(page.item).some(s=>s.includes(f.textAnchor)))return null
 const targetBlock=one(doc.blocks.filter(b=>b.id===match.blockId&&b.publication!=='notes-only'))
 if(!targetBlock||!Array.isArray(targetBlock.items)||
    doc.blocks.some(b=>b.items?.some(i=>i.figure?.materialId===asset.id||i.figures?.some(fg=>fg.materialId===asset.id))))return null
 const parts=f.caption.split(/[、，,；;。]/u).map(s=>s.trim()).filter(s=>validClause.test(s)&&!/权属|红线|合法|批准|距离|面积|原件|现状航拍/u.test(s))
 for(const anchor of [...new Set(parts)].sort((a,b)=>b.length-a.length)){
  const hits=targetBlock.items.flatMap((item,i)=>content(item).some(s=>s.includes(anchor))?[{item,i}]:[])
  const target=one(hits)
  const shared=(page.item.evidenceIndexes??[]).filter(n=>Number.isInteger(n)&&n>=0&&
   target?.item.evidenceIndexes?.includes(n)&&prior.evidence?.[n]&&newEvidence?.[n]&&same(semanticEvidence(prior.evidence[n]),semanticEvidence(newEvidence[n])))
  if(!target||!shared.length||target.item.pageRole==='transition'||target.item.caseStudy||
     target.item.presentation?.archetypeId||target.item.presentation?.visualException||
     disallowedFields.some(k=>target.item[k]!==undefined)||
     !['overview','spatial','explanation','evidence'].includes(target.item.pageIntent?.relationship))continue
  const copy=structuredClone(doc), b=copy.blocks.find(b=>b.id===match.blockId), item=b.items[target.i]
  b.items[target.i]={...item,figure:{source:'project',materialId:asset.id,caption:anchor,textAnchor:anchor},
   pageIntent:{...item.pageIntent,visualPriority:'balanced'},
   presentation:{...item.presentation,layout:'image-left',visualAnchor:anchor}}
  return {doc:copy,receipt:{blockId:match.blockId,pagePosition:target.i+1,materialId:asset.id,sourceHash:asset.sha256,anchor}}
 }
 return null
}
