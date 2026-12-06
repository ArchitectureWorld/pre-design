export const DRAFT_GRAPH_ARCHIVE_RECEIPT_SQL=`
SELECT j.id,j.kind,j.status,j.payload->'archivedCarry' AS archive,
 j.payload->>'baseDraftId' AS base,j.result->>'workflowDraftId' AS saved_draft,
 j.result->>'workflowVersion' AS saved_version,j.result->>'archiveResponseHash' AS response_hash,
 j.result->>'archivedCarrySourceJobId' AS source_id,j.result->'modelCalls' AS model_calls,
 src.kind AS source_kind,src.status AS source_status,
 d.document->>'sourceDraftId' AS saved_base
FROM workflow_drafts d JOIN jobs j ON j.project_id=d.project_id AND j.id=d.job_id
LEFT JOIN jobs src ON src.project_id=j.project_id AND src.id::text=j.payload#>>'{archivedCarry,sourceJobId}'
WHERE d.project_id=$1 AND d.id=$2 AND d.job_id=$3`;
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const fingerprint=/^[a-f0-9]{64}$/u;
export function frozenDraftGraphJob(draft,receipt){
 if(!draft||!receipt||!id.test(draft.id??'')||!id.test(draft.jobId??'')||receipt.id!==draft.jobId||receipt.kind!=='workflow')return null;
 if(receipt.archive===null)return draft.jobId;
 const a=receipt.archive;
 if(!a||receipt.status!=='completed'||receipt.saved_draft!==draft.id||receipt.saved_version!==String(draft.version)||
    !id.test(receipt.base??'')||receipt.saved_base!==receipt.base||draft.sourceDraftId!==receipt.base||
    !id.test(a.sourceJobId??'')||a.sourceJobId===draft.jobId||a.sourceJobId!==receipt.source_id||
    !fingerprint.test(a.responseHash??'')||a.responseHash!==receipt.response_hash||receipt.model_calls!==0||
    receipt.source_kind!=='workflow'||receipt.source_status!=='failed')return null;
 return a.sourceJobId;
}