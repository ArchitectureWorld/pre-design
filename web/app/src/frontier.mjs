import {isDeepStrictEqual} from 'node:util'
const key=v=>typeof v==='string'&&v.length>0&&v.length<180
const terminalFailures=new Set(['uncertain','retry_limit','research_failed','review_failed','repeated_feedback','scope_declined','dependency'])
const idSet=list=>Array.isArray(list)&&list.every(key)&&new Set(list).size===list.length

// Inputs are server-owned records derived from the same checked original
// project lineage under lock, never caller-submitted task states.
export function planPristineAfterApproval({rows,anchor,priorAttemptTaskIds}){
 if(!Array.isArray(rows)||!rows.length||rows.length>160||!idSet(priorAttemptTaskIds)||!key(anchor?.taskId)||
    anchor.verifiedIndependentResult!==true||!key(anchor.candidateHash))return null
 const map=new Map()
 for(const row of rows){
  if(!key(row?.taskId)||map.has(row.taskId)||!idSet(row.dependencies)||
     !Number.isSafeInteger(row.position)||row.position<0||row.dependencies.includes(row.taskId))return null
  map.set(row.taskId,row)
 }
 if(new Set(rows.map(r=>r.position)).size!==rows.length||rows.some(r=>r.dependencies.some(d=>!map.has(d))))return null
 const covered=map.get(anchor.taskId),signed=r=>r?.state==='approved'&&r.signedApproval===true&&key(r.candidateHash)
 if(!signed(covered)||covered.candidateHash!==anchor.candidateHash)return null
 // No work was interrupted or claimed before: the source checkpoint is terminal.
 if(rows.some(r=>!signed(r)&&!(r.state==='blocked'&&terminalFailures.has(r.reason))))return null
 const attempted=new Set(priorAttemptTaskIds)
 const ready=rows.filter(r=>r.state==='blocked'&&r.reason==='dependency'&&r.dependencies.includes(anchor.taskId)&&
  !attempted.has(r.taskId)&&r.researchCount===0&&r.reviewCount===0&&r.revision===0&&r.candidateId===null&&r.reviewId===null&&
  Array.isArray(r.feedback)&&r.feedback.length===0&&r.hasRepairMarker===false&&r.dependencies.every(d=>signed(map.get(d))))
 const ids=ready.sort((a,b)=>a.position-b.position).map(r=>r.taskId)
 if(!ids.length)return null
 return {kind:'independently-approved-pristine-frontier-v1',anchorTaskId:anchor.taskId,anchorCandidateHash:anchor.candidateHash,taskIds:ids}
}

/** Must verify exactly what a planned transactional copy changed before dispatch. */
export function frontierCopyIsExact(before,after,plan){
 if(!Array.isArray(before)||!Array.isArray(after)||before.length!==after.length||!idSet(plan?.taskIds)||!plan.taskIds.length)return false
 const wanted=new Set(plan.taskIds)
 for(const [i,a] of before.entries()){
  const b=after[i]
  if(a?.taskId!==b?.taskId)return false
  if(wanted.has(a.taskId)){
   if(a.state!=='blocked'||a.reason!=='dependency'||!isDeepStrictEqual({...a,state:'pending',reason:null},b))return false
   wanted.delete(a.taskId)
  }else if(!isDeepStrictEqual(a,b))return false
 }
 return wanted.size===0
}
