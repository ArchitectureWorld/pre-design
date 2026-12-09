const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/u.test(s)
const token=s=>typeof s==='string'&&s.length>0&&s.length<180
const ordered=a=>Array.isArray(a)&&a.every(token)&&new Set(a).size===a.length
const terminal=new Set(['dependency','uncertain','retry_limit','research_failed','review_failed','repeated_feedback','scope_declined'])

// Trusted argument contract: read authorized immutable run lineage and receipts
// inside the same transaction. This is not a parser for caller-supplied state.
export function planClosureSuccessor({current:c,parent:p,rows,priorAttemptTaskIds}={}){
 const g=c?.closure;
 if(!c||!p||!g||!token(c.projectId)||!token(c.actorId)||!token(c.id)||!token(p.id)||c.id===p.id||
    c.status!=='partial'||c.latest!==true||c.resumeFrom!==p.id||p.continuationId!==c.id||
    [c,p].some(x=>x.sourceOnly!==true||!hash(x.inputHash)||!hash(x.planHash)||
     !Number.isSafeInteger(x.policyRevision)||!Number.isSafeInteger(x.outlineVersion)||x.outlineVersion<1)||
    ['projectId','actorId','policyRevision','outlineVersion','inputHash','planHash'].some(k=>p[k]!==c[k])||
    g.kind!=='independently-approved-pristine-frontier-v1'||g.authorizedBy!==c.actorId||
    !ordered(g.taskIds)||!g.taskIds.length||g.taskIds.length>160||
    !ordered(priorAttemptTaskIds)||!Array.isArray(rows)||!rows.length||rows.length>160)return null;
 const map=new Map(),positions=new Set();
 for(const r of rows){
  if(!token(r?.taskId)||map.has(r.taskId)||!Number.isSafeInteger(r.position)||r.position<0||positions.has(r.position)||
     !ordered(r.dependencies)||r.dependencies.includes(r.taskId))return null;
  positions.add(r.position);map.set(r.taskId,r);
 }
 const signed=r=>r?.state==='approved'&&r.signedApproval===true&&hash(r.candidateHash);
 if(g.taskIds.some(t=>!map.has(t))||rows.some(r=>r.dependencies.some(d=>!map.has(d))||
   (!signed(r)&&!(r.state==='blocked'&&terminal.has(r.reason)))))return null;
 const activated=new Set(g.taskIds),attempted=new Set(priorAttemptTaskIds);
 const orderedRows=[...rows].sort((a,b)=>a.position-b.position);
 const anchors=orderedRows.filter(r=>activated.has(r.taskId)&&signed(r)&&r.nativeApprovalInHead===true);
 for(const anchor of anchors){
  const ids=orderedRows.filter(r=>r.state==='blocked'&&r.reason==='dependency'&&!activated.has(r.taskId)&&
     !attempted.has(r.taskId)&&r.researchCount===0&&r.reviewCount===0&&r.revision===0&&r.candidateId===null&&r.reviewId===null&&
     Array.isArray(r.feedback)&&r.feedback.length===0&&r.hasRepairMarker===false&&r.dependencies.includes(anchor.taskId)&&
     r.dependencies.every(d=>signed(map.get(d)))).map(r=>r.taskId);
  if(ids.length)return {kind:'independently-approved-pristine-frontier-v1',anchorTaskId:anchor.taskId,anchorCandidateHash:anchor.candidateHash,taskIds:ids.slice(0,5)};
 }
 return null;
}
