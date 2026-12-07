// Only for the exact built-in independent-review grant, after frozen provenance
// checks and before the existing, unchanged transactional section validator.
const sha256=/^[0-9a-f]{64}$/u
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu
const positions=(x,min,max)=>Array.isArray(x)&&x.length>=min&&x.length<=max
  &&x.every(n=>Number.isSafeInteger(n)&&n>=0)&&new Set(x).size===x.length
function followsMixedGrant(prior,grant,currentContract){
  const last=prior.sectionRecovery?.authorizedReviewRevision
  if(grant.sourceResearchCount!==4||grant.gapTargets!==undefined||!positions(grant.targets,1,1)||!last)return false
  return last.sourceResearchCount===undefined
    &&allowsMixedFrozenSectionAmendment(prior,last,currentContract)
    &&prior.sectionRecovery.contractHash===currentContract&&uuid.test(prior.sectionRecovery.jobId??'')
    &&typeof last.authorizedBy==='string'&&last.authorizedBy.length>0
    &&last.taskId===grant.taskId&&last.sourceRevision+1===grant.sourceRevision
    &&last.sourceCandidateId!==grant.sourceCandidateId&&last.reviewAttemptId!==grant.reviewAttemptId
    &&last.sourceMaterialIds[0]===grant.sourceMaterialIds?.[0]
    &&!last.targets.includes(grant.targets[0])
}
export function allowsMixedFrozenSectionAmendment(prior,grant,currentContract){
  return !!(prior?.projectSourceOnly===true&&prior.sectionResearchOnly===true
    &&!prior.generatePresentation&&!prior.publicResearch&&!prior.automaticPublicResearch
    &&prior.policyResearch===false&&(!prior.publicEvidence||Array.isArray(prior.publicEvidence)&& !prior.publicEvidence.length)
    &&sha256.test(currentContract??'')&&prior.sectionContractHash===currentContract
    &&grant&&grant.mode===undefined&&!grant.consistency
    &&typeof grant.taskId==='string'&&grant.taskId.length>0
    &&uuid.test(grant.reviewAttemptId??'')&&uuid.test(grant.sourceCandidateId??'')
    &&sha256.test(grant.sourceCandidateHash??'')&&Number.isSafeInteger(grant.sourceRevision)&&grant.sourceRevision>=0
    &&grant.allowAnswer===false&&!grant.allowOriginalRead&&!grant.allowAppendGaps
    &&grant.answerLine===undefined&&grant.answerLines===undefined
    &&Array.isArray(grant.sourceMaterialIds)&&grant.sourceMaterialIds.length===1
    &&uuid.test(grant.sourceMaterialIds[0]??'')
    &&(grant.sourceResearchCount===undefined&&positions(grant.targets,1,2)&&positions(grant.gapTargets,1,2)
        &&grant.targets.length+grant.gapTargets.length<=3 || followsMixedGrant(prior,grant,currentContract)))
}

// Reviewed one-way migration of the request envelope only. Never substitute
// this for matching the original stored policy, input fingerprint or plan.
const frozenAnswerFrom='5f8ac5b09c398fbfa267ad0506f02a651e31995dbaffb6291b378ddb7e458172'
const frozenAnswerTo='8430d409e67c9362251c28c63485583c03698afba56fb0838802e3eba40dab24'
const answerContractCompatible=(from,to)=>from===to||from===frozenAnswerFrom&&to===frozenAnswerTo
export function allowsFrozenSourceAnswerAmendment(prior,grant,currentContract){
 return !!(prior?.projectSourceOnly===true&&prior.sectionResearchOnly===true&&!prior.generatePresentation&&
   !prior.publicResearch&&!prior.automaticPublicResearch&&prior.policyResearch===false&&
   (!prior.publicEvidence||Array.isArray(prior.publicEvidence)&&!prior.publicEvidence.length)&&
   sha256.test(currentContract??'')&&answerContractCompatible(prior.sectionContractHash,currentContract)&&Number.isSafeInteger(prior.baseRevision)&&prior.baseRevision>=0&&
   grant?.answerSentences===true&&grant.consistency===true&&grant.mode===undefined&&
   typeof grant.taskId==='string'&&grant.taskId.length>0&&uuid.test(grant.reviewAttemptId??'')&&
   uuid.test(grant.sourceCandidateId??'')&&sha256.test(grant.sourceCandidateHash??'')&&
   Number.isSafeInteger(grant.sourceRevision)&&grant.sourceRevision>=0&&grant.sourceResearchCount===3&&
   grant.allowAnswer===true&&Array.isArray(grant.targets)&&grant.targets.length===0&&
   !grant.allowOriginalRead&&!grant.allowAppendGaps&&!grant.gapTargets&&grant.answerLine===undefined&&grant.answerLines===undefined&&
   Array.isArray(grant.sourceMaterialIds)&&grant.sourceMaterialIds.length===1&&uuid.test(grant.sourceMaterialIds[0]??''))
}
