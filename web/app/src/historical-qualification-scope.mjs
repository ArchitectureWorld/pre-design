import {isDeepStrictEqual as same} from 'node:util'
const eligible=/^(?:paragraphs\.\d{1,2}|points\.\d{1,2}|table\.rows\.\d{1,2}\.\d)$/u
const occupied=v=>typeof v==='string'&&v.trim().length>0
const ids=(xs,max=Infinity)=>Array.isArray(xs)&&xs.length>0&&xs.length<=max&&xs.every(x=>Number.isSafeInteger(x)&&x>=0)&&new Set(xs).size===xs.length
const refShape=e=>e?.kind==='content'&&occupied(e.materialId)&&occupied(e.locator)&&occupied(e.quote)&&
 (ids(e.pages,10)||Number.isSafeInteger(e.startLine)&&Number.isSafeInteger(e.endLine)&&e.endLine>=e.startLine)
const sameSource=(a,b)=>refShape(a)&&refShape(b)&&a.materialId===b.materialId&&a.locator===b.locator&&a.quote===b.quote&&
 same(a.pages,b.pages)&&a.startLine===b.startLine&&a.endLine===b.endLine
// proof is fetched by the server from the authenticated project's completed work, never received as client data.
export function approvedQualificationScope({draft,proof,choice}={}){
 if(!draft||!proof||!choice||!occupied(draft.id)||!occupied(draft.projectId)||!occupied(draft.ownerId)||
    draft.id!==proof.draftId||draft.id!==choice.draftId||
    draft.projectId!==proof.projectId||draft.projectId!==choice.projectId||
    draft.ownerId!==proof.ownerId||draft.ownerId!==choice.ownerId||
    proof.completed!==true||proof.approved!==true||proof.reviewPass!==true||
    proof.taskId!==choice.blockId||proof.taskId!==proof.candidate?.finding?.taskId||
    !occupied(choice.itemId)||!Array.isArray(choice.targets)||!choice.targets.length||choice.targets.length>4||
    !Array.isArray(draft.evidence)||!Array.isArray(proof.candidate.evidence))return null
 const blocks=draft.blocks?.filter(b=>b.id===choice.blockId)
 if(blocks?.length!==1)return null
 const items=blocks[0].items?.filter(i=>i.id===choice.itemId)
 if(items?.length!==1||!ids(items[0].evidenceIndexes,100))return null
 const item=items[0], targets=[], paths=new Set(), newRefs=new Set(item.evidenceIndexes)
 let sectionRefs
 if([...newRefs].some(i=>!draft.evidence[i]))return null
 for(const t of choice.targets){
  if(!t||typeof t.path!=='string'||!(t.path==='sectionText'||eligible.test(t.path))||paths.has(t.path)||
    !occupied(t.previous)||!ids(t.conclusions,4))return null
  paths.add(t.path)
  const section=t.path==='sectionText'
  if(section){
   if(!ids(blocks[0].sectionEvidenceIndexes,100)||blocks[0].sectionEvidenceIndexes.some(i=>!draft.evidence[i]))return null
   sectionRefs=new Set(blocks[0].sectionEvidenceIndexes)
  }
  const at=section?blocks[0].sectionText:t.path.split('.').reduce((host,key)=>host?.[key],item)
  if(at!==t.previous)return null
  const matched=new Set(), facts=[], factRefs=[]
  for(const k of t.conclusions){
   const fact=proof.candidate.finding.conclusions?.[k]
   if(fact?.kind!=='fact'||!occupied(fact.text)||!Array.isArray(fact.assumptions)||fact.assumptions.length||
      !ids(fact.evidenceIndexes,8))return null
   const mapped=[]
   for(const i of fact.evidenceIndexes){
    const source=proof.candidate.evidence[i]
    if(!refShape(source))return null
    const matches=draft.evidence.flatMap((e,j)=>sameSource(source,e)?[j]:[])
    if(matches.length!==1)return null
    mapped.push(matches[0]);matched.add(matches[0]);(section?sectionRefs:newRefs).add(matches[0])
   }
   if(t.separateSpatialRoles===true||t.thresholdOnly===true)factRefs.push({index:k,evidenceIndexes:mapped})
   facts.push({index:k,text:fact.text})
  }
  targets.push({path:t.path,previous:t.previous,factIndexes:[...t.conclusions],facts,evidenceIndexes:[...matched],...(t.separateSpatialRoles===true||t.thresholdOnly===true?{factRefs}:{})})
 }
 return {draftId:draft.id,blockId:choice.blockId,itemId:choice.itemId,evidenceIndexes:[...newRefs],...(sectionRefs?{sectionEvidenceIndexes:[...sectionRefs]}:{}),targets}
}
