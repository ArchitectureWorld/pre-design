import {isDeepStrictEqual} from 'node:util'

const token=(s,limit)=>typeof s==='string'&&s===s.trim()&&s.length>0&&s.length<=limit&&!/[\r\n\u0000-\u001f]/u.test(s)
const count=(text,phrase)=>text.split(phrase).length-1
const only=(object,keys)=>Object.keys(object).every(key=>keys.includes(key))

// Read a signed review which explicitly offered a literal three-part addition.
// Only a caller that has verified the original native receipt, exact candidate
// identity and current frozen project is allowed to invoke this pure adapter.
// This is a candidate repair. A new independent reviewer must still approve it.
export function projectReviewedGap(candidate,review){
 const f=candidate?.finding,entry=review?.issueDetails?.[0],evidence=candidate?.evidence
 if(!f||review?.decision!=='revise'||review.modelDecision!=='revise'||review.platformGate||
  !Array.isArray(review.issues)||review.issues.length!==1||!isDeepStrictEqual(review.modelIssues,review.issues)||
  !Array.isArray(review.issueDetails)||review.issueDetails.length!==1||entry?.target!=='finding.answer'||!only(entry,['target','original','problem','evidenceIndexes'])||
  !token(entry.original,300)||!token(entry.problem,700)||!token(f.answer,12000)||
  typeof f.taskId!=='string'||!Array.isArray(evidence)||!Array.isArray(f.gaps)||f.gaps.length>18||
  count(f.answer,entry.original)!==1||candidate.calculations?.length)return null
 const indexes=entry.evidenceIndexes
 if(!Array.isArray(indexes)||indexes.length<1||indexes.length>5||new Set(indexes).size!==indexes.length||
   indexes.some(i=>!Number.isInteger(i)||i<0||evidence[i]?.kind!=='content'||!token(evidence[i].materialId,160)||!evidence[i]?.quote?.trim())||
   new Set(indexes.map(i=>evidence[i].materialId)).size!==1)return null
 const clause=/在\s*gaps\s*增列该待核项[（(](缺少[^→()（）]{4,90}?)\s*→\s*(影响[^→()（）]{4,90}?)\s*→\s*((?:取得|核对|获取)[^→()（）]{4,90}?后可核)[）)]/gu
 const proposals=[...entry.problem.matchAll(clause)]
 if(proposals.length!==1)return null
 const parts=proposals[0].slice(1).map(s=>s.trim())
 if(new Set(parts).size!==3||parts.some(s=>!token(s,94)))return null
 const gap=parts.join(' → ')
 const subject=entry.original.match(/^([\p{Script=Han}]{4,28})(?:不属于|尚未确认|仍[须待需])/u)?.[1]
 if(!subject||!entry.problem.includes(subject)||f.gaps.some(g=>typeof g!=='string'||g.includes(subject)||g===gap))return null
 // A heading with a closed enumerated summary may be mirrored only using the
 // exact subject named by the reviewer; no string editing outside the suffix.
 const summary=[...f.answer.matchAll(/本节待核问题为[：:]([^。\r\n]{5,260})，见\s*gaps。(?=\s*$)/gu)]
 if(summary.length!==1||summary[0][1].includes(subject))return null
 const cursor=summary[0].index+summary[0][0].indexOf('，见')
 if(cursor<0||!/^(?:、|；)?[^、；，]+(?:[、；][^、；，]+)+$/u.test(summary[0][1]))return null
 const answer=f.answer.slice(0,cursor)+'、'+subject+f.answer.slice(cursor)
 return {finding:{...f,answer,gaps:[...f.gaps,gap]},subject,evidenceIndexes:[...indexes]}
}
