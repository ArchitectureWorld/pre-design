import {isDeepStrictEqual} from 'node:util'
const fields=new Set(['id','items','heading','sectionText','sectionEvidenceIndexes','internalNotes']);
const redundant=new Set(['title','chapterId','taskIndex','taskTitle','sourceTaskId','evidenceIndexes','body']);
const fail=()=>Object.assign(new Error('原回执中有不一致字段，不能无损恢复。'),{code:'WORKFLOW_ARCHIVE_FORMAT',statusCode:409});
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
// This abbreviated wire shape is recoverable only for removal of existing
// diagram relations. It cannot silently recast text, evidence, or node labels.
function recoverRelationsOnly(doc,base){
 if(typeof doc.sectionText!=='string'||!doc.sectionText.trim()||doc.sectionText!==base.sectionText||
    !Array.isArray(base.items)||!Array.isArray(doc.items)||doc.items.length!==base.items.length||
    !Array.isArray(base.internalNotes)||!Array.isArray(base.sectionEvidenceIndexes))throw fail()
 let removed=0
 for(const [i,item] of doc.items.entries()){
  const original=base.items[i]
  if(isDeepStrictEqual(item,original))continue
  if(!object(item)||!object(original))throw fail()
  const {diagram,...copy}=item,{diagram:before,...originalCopy}=original
  if(!object(diagram)||!object(before)||!isDeepStrictEqual(copy,originalCopy))throw fail()
  const {edges,...diagramContext}=diagram,{edges:originalEdges,...beforeContext}=before
  if(!isDeepStrictEqual(diagramContext,beforeContext)||!Array.isArray(edges)||!Array.isArray(originalEdges)||
     edges.length>=originalEdges.length)throw fail()
  let at=0
  for(const edge of edges){
   while(at<originalEdges.length&&!isDeepStrictEqual(originalEdges[at],edge))at++
   if(at===originalEdges.length)throw fail()
   at++
  }
  removed+=originalEdges.length-edges.length
 }
 if(!removed)throw fail()
 return JSON.stringify({blocks:[{id:base.id,heading:base.title,sectionText:base.sectionText,
  items:doc.items,internalNotes:base.internalNotes,sectionEvidenceIndexes:base.sectionEvidenceIndexes}]})
}
export function recoverCarriedSectionFormatting(response,base){
 if(typeof response!=='string'||Buffer.byteLength(response)>240000||!object(base)||typeof base.title!=='string'||!base.title.trim())throw fail()
 let doc;
 try{doc=JSON.parse(response.trim().replace(/^\x60\x60\x60(?:json)?\s*/u,'').replace(/\s*\x60\x60\x60$/u,''))}catch{throw fail()}
 if(object(doc)&&Object.keys(doc).length===2&&Object.hasOwn(doc,'sectionText')&&Object.hasOwn(doc,'items'))return recoverRelationsOnly(doc,base)
 if(!object(doc)||Object.keys(doc).length!==1||!Array.isArray(doc.blocks)||doc.blocks.length!==1)throw fail()
 const original=doc.blocks[0]
 if(!object(original)||original.id!==base.id||original.title!==base.title||!Object.hasOwn(original,'title')||
    (original.heading!==undefined&&original.heading!==base.title)||typeof original.sectionText!=='string'||!original.sectionText.trim()||
    !Array.isArray(original.items)||!Array.isArray(original.internalNotes))throw fail()
 const result={}
 for(const [key,value] of Object.entries(original)){
  if(fields.has(key)){result[key]=value;continue}
  if(!redundant.has(key)||!isDeepStrictEqual(value,key==='body'?original.sectionText:base[key]))throw fail()
 }
 result.heading??=base.title;
 // The ordinary writer contract must still validate every retained value and all references.
 return JSON.stringify({blocks:[result]});
}
