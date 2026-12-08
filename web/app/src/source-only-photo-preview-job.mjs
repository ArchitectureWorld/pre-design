import {originalPhotoMatchPrompt} from './source-only-photo-match.mjs'
import {applyPhotoOnlyPreview, preparePhotoOnlyPreview} from './source-only-photo-preview-proof.mjs'
import {sourceOnlyPreviewOk} from './media-gate.mjs'

export const SOURCE_PHOTO_JOB='source-photo-review'
const contractVersion=1
const requestPrefix='original-photo-v1-'
const bad=code=>Object.assign(new Error('原图复核未发布，原预览保留。'),{code,statusCode:409})

/**
 * Call from the authenticated project endpoint. Only IDs/page selector come from that endpoint.
 * Dossier currency, completed source-card review and asset registry checks are performed in
 * readPinnedInputs against the same project inside the server's queue lock.
 */
export async function resolveSourcePhotoReview({projectId,draftId,visualId,pageId,materialId,mode,anchorSelector},readPinnedInputs){
 const target={projectId,draftId,visualId,pageId,materialId, ...(mode?{mode}:{}),...(anchorSelector?{anchorSelector}:{})}
 const bound=await readPinnedInputs(target)
 if(bound?.projectId!==projectId||bound.draft?.id!==draftId||bound.visual?.id!==visualId||
    bound.asset?.materialId!==materialId||!sourceOnlyPreviewOk(bound.draft,draftId))return null
 const plan=preparePhotoOnlyPreview({...bound,targetPageId:pageId,mode,anchorSelector})
 return plan&&{target,plan,requestId:requestPrefix+plan.scopeHash,scopeHash:plan.scopeHash,contractVersion}
}

/**
 * A normal scheduled source-photo-review job; worker invocation is supplied by the existing
 * configured DSH layout role. claimAttempt must durably claim the running job before DSH,
 * comparing scope and writing an attempt token in one update. Neither a timeout, worker
 * exception, nor a persistence failure makes that token reusable.
 */
export async function runSourcePhotoReview(job,{readPinnedInputs,readVerifiedImage,claimAttempt,runVision,finishAttempt,signal}){
 if(job?.kind!==SOURCE_PHOTO_JOB||job.status!=='running'||job.payload?.contractVersion!==contractVersion||
    job.payload.target?.projectId!==job.projectId||!job.policySnapshot)throw bad('PHOTO_INVALID_JOB')
 const {target,scopeHash}=job.payload
 const check=async()=>{
  signal?.throwIfAborted()
  const now=await resolveSourcePhotoReview(target,readPinnedInputs)
  if(!now||now.scopeHash!==scopeHash||now.requestId!==job.requestId)throw bad('PHOTO_SCOPE_CHANGED')
  return now.plan
 }
 const plan=await check()
 const image=await readVerifiedImage(target,plan.bindingProof.exactAsset,signal)
 if(!image)throw bad('PHOTO_SOURCE_UNAVAILABLE')
 // Recheck between slow image IO and the reservation; stale work must not reach DSH.
 await check()
 if(!await claimAttempt({id:job.id,projectId:job.projectId,scopeHash}))throw bad('PHOTO_ATTEMPT_ALREADY_CLAIMED')
 signal?.throwIfAborted()
 const result=await runVision({jobId:job.id,prompt:originalPhotoMatchPrompt(plan.plan),images:[image],
   modelRole:'vision',policy:job.policySnapshot,signal})
 const current=await check()
 const record={id:job.id,kind:SOURCE_PHOTO_JOB,status:'completed',projectId:job.projectId,scopeHash,
   inputAsset:current.bindingProof.exactAsset,response:result?.response}
 const patch=applyPhotoOnlyPreview(current,record)
 // Store only on the private/internal job receipt table; never expose observation text in report.
 // The finish implementation may drop response for irrelevant or malformed decisions.
 if(!await finishAttempt({id:job.id,projectId:job.projectId,scopeHash,receipt:patch?record:null}))
  throw bad('PHOTO_RECEIPT_NOT_SAVED')
 return {scopeHash,status:patch?'matched':'not-paired',modelCalls:1}
}
