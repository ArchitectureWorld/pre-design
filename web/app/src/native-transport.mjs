const route=(x,y)=>!!y?.provider&&!!y?.model&&x?.provider===y.provider&&x?.model===y.model
const empty=x=>Array.isArray(x)&&x.length===0
const id=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/u

// proof MUST come from our strict native archive verifier. This helper never
// accepts HTTP-supplied proof or reconstructs native retry events from counts.
export function verifiedFallbackTransport({receipt:r,proof:p,policy,attemptId}={}){
 const vision=policy?.routes?.vision, primary=vision?.primary, fallback=vision?.fallbacks?.[0]
 const requests=r?.parent?.requests,calls=r?.calls,h=p?.nativeHistory
 if(!attemptId||r?.scope!=='section-agent'||r.role!=='review'||r.requestedRole!=='vision'||
   r.outcome!=='completed'||r.turnOutcome!=='completed'||r.attemptId!==attemptId||r.sessionId!=='section-review-'+attemptId||
   r.requestedPolicyRevision!==policy?.revision||!route(r.requestedRoute,primary)||!route(r.actualRoute,fallback)||route(primary,fallback)||
   p?.attemptId!==attemptId||p.sessionId!==r.sessionId||p.role!=='review'||p.policyRevision!==policy.revision||
   r.parent?.status!=='recorded'||requests?.length!==2||!Array.isArray(calls)||![3,4].includes(calls.length)||
   !empty(h?.searches)||!empty(h?.prunes)||!empty(h?.compactions)||r.calculations?.length||r.webFetches?.length||
   !Array.isArray(h.modelRetries)||h.modelRetries.length!==calls.length-2)return null
 const seq=[requests[0],calls[0],requests[1],...calls.slice(1)]
 if(!seq.every((x,i)=>x.sessionId===r.sessionId&&Number.isSafeInteger(x.seq)&&(i===0||x.seq>seq[i-1].seq))||
   ![requests[0],calls[0]].every(x=>route(x,primary))||
   ![requests[1],...calls.slice(1)].every(x=>route(x,fallback))||
   !Number.isSafeInteger(r.turn?.start?.seq)||!Number.isSafeInteger(r.turn?.end?.seq)||
   r.turn.start.seq>=seq[0].seq||r.turn.end.seq<=seq.at(-1).seq||r.turn.start.turn!==r.turn.end.turn)return null
 const first=h.modelRetries[0]
 for(const [i,x] of h.modelRetries.entries()){
  const old=calls[i+1],next=calls[i+2]
  if(!id.test(x?.retryId??'')||x.retryId!==first.retryId||x.retry!==i+1||x.turn!==r.turn.start.turn||
    !Number.isSafeInteger(x.step)||x.step!==first.step||
    ![x.failedSeq,x.retrySeq,x.startedSeq,x.nextCallSeq].every(Number.isSafeInteger)||
    x.failedSeq!==old.seq+1||x.retrySeq!==x.failedSeq+1||x.startedSeq!==x.retrySeq+1||
    x.nextCallSeq!==x.startedSeq+1||x.nextCallSeq!==next.seq)return null
 }
 return {providerRequests:2,providerCalls:calls.length,verifiedRetries:h.modelRetries.length}
}
