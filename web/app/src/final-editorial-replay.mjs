// Narrow, reversible copy movement. It does not change the stated drawing,
// subject or restriction; the complete upstream wording remains in the archive.
const phrasing=/(^|[。；\n])支撑(?:本轮)?判断的唯一图件为((?=[^，。；\n]{0,32}(?:无比例|非测绘|未实测))[^，。；\n]{2,34}示意图)，([^，。；\n]{1,14})(仅作(?:本轮)?(?:拟议|概念|候选|示意)[^，。；\n]{1,35})(?=[。；\n]|$)/gu
const invalid=/已批准|已许可|已经实施|已实测|法定红线|权属边界|可放样/u
export function relocateSourcePhrase(response,feedback){
 if(typeof response!=='string'||Buffer.byteLength(response)>1_000_000||
    !Array.isArray(feedback)||feedback.length!==1)return null
 const item=feedback[0]
 if(item?.field!=='节正文'||item.category!=='资料解释'||typeof item.statement!=='string')return null
 let doc
 try{doc=JSON.parse(response)}catch{return null}
 const blocks=Array.isArray(doc?.blocks)?doc.blocks.filter(x=>x?.id===item.target):[]
 if(blocks.length!==1||blocks[0].sectionText!==item.statement||blocks[0].publication==='notes-only')return null
 const matches=[...item.statement.matchAll(phrasing)]
 if(matches.length!==1||invalid.test(matches[0][0]))return null
 blocks[0].sectionText=item.statement.replace(phrasing,(_all,sep,drawing,subject,scope)=>sep+drawing+'所示'+subject+scope)
 return JSON.stringify(doc)
}
