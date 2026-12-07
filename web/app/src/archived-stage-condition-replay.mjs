import {isDeepStrictEqual} from 'node:util'
import {hadFutureConditionFalsePositive} from './workflow-public-copy.mjs'
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const hex=/^[0-9a-f]{64}$/u
const priorRejection=/^图文交付检查退回 1 处。章节目录 (0[1-9]|1[01]) 的第([1-9]|1[0-3])节。调研安排。/u

// The proposed job and archive rows are server reads, not client-supplied documents.
export function authorizeStageConditionReplay({projectId,jobPayload,archive,currentDraft,currentPolicy}){
 const p=archive?.payload, rejected=priorRejection.exec(archive?.error??'')
 if(!uuid.test(projectId)||archive?.projectId!==projectId||archive.kind!=='workflow'||archive.status!=='failed'||
    archive.hasDraft||!rejected||!uuid.test(jobPayload?.approvedSourceJobId)||!hex.test(jobPayload.inputFingerprint)||
    !hex.test(jobPayload.outlineInputHash)||!currentPolicy||!isDeepStrictEqual(archive.policySnapshot,currentPolicy)||
    !p?.sectionAgents||p.projectSourceOnly!==true||p.allowStageDraft!==true||p.researchContinuationVersion!==1||
    p.generatePresentation||p.publicResearch||p.automaticPublicResearch||p.policyResearch||p.sectionResearchOnly||
    p.repairSourceDraftJobId||p.matchStagePhotoDraftId||p.replayConditionArchiveJobId||p.proofreadDraftId||
    p.approvedSourceJobId!==jobPayload.approvedSourceJobId||p.inputFingerprint!==jobPayload.inputFingerprint||
    p.outlineInputHash!==jobPayload.outlineInputHash||p.outlineVersion!==jobPayload.outlineVersion||
    p.baseRevision!==jobPayload.baseRevision||!currentDraft||currentDraft.stale||
    currentDraft.id!==jobPayload.baseDraftId||!uuid.test(p.baseDraftId)||
    (p.baseDraftId!==currentDraft.id&&p.baseDraftId!==currentDraft.sourceDraftId))return null
 return {archiveJobId:archive.id,blockId:'outline-'+rejected[1]+'-'+rejected[2]}
}

// Reject rather than modifying the archive. Reuse is allowed only after the old
// judgement is shown to have been exactly the newly corrected policy check.
export function preservedStageConditionResponse({response,webReads,grant,decode}){
 if(!grant||typeof response!=='string'||!Array.isArray(webReads)||webReads.length||
   Buffer.byteLength(response)>1_000_000||typeof decode!=='function')return null
 let parsed
 try{parsed=decode(response)}catch{return null}
 if(!parsed||!Array.isArray(parsed.blocks))return null
 const matched=parsed.blocks.filter(block=>block.id===grant.blockId)
 const text=matched[0]?.sectionText
 if(matched.length!==1||typeof text!=='string'||
    !hadFutureConditionFalsePositive(text))return null
 return response
}
