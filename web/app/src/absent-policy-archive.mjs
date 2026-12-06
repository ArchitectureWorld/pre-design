// Remove only the auto-suggested, unselected policy placeholder in a signed
// archive when the policy gap is already explicitly visible to the native gate.
export function omitUnselectedPolicyPlaceholder(raw,{archived,policyRequested,sectionApproved,ordinaryTargets,experimentalTargets,evidence}={}){
 if(archived!==true||policyRequested!==true||sectionApproved!==true||typeof raw!=='string'||raw.length>240000||
    !Array.isArray(evidence)||evidence.some(x=>x?.kind==='official_policy')||
    !Array.isArray(ordinaryTargets)||!ordinaryTargets.length||!Array.isArray(experimentalTargets))return
 let src
 try{src=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''))}catch{return}
 if(!Array.isArray(src?.blocks)||!Array.isArray(src.policyGaps)||!src.policyGaps.length||
    src.policyGaps.some(t=>typeof t!=='string'||!t.trim())||
    src.policyEvidenceIndexes?.length||src.policySources?.length)return
 const expected=new Set(ordinaryTargets.map(t=>t.id))
 const extras=experimentalTargets.filter(t=>!expected.has(t.id))
 if(expected.size!==ordinaryTargets.length||extras.length!==1||
    extras[0].policyTopic!==true||extras[0].title!=='政策背景'||!/^outline-01-(?:[1-9]|1[0-3])$/u.test(extras[0].id))return
 const ids=src.blocks.map(t=>t?.id),allowedId=extras[0].id
 if(ids.length!==expected.size+1||new Set(ids).size!==ids.length||
    [...expected].some(i=>!ids.includes(i))||!ids.includes(allowedId))return
 const omitted=src.blocks.find(x=>x.id===allowedId)
 if(omitted.publication!=='notes-only'||!Array.isArray(omitted.items)||omitted.items.length||
    !Array.isArray(omitted.internalNotes)||!omitted.internalNotes.some(n=>typeof n==='string'&&n.trim())||
    Object.keys(omitted).some(k=>!['id','heading','publication','items','internalNotes','missingData'].includes(k)))return
 const keep=src.blocks.filter(x=>x.id!==allowedId),payload={...src,blocks:keep}
 if(JSON.stringify(payload).includes(allowedId))return
 return {omitted:allowedId,response:JSON.stringify(payload)}
}
