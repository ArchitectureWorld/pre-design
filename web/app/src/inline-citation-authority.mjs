import {isDeepStrictEqual} from 'node:util'
import {prepareInlineCitationEditorial} from './inline-citation-editorial.mjs'

export const citationRepairMode='source-only-inline-citation-v1'
export function isOriginalMaterialsLane(p){
 return p?.projectSourceOnly===true&&p.sectionResearchOnly===true&&p.policyResearch===false&&
  !p.generatePresentation&&!p.publicResearch&&!p.automaticPublicResearch&&!p.publicEvidence
}

// Input has already been narrowed by same project / policy / scope / revision SQL.
// The final store must reconstruct this frame, not trust the dispatched candidate.
export function prepareCitationAmendment(row,evidence,{digest,recoverArchive,validateReview}){
 if(!row||!isOriginalMaterialsLane(row.payload)||!isOriginalMaterialsLane(row.sourcePayload))return
 const {candidate,review,replay,reviewSource,failure}=row
 if(!candidate||candidate.finding?.taskId!==row.taskId||row.spec?.id!==row.taskId||
    !Number.isSafeInteger(row.sourceRevision)||row.sourceRevision<0||
    !Number.isSafeInteger(row.sourceResearchCount)||row.sourceResearchCount<1||row.sourceResearchCount>=3||
    !Number.isSafeInteger(row.sourceReviewCount)||row.sourceReviewCount<1||row.sourceReviewCount>=3||
    !isDeepStrictEqual(row.feedback,review?.issues)||!isDeepStrictEqual(review?.issues,review?.modelIssues))return
 const {candidateHash,...body}=candidate,proof=replay?.proof
 const hash=/^[a-f0-9]{64}$/u
 if(digest(body)!==candidateHash||!row.reviewAttemptId||!row.sourceCandidateId||!row.oldJobId||!row.oldReviewId||
    replay?.scope!=='section-review-replay'||replay.role!=='review'||replay.actualRoute||replay.parent||replay.calls||replay.attemptId||
    replay.sourceJobId!==row.oldJobId||replay.sourceAttemptId!==row.oldReviewId||replay.candidateHash!==candidateHash||
    proof?.attemptId!==row.oldReviewId||proof.projectId!==row.projectId||proof.role!=='review'||
    proof.policyRevision!==row.policyRevision||proof.sessionId!=='section-review-'+row.oldReviewId||
    ![proof.promptHash,proof.responseHash,proof.transcriptHash].every(h=>hash.test(h??''))||
    failure?.code!=='SECTION_INVALID'||failure.message!=='逐节模型须返回完整 JSON。'||failure.uncertain!==false||
    proof.promptHash!==failure.promptHash||proof.responseHash!==failure.responseHash||
    typeof replay.sourceResponse!=='string'||digest(replay.sourceResponse)!==proof.responseHash||
    reviewSource?.scope!=='section-agent'||reviewSource.role!=='review'||reviewSource.outcome!=='completed'||
    reviewSource.attemptId!==row.oldReviewId||reviewSource.sessionId!==proof.sessionId||reviewSource.requestedPolicyRevision!==proof.policyRevision||
    !reviewSource.actualRoute?.provider||!reviewSource.actualRoute?.model||!reviewSource.parent?.requests?.length||!reviewSource.calls?.length)return
 const checked=recoverArchive({raw:replay.sourceResponse,taskId:row.taskId,candidateHash,proof,failure,
  currentPayload:row.payload,sourcePayload:row.sourcePayload})
 if(!checked||!isDeepStrictEqual(replay.archiveNormalization,checked.normalization))return
 let authentic
 try{authentic=validateReview(checked.body,row,evidence)}catch{return}
 if(!isDeepStrictEqual(review,authentic))return
 const proposal=prepareInlineCitationEditorial({candidate,review,reviewEvidence:evidence})
 if(!proposal)return
 const updated={...body,finding:{...body.finding,answer:proposal.answer}}
 const correctedCandidateHash=digest(updated)
 const binding={mode:citationRepairMode,taskId:row.taskId,reviewAttemptId:row.reviewAttemptId,sourceCandidateId:row.sourceCandidateId,
  sourceCandidateHash:candidateHash,sourceRevision:row.sourceRevision,sourceResearchCount:row.sourceResearchCount,sourceReviewCount:row.sourceReviewCount,
  sourceJobId:row.oldJobId,sourceAttemptId:row.oldReviewId,sourceArchiveHash:proof.transcriptHash,
  normalizedReviewHash:checked.normalization.bodyHash,correctedCandidateHash,editCount:proposal.edits.length}
 return {binding,value:{...updated,candidateHash:correctedCandidateHash}}
}

