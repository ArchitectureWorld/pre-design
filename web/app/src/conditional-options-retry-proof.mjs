import {isDeepStrictEqual as eq} from 'node:util'

/** Only a terminal response rejected by the old prompt contract can retry.
 * Callers must supply server-owned records under exact lineage and job lock. */
export function oneConditionalResearchRetry({taskId,headId,previousHeadId,oldGrant,proof,before,after,attempts}){
 if(!oldGrant?.authorizedBy||oldGrant.retry||oldGrant.sourceHead!==previousHeadId||
    oldGrant.taskId!==taskId||oldGrant.kind!=='source-only-conditional-options-v1'||!headId||headId===previousHeadId||
    !proof||!Array.isArray(oldGrant.openEdges)||!Array.isArray(before)||!Array.isArray(after)||
    before.length!==after.length||!Array.isArray(attempts)||attempts.length!==1)return null
 const {authorizedBy,...wanted}=oldGrant
 if(!eq(proof,wanted))return null
 const byId=new Map(after.map(row=>[row.taskId,row]))
 if(byId.size!==after.length||new Set(before.map(row=>row.taskId)).size!==before.length)return null
 const target=before.find(row=>row.taskId===taskId)
 if(!target||target.state!=='blocked'||target.reason!=='dependency'||target.revision!==0||
    target.researchCount!==0||target.reviewCount!==0||target.candidateId!==null||target.reviewId!==null)return null
 for(const row of before){
  const expected=row.taskId===taskId?{...row,reason:'research_failed',dependencies:oldGrant.openEdges,researchCount:1}:row
  if(!eq(byId.get(row.taskId),expected))return null
 }
 const [a]=attempts,r=a?.receipt
 if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(a?.id??'')||
    a.jobId!==headId||a.taskId!==taskId||a.role!=='research'||a.state!=='failed'||a.revision!==0||a.result!==null||
    a.failure?.code!=='SECTION_CONDITIONAL_OPTIONS_INVALID'||a.failure.uncertain!==false||
    r?.scope!=='section-agent'||r.role!=='research'||r.attemptId!==a.id||r.sessionId!=='section-research-'+a.id||
    r.turnOutcome!=='completed'||r.outcome!=='completed')return null
 return {kind:'conditional-research-prompt-v2',previousHeadId,attemptId:a.id,expectedResearchCount:1}
}
