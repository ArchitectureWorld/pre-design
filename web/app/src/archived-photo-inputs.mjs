import {carryArchivedPhotoCompanion} from './archived-photo-companion.mjs'
import {prepareArchivedStandalonePhoto,placeArchivedSpatialPhoto} from './archived-standalone-photo.mjs'
import {resolveSourcePhotoReview} from './source-only-photo-preview-job.mjs'

const one=rows=>rows.length===1?rows[0]:null

// All facts come from the same project's persisted workflow; do not accept
// evidence, model observations or review status from the caller.
export async function prepareArchivedPhotoRevision({p,target,conn,dossierStore,readPinnedInputs}){
 if(target.archiveVisualId===target.visualId)return null
 const selection={projectId:p.id,draftId:target.draftId,visualId:target.visualId,
  pageId:target.pageId,materialId:target.materialId,mode:'split-table-companion'}
 const bound=await readPinnedInputs(selection)
 const ready=target.layoutMode==='inline-spatial'
  ?bound&&prepareArchivedStandalonePhoto(bound,selection)
  :await resolveSourcePhotoReview(selection,async()=>bound)
 if(!ready?.plan.companion)return null

 const old=one((await conn.query(`SELECT v.document AS visual,d.document AS draft,d.job_id AS "writerId",
   j.result->'originalPhotoMatch' AS match
   FROM workflow_visuals v
   JOIN workflow_drafts d ON d.project_id=v.project_id AND d.id=v.draft_id
   JOIN jobs j ON j.project_id=d.project_id AND j.id=d.job_id
   WHERE v.project_id=$1 AND v.id=$2 AND v.document->'reviewPreview'='true'::jsonb
     AND d.outline_version=$3 AND d.input_hash=$4
     AND j.kind='workflow' AND j.status IN ('partial','completed')`,
   [p.id,target.archiveVisualId,bound.draft.outlineVersion,bound.draft.inputHash])).rows)
 const archivedSource=old?.draft?.sourceOnlyResearchJobId
 const currentSource=ready.plan.bindingProof.sourceResearchId
 const task=ready.plan.companion.request.taskId
 if(!archivedSource||old.match?.blockId!==task||old.match?.materialId!==target.materialId||
   old.match?.sourceHash!==bound.asset.sha256)return null
 await dossierStore.assertLayoutSourceCurrent(p,archivedSource,conn)
 await dossierStore.assertLayoutSourceCurrent(p,old.writerId,conn)
 const {rows:cards}=await conn.query(`SELECT t.job_id AS "jobId",t.task_id AS "taskId",t.state,
   t.candidate_id AS "candidateId",t.review_id AS "reviewId",a.result->>'candidateHash' AS "candidateHash",
   a.result->'finding' AS finding,a.result->'evidence' AS evidence
   FROM pd_section_agent_tasks t JOIN pd_section_agent_runs r ON r.job_id=t.job_id
   JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
   JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
   WHERE r.project_id=$1 AND r.owner_id=$2 AND r.outline_version=$3
     AND t.job_id=ANY($4::uuid[]) AND t.task_id=$5 AND t.state='approved'
     AND r.status IN ('partial','completed') AND j.status=r.status AND j.kind='workflow'
     AND j.payload->>'researchContinuationVersion'='1'
     AND j.payload->>'sectionResearchOnly'='true' AND j.payload->>'projectSourceOnly'='true'
     AND coalesce(j.payload->>'policyResearch','false')='false'
     AND coalesce(j.payload->>'publicResearch','false')='false'
     AND coalesce(j.payload->>'automaticPublicResearch','false')='false'
     AND coalesce(j.payload->>'scopedResearch','false')='false'
     AND (j.payload->'publicEvidence' IS NULL OR j.payload->'publicEvidence'='[]'::jsonb)`,
   [p.id,p.owner_id,bound.draft.outlineVersion,[archivedSource,currentSource],task])
 const card=id=>{
  const row=one(cards.filter(entry=>entry.jobId===id))
  if(!row)return null
  const {jobId,...record}=row
  return record
 }
 const prior={...old.visual,id:target.archiveVisualId,projectId:p.id}
 const archivePage=one((prior.pages??[]).filter(page=>page.blockId===task&&page.itemId===task+'-item-'+old.match.pagePosition))
 const compiledAsset=one((archivePage?.nativeAssets?.images??[]).filter(image=>image.materialId===target.materialId))
 const change=carryArchivedPhotoCompanion({companion:ready.plan.companion,projectId:p.id,prior,match:old.match,
  oldCard:card(archivedSource),newCard:card(currentSource),newEvidence:bound.visual.evidence,
  asset:{...bound.asset,id:target.materialId},compiledAsset,evidencePhrase:target.evidencePhrase})
 if(target.layoutMode==='inline-spatial')return placeArchivedSpatialPhoto(ready,change,bound.visual.pages.find(page=>page.id===target.pageId))
 return change?{change:{...change,expectedScopeHash:ready.scopeHash},bindingProof:ready.plan.bindingProof}:null
}
