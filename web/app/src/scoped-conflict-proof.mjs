import {isDeepStrictEqual} from 'node:util'
import {hasConflictingReviewIssues} from './conflicting-review-issues.mjs'

const hash = /^[0-9a-f]{64}$/u

// Classifies the frozen failed response only. Never derives a review decision.
export function signedConflictProof({archive,attempt,projectId,taskId,candidateHash,policyRevision,digest}) {
 const {receipt,failure}=attempt??{}, proof=archive?.proof
 if(attempt?.role!=='review'||attempt.taskId!==taskId||attempt.state!=='failed'||
   attempt.result!==null||failure?.code!=='SECTION_INVALID'||failure.uncertain!==false||
   receipt?.scope!=='section-agent'||receipt.role!=='review'||receipt.outcome!=='completed'||
   receipt.attemptId!==attempt.id||receipt.sessionId!=='section-review-'+attempt.id||
   receipt.requestedPolicyRevision!==policyRevision||!receipt.parent?.requests?.length||
   !receipt.calls?.length||!isDeepStrictEqual(archive?.execution,receipt)||
   proof?.projectId!==projectId||proof.attemptId!==attempt.id||proof.role!=='review'||
   proof.sessionId!==receipt.sessionId||proof.policyRevision!==policyRevision||
   ![proof.transcriptHash,proof.promptHash,proof.responseHash].every(h=>typeof h==='string'&&hash.test(h))||
   proof.promptHash!==failure.promptHash||proof.responseHash!==failure.responseHash||
   typeof archive.prompt!=='string'||typeof archive.response!=='string'||
   digest(archive.prompt)!==proof.promptHash||digest(archive.response)!==proof.responseHash||
   !Array.isArray(archive.materialReads)||archive.materialReads.length||
   !Array.isArray(archive.webReads)||archive.webReads.length||
   !hasConflictingReviewIssues(archive.response,taskId,candidateHash))return null
 return {attemptId:attempt.id,transcriptHash:proof.transcriptHash,promptHash:proof.promptHash,responseHash:proof.responseHash}
}
