import {isDeepStrictEqual as eq} from 'node:util'
import {conditionalOptionsCardIsScoped} from './conditional-option-frontier.mjs'

export const conditionalCitationMode='conditional-reviewed-citation-v1'

// This projection is only an editorial repair, never an approval. Call with
// signed, independently replayed review and its exact frozen evidence array.
export function projectConditionalCitation({candidate,review,reviewEvidence,materialIds,digest}){
 if(typeof digest!=='function'||!candidate||review?.decision!=='revise'||
    review.modelDecision!=='revise'||!Array.isArray(review.issues)||review.issues.length!==1||
    !eq(review.issues,review.modelIssues)||review.issueDetails?.length!==1)return null
 const {candidateHash,...body}=candidate,taskId=body.finding?.taskId
 if(!taskId||digest(body)!==candidateHash||!conditionalOptionsCardIsScoped(candidate,taskId,materialIds)||
    !Array.isArray(reviewEvidence)||!eq(reviewEvidence.slice(0,body.evidence.length),body.evidence))return null
 const issue=review.issueDetails[0],m=/^finding[.]conclusions\[(0|[1-9][0-9]*)\]$/u.exec(issue.target??'')
 if(!m||typeof issue.original!=='string'||!issue.original.trim()||issue.evidenceIndexes?.length!==1||
    typeof issue.problem!=='string'||!/(缺少|未包含|未列|补充|遗漏|missing|not included)/iu.test(issue.problem)||
    !/(引用|证据|citation|evidence)/iu.test(issue.problem))return null
 const targetIndex=Number(m[1]),reviewIndex=issue.evidenceIndexes[0],target=body.finding.conclusions[targetIndex]
 if(!target||target.kind!=='proposal'||!Number.isSafeInteger(reviewIndex)||reviewIndex<0||
    target.text.indexOf(issue.original)<0||target.text.indexOf(issue.original)!==target.text.lastIndexOf(issue.original))return null
 const refs=[...issue.original.matchAll(/(?:物理\s*)?页\s*([1-9][0-9]{0,4})|([1-9][0-9]{0,4})\s*页|\b(?:page|p\.)\s*([1-9][0-9]{0,4})\b/giu)]
 const pages=[...new Set(refs.map(match=>Number(match[1]??match[2]??match[3])))]
 const item=reviewEvidence[reviewIndex]
 if(pages.length!==1||!item||item.kind!=='content'||!materialIds.includes(item.materialId)||
    !eq(item.pages,pages)||typeof item.quote!=='string'||!item.quote.trim())return null
 const same=body.evidence.flatMap((entry,i)=>eq(entry,item)?[i]:[])
 if(same.length>1)return null
 const candidateIndex=same[0]??body.evidence.length
 if(target.evidenceIndexes.includes(candidateIndex))return null
 const evidence=same.length?body.evidence:[...body.evidence,item]
 const conclusions=body.finding.conclusions.map((entry,i)=>i===targetIndex?
  {...entry,evidenceIndexes:[...entry.evidenceIndexes,candidateIndex]}:entry)
 const amended={...body,evidence,finding:{...body.finding,conclusions}}
 if(!conditionalOptionsCardIsScoped(amended,taskId,materialIds))return null
 const correctedCandidateHash=digest(amended)
 return {mode:conditionalCitationMode,taskId,targetIndex,reviewIndex,candidateIndex,sourceCandidateHash:candidateHash,
  correctedCandidateHash,evidenceHash:digest(item),issueHash:digest(issue),value:{...amended,candidateHash:correctedCandidateHash}}
}
