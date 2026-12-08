import {pinSeparatedSpatialRoles,separatedSpatialWords,collapseRepeatCitedMembers} from './separated-scope-writer.mjs'
import {isDeepStrictEqual as same} from 'node:util'
import {proposeThresholdDeassertion} from './deassert-threshold.mjs'
const bad=()=>Object.assign(new Error('限定事实修订未能保留数字、出处或字段边界，不保存。'),{code:'QUALIFIED_COPY_SCOPE',statusCode:409})
const norm=s=>s.normalize('NFKC').replace(/\s+/gu,'')
const valueTokens=s=>[...norm(s).matchAll(/[+\-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:亿元|万元|亿亩|万亩|公里|公顷|平方米|立方米|m[23²³]|km[2²]?|mm|cm|m|%|年|月|日|亩|元|处|户|座|村|栋|个|家|人)?/gu)].map(m=>m[0])
const targetPath=/^(?:paragraphs\.\d{1,2}|points\.\d{1,2}|table\.rows\.\d{1,2}\.\d)$/u
const period=/^(?:18|19|20|21)\d{2}年$/u
function field(item,path,block){
 if(path==='sectionText'&&typeof block?.sectionText==='string')return {owner:block,key:path}
 if(!targetPath.test(path))throw bad()
 const parts=path.split('.'),key=parts.pop()
 const owner=parts.reduce((host,k)=>host?.[k],item)
 if(typeof owner?.[key]!=='string')throw bad()
 return {owner,key}
}
function exactItem(draft,scope){
 if(draft?.id!==scope?.draftId||!Array.isArray(draft?.blocks))return null
 const blocks=draft.blocks.filter(b=>b.id===scope.blockId), items=blocks[0]?.items?.filter(i=>scope.itemId===i.id)
 return blocks.length===1&&items?.length===1?{item:items[0],block:blocks[0]}:null
}
const containsYear=(text,year)=>typeof text==='string'&&new RegExp('(?<![0-9])'+year,'u').test(norm(text))
export function qualifyWriterPlan({draft,scope,evidence,targets}={}){
 const {item,block}=exactItem(draft,scope)??{}
 if(!item||!Array.isArray(targets)||targets.length!==scope.targets.length||!targets.length||!Array.isArray(evidence))return null
 const wanted=new Map(scope.targets.map(t=>[t.path,t])),edits=[]
 for(const t of targets){
  const path=t?.path, y=t?.requiredPeriod
  if(typeof path!=='string'||!(path==='sectionText'||targetPath.test(path))||!wanted.has(path))return null
  const target=wanted.get(path);wanted.delete(path)
  const {owner,key}=field(item,path,block)
  if(owner[key]!==target.previous)return null
  if(t.thresholdOnly===true){
   if(y!==undefined||t.separateSpatialRoles||target.facts.length!==1||target.factRefs?.length!==1||target.factRefs[0].index!==target.facts[0].index)return null
   const fact={kind:'fact',assumptions:[],text:target.facts[0].text,evidenceIndexes:target.factRefs[0].evidenceIndexes}
   const replacement=proposeThresholdDeassertion({before:target.previous,fact,evidence})
   if(!replacement)return null
   edits.push({...target,thresholdText:replacement.text})
   continue
  }
  if(t.separateSpatialRoles===true){
   if(y!==undefined)return null
   const spatialProof=pinSeparatedSpatialRoles(target,evidence)
   if(!spatialProof)return null
   edits.push({...target,spatialProof})
   continue
  }
  if(typeof y!=='string'||!period.test(y)||!target.facts.some(f=>containsYear(f.text,y))||
    !target.evidenceIndexes.some(i=>evidence[i]?.kind==='content'&&containsYear(evidence[i]?.quote,y)))return null
  if(valueTokens(target.previous).includes(y))return null
  edits.push({...target,requiredPeriod:y})
 }
 if(wanted.size)return null
 return {draftId:scope.draftId,blockId:scope.blockId,itemId:scope.itemId,evidenceIndexes:[...scope.evidenceIndexes],
  originalEvidenceIndexes:[...item.evidenceIndexes],
  ...(scope.sectionEvidenceIndexes?{sectionEvidenceIndexes:[...scope.sectionEvidenceIndexes],originalSectionEvidenceIndexes:[...block.sectionEvidenceIndexes]}:{}),edits}
}
export function applyQualifiedFields(draft,plan,raw){
 if(!plan||!exactItem(draft,plan))throw bad()
 let response;try{response=JSON.parse(raw)}catch{throw bad()}
 if(!response||Object.keys(response).join()!=='changes'||!Array.isArray(response.changes)||response.changes.length!==plan.edits.length)throw bad()
 const pending=new Map(plan.edits.map(t=>[t.path,t])),out=structuredClone(draft),{item,block}=exactItem(out,plan)
 if(!same(item.evidenceIndexes,plan.originalEvidenceIndexes))throw bad()
 for(const change of response.changes){
  if(!change||Object.keys(change).sort().join()!=='path,text'||typeof change.path!=='string'||typeof change.text!=='string')throw bad()
  const edit=pending.get(change.path),text=change.text.trim()
  if(!edit||!text||text.length>2200||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text))throw bad()
  pending.delete(change.path)
  const vals=valueTokens(text)
  if(edit.thresholdText){
   if(text!==edit.thresholdText||edit.spatialProof||edit.requiredPeriod)throw bad()
  }else if(edit.spatialProof){
   if(!separatedSpatialWords(text,edit.spatialProof))throw bad()
  }else{
   if(!period.test(edit.requiredPeriod??'')||
      !new RegExp('(?:'+edit.requiredPeriod+'(?:资料)?记载[、，,]现状待核|'+edit.requiredPeriod+'(?:现状)?(?:为[^。；]{0,12})?基准|以'+edit.requiredPeriod+'为基准|截至'+edit.requiredPeriod+')','u').test(norm(text)))throw bad()
   const year=vals.indexOf(edit.requiredPeriod)
   if(year===-1||vals.lastIndexOf(edit.requiredPeriod)!==year)throw bad()
   vals.splice(year,1)
  }
  if(!same(vals,valueTokens(edit.previous)))throw bad()
  const {owner,key}=field(item,change.path,block)
  if(owner[key]!==edit.previous)throw bad()
  if(key==='sectionText'){
   if(!same(block.sectionEvidenceIndexes,plan.originalSectionEvidenceIndexes)||!plan.sectionEvidenceIndexes||
      block.body!==undefined&&block.body!==edit.previous)throw bad()
   if(block.body!==undefined)block.body=text
   block.sectionEvidenceIndexes=[...plan.sectionEvidenceIndexes]
  }
  owner[key]=text
 }
 if(pending.size)throw bad()
 item.evidenceIndexes=[...plan.evidenceIndexes]
 if(Array.isArray(block.evidenceIndexes))block.evidenceIndexes=[...new Set(block.items.flatMap(x=>x.evidenceIndexes??[]))]
 return out
}

// Reuse admitted fields from a signed prior run. Never accept a new shape, path, or more than one rejected field.
export function splitOneRejectedField(original,plan,raw){
 let decoded
 try{decoded=JSON.parse(raw)}catch{return null}
 if(!decoded||Object.keys(decoded).join()!=='changes'||!Array.isArray(decoded.changes)||decoded.changes.length!==plan.edits.length)return null
 const changes=new Map()
 for(const entry of decoded.changes){
  if(!entry||Object.keys(entry).sort().join()!=='path,text'||typeof entry.text!=='string'||typeof entry.path!=='string'||changes.has(entry.path))return null
  changes.set(entry.path,entry)
 }
 const admitted=[],rejected=[]
 for(const edit of plan.edits){
  if(!changes.has(edit.path))return null
  const patch=changes.get(edit.path)
  try{applyQualifiedFields(original,{...plan,edits:[edit]},JSON.stringify({changes:[patch]}));admitted.push(patch)}
  catch(e){if(e?.code!=='QUALIFIED_COPY_SCOPE')throw e;rejected.push(edit)}
 }
 return rejected.length===1?{admitted,rejected:rejected[0]}:null
}

// Only the two source-bound, signed replies can supply text. This never reauthors it.
export function recoverQualifiedArchive(original,plan,first,second){
 const scope=splitOneRejectedField(original,plan,first)
 if(!scope)return null
 let repair
 try{repair=JSON.parse(second)}catch{return null}
 if(!repair||Object.keys(repair).join()!=='changes'||!Array.isArray(repair.changes)||repair.changes.length!==1||
    repair.changes[0]?.path!==scope.rejected.path)return null
 const changes=[...scope.admitted,...repair.changes].map(change=>{
  const year=plan.edits.find(edit=>edit.path===change.path)?.requiredPeriod
  const internal=year+'现状基准年资料记载的现实问题'
  // Strip the source-description wrapper only from the particular certified historical period.
  // Keep every parenthetical condition, number, subject and other word from the archived result.
  return period.test(year??'')&&typeof change.text==='string'&&change.text.split(internal).length===2
   ?{...change,text:change.text.replace(internal,year+'基准记录的问题')}:change
 })
 try{return applyQualifiedFields(original,plan,JSON.stringify({changes}))}
 catch(e){if(e?.code==='QUALIFIED_COPY_SCOPE')return null;throw e}
}

export function recoverSpatialScopeArchive(original,plan,response){
 if(!plan?.edits?.length||!plan.edits.every(e=>e.spatialProof))return null
 let parsed;try{parsed=JSON.parse(response)}catch{return null}
 if(!parsed||Object.keys(parsed).join()!=='changes'||!Array.isArray(parsed.changes))return null
 if(parsed.changes.length!==plan.edits.length)return null
 const changes=parsed.changes.map(c=>{
  const e=plan.edits.find(x=>x.path===c?.path)
  if(!e||!c||typeof c.text!=='string')return c
  const expanded=collapseRepeatCitedMembers(c.text,e.spatialProof)
  // Phrase the historical limitation as a fact qualifier, preserving its warning.
  const literal='资料记载，现状待核：'
  const text=expanded!==c.text&&expanded.split(literal).length===2
   ?expanded.replace(literal,'历史口径（现状待核）：'):expanded
  return {...c,text}
 })
 // A meaningful recognized normalisation, no blanket retry or hidden editing.
 if(!changes.some((x,i)=>x?.text!==parsed.changes[i]?.text))return null
 try{return applyQualifiedFields(original,plan,JSON.stringify({changes}))}
 catch(e){if(e?.code==='QUALIFIED_COPY_SCOPE')return null;throw e}
}


// Recover a rejected single history paragraph without reusing any generated
// elaboration. The caller has verified the archived job and the signed source.
export function recoverHistoricalCarry(original,plan,archived){
 const edits=plan?.edits
 if(!Array.isArray(edits)||edits.length!==1)return null
 const {path,previous,requiredPeriod:year,evidenceIndexes,facts,spatialProof}=edits[0]
 if(spatialProof||!/^paragraphs\.\d{1,2}$/u.test(path)||!period.test(year||'')||typeof previous!=='string'||
    previous.length>2100||valueTokens(previous).includes(year)||/如今|当下|截至目前|现仍|现已|已经整改/u.test(previous)||
    !Array.isArray(evidenceIndexes)||!evidenceIndexes.some(i=>original?.evidence?.[i]?.kind==='content'&&containsYear(original.evidence[i].quote,year))||
    !Array.isArray(facts)||!facts.some(f=>containsYear(f.text,year)))return null
 let envelope
 try{envelope=JSON.parse(archived)}catch{return null}
 if(!envelope||Object.keys(envelope).join()!=='changes'||!Array.isArray(envelope.changes)||envelope.changes.length!==1)return null
 const [delta]=envelope.changes
 if(!delta||Object.keys(delta).sort().join()!=='path,text'||delta.path!==path||typeof delta.text!=='string')return null
 const archivedTokens=valueTokens(delta.text)
 if(!archivedTokens.includes(year)||archivedTokens.length<=valueTokens(previous).length+1)return null
 const preserve='以'+year+'为基准，'+previous+(/[。！？]$/u.test(previous)?'':'。')+'现状待核。'
 try{return applyQualifiedFields(original,plan,JSON.stringify({changes:[{path,text:preserve}]}))}catch(e){if(e?.code!=='QUALIFIED_COPY_SCOPE')throw e;return null}
}

export function applyThresholdQualification(original,plan){
 if(!Array.isArray(plan?.edits)||!plan.edits.length||plan.edits.some(x=>typeof x.thresholdText!=='string'))throw bad()
 return applyQualifiedFields(original,plan,JSON.stringify({changes:plan.edits.map(({path,thresholdText:text})=>({path,text}))}))
}
