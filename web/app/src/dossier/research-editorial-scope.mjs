import {createHash} from 'node:crypto'
import {deriveStrictCopyPreview} from '../strict-copy-preview.mjs'
const rows=async(c,sql,args)=>(await c.query(sql,args)).rows;
const digest=s=>createHash('sha256').update(s).digest('hex');
// The only candidate is the single, published, therefore inspectable exact
// strict-copy rewrite of a draft based on this exact research lineage.
export async function proveResearchEditorialScope(c,p,researchJobId,snapshot,inputs,verifiedStageDraft=null){
 if(!snapshot?.snapshotHash||!Array.isArray(snapshot.sources)||!Array.isArray(inputs?.sources))return null;
 const [visual]=await rows(c,`SELECT id,draft_id,document->>'reviewPreview' AS preview FROM workflow_visuals
  WHERE project_id=$1 ORDER BY version DESC LIMIT 1`,[p.id]);
 if(visual?.preview!=='true')return null;
 const sql=`SELECT d.id,d.version,d.project_id AS "projectId",d.job_id AS "jobId",d.document,
    j.kind AS "jobKind",j.status AS "jobStatus",j.payload,j.result
  FROM workflow_drafts d JOIN jobs j ON j.id=d.job_id AND j.project_id=d.project_id
  WHERE d.project_id=$1 AND d.id=$2`;
 const one=async id=>id?(await rows(c,sql,[p.id,id]))[0]:null;
 const current=await one(visual.draft_id);
 if(current?.payload?.copyOnlyRevision!==true||current.document?.sourceOnlyResearchJobId!==researchJobId)return null;
 const [latest]=await rows(c,'SELECT id FROM workflow_drafts WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id]);
 if(latest?.id!==current.id&&latest?.id!==verifiedStageDraft)return null;
 const prior=await one(current.document.sourceDraftId);
 if(prior?.document?.sourceOnlyResearchJobId!==researchJobId)return null;
 const [research]=await rows(c,'SELECT id,project_id AS "projectId",kind,status,payload FROM jobs WHERE project_id=$1 AND id=$2',[p.id,researchJobId]);
 const [f]=await rows(c,'SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,current.jobId]);
 const proof=deriveStrictCopyPreview({projectId:p.id,current,prior,research,frozen:f?.payload});
 const key='job:'+current.jobId, live=inputs.sources.filter(s=>s.sourceId===key);
 if(!proof||proof.researchJobId!==researchJobId||f.payload.snapshotHash!==snapshot.snapshotHash||f.payload.inputHash!==snapshot.inputHash||
    snapshot.sources.some(s=>s.sourceId===key)||live.length!==1||live[0].kind!=='conversation'||live[0].jobId!==current.jobId||
    live[0].intent!=='requirement'||typeof current.payload.text!=='string'||!current.payload.text.trim()||
    live[0].text!==current.payload.text||live[0].sha256!==digest(current.payload.text))return null;
 return {binding:{researchJobId,visualId:visual.id,draftId:current.id,copyJobId:current.jobId,sourceId:key,
  sourceHash:live[0].sha256,snapshotHash:snapshot.snapshotHash,documentDigest:proof.documentDigest},
  projectedInputs:{...inputs,sources:inputs.sources.filter(s=>s.sourceId!==key)}};
}

