const routeMatches=(a,b)=>!!b?.provider&&!!b?.model&&a?.provider===b.provider&&a?.model===b.model
// This authenticates accounting topology, not the content or a passing result.
// The platform must separately bind final raw JSON to the archived transcript.
export function configuredVisionTransport({receipt:r,policy,attemptId}){
 const v=policy?.routes?.vision
 const a=r?.parent?.requests,b=r?.calls
 if(!r||r.scope!=='section-agent'||r.role!=='review'||r.requestedRole!=='vision'||r.outcome!=='completed'||
    r.turnOutcome!=='completed'||!attemptId||r.attemptId!==attemptId||r.sessionId!=='section-review-'+attemptId||
    r.requestedPolicyRevision!==policy?.revision||!routeMatches(r.requestedRoute,v?.primary)||
    !Array.isArray(a)||!Array.isArray(b)||a.length<1||a.length>2||a.length!==b.length)return null
 const chain=[v.primary,v.fallbacks?.[0]].slice(0,a.length)
 if(chain.length===2&&routeMatches(chain[0],chain[1]))return null
 const ordered=a.map((q,i)=>[q,b[i]]).flat()
 if(!ordered.every((q,i)=>q?.sessionId===r.sessionId&&Number.isSafeInteger(q.seq)&&(i===0||q.seq>ordered[i-1].seq))||
    !a.every((q,i)=>routeMatches(q,chain[i])&&routeMatches(b[i],chain[i]))||
    !routeMatches(r.actualRoute,chain.at(-1)))return null
 return {providerRequests:a.length,providerCalls:b.length}
}
