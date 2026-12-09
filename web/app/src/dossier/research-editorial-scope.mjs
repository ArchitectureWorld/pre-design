import {exactStageBase,isFirstReviewedStageWriter} from './reviewed-stage-input.mjs'
import {checkedStagePreview} from './reviewed-stage-preview.mjs'
import {recognizeStageSuccessor} from './stage-successor-scope.mjs'
import {checkArchivedResearchLineage} from '../archived-research-lineage.mjs'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {deriveStrictCopyPreview} from '../strict-copy-preview.mjs'
const rows=async(c,sql,args)=>(await c.query(sql,args)).rows;
const digest=s=>createHash('sha256').update(s).digest('hex');
// The only candidate is the single, published, therefore inspectable exact
// strict-copy rewrite of a draft based on this exact research lineage.
export async function proveResearchEditorialScope(c,p,researchJobId,snapshot,inputs,verifiedStageDraft=null){
 if(!snapshot?.snapshotHash||!Array.isArray(snapshot.sources)||!Array.isArray(inputs?.sources))return null;
 let [visual]=await rows(c,`SELECT id,version,draft_id,document->>'reviewPreview' AS preview,document FROM workflow_visuals
  WHERE project_id=$1 ORDER BY version DESC LIMIT 1`,[p.id]);
 if(visual?.preview!=='true')return null;
 const sql=`SELECT d.id,d.version,d.project_id AS "projectId",d.job_id AS "jobId",d.document,
    j.kind AS "jobKind",j.status AS "jobStatus",j.payload,j.result
  FROM workflow_drafts d JOIN jobs j ON j.id=d.job_id AND j.project_id=d.project_id
  WHERE d.project_id=$1 AND d.id=$2`;
 const one=async id=>id?(await rows(c,sql,[p.id,id]))[0]:null;
 let current=await one(visual.draft_id);
 const [latest]=await rows(c,'SELECT id FROM workflow_drafts WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id]);
 // Check each actually published predecessor back to the immutable copy receipt.
 // An explicitly checked unpublished draft may sit ahead of the current visual.
 const publishedDraftId=current?.id, walked=[], seen=new Set();
 if(latest?.id!==publishedDraftId&&latest?.id!==verifiedStageDraft)return null;
 if(verifiedStageDraft!==null&&latest?.id!==verifiedStageDraft)return null;
 while(current&&current.payload?.copyOnlyRevision!==true){
  if(walked.length>=32||seen.has(current.id))return null;
  seen.add(current.id);
  const body=current.payload,b=body?.reviewedStageInput;
  const parentVisualId=b?.base?.visualId??b?.scope?.visualId, parentDraftId=b?.base?.draftId??b?.scope?.draftId;
  if(!isFirstReviewedStageWriter(body)||body.approvedSourceJobId!==b?.researchJobId||
     b.scope?.researchJobId!==researchJobId||b.scope.snapshotHash!==snapshot.snapshotHash||
     (b.base&&!exactStageBase(b.base))||current.id!==visual.draft_id||visual.document?.sourceVisualId!==parentVisualId)return null;
  const [old]=await rows(c,`SELECT id,version,draft_id,document->>'reviewPreview' AS preview,document FROM workflow_visuals
    WHERE project_id=$1 AND id=$2`,[p.id,parentVisualId]);
  const parent=await one(old?.draft_id);
  if(!parent||parent.id!==parentDraftId||(!b.base&&(parent.payload?.copyOnlyRevision!==true||b.scope.copyJobId!==parent.jobId)))return null;
  if(b.base&&(parent.payload?.reviewedStageInput?.researchJobId!==b.base.researchJobId||
     digest(JSON.stringify(parent.document))!==b.base.documentDigest))return null;
  const [f]=await rows(c,'SELECT payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2',[p.id,current.jobId]);
  const [run]=await rows(c,`SELECT r.continuation_id FROM pd_section_agent_runs r JOIN projects p ON p.id=r.project_id AND p.owner_id=r.owner_id
    WHERE r.project_id=$1 AND r.job_id=$2`,[p.id,b.researchJobId]);
  if(!run||!await checkArchivedResearchLineage(c,p.id,b.researchJobId,researchJobId,run.continuation_id))return null;
  const tasks=await rows(c,'SELECT task_id AS "taskId",state FROM pd_section_agent_tasks WHERE job_id=$1 ORDER BY position',[b.researchJobId]);
  const checkedStage=checkedStagePreview({projectId:p.id,draftId:current.id,tasks,row:{...current,baseVersion:parent.version,
    outlineVersion:current.document.outlineVersion,inputHash:current.document.inputHash,frozen:f?.payload}});
  const receipts=await rows(c,`SELECT result FROM workflow_visual_requests WHERE project_id=$1 AND result->>'id'=$2 LIMIT 2`,[p.id,visual.id]);
  const html=visual.document?.renderedHtml;
  if(receipts.length!==1||!recognizeStageSuccessor({publication:visual,old,receipt:receipts[0].result,checkedStage,
    stage:{id:current.id,baseDraftId:body.baseDraftId,approvedTaskCount:current.result?.approvedTaskCount,deferredTaskCount:current.result?.deferredTaskCount},
    htmlMatches:typeof html==='string'&&digest(JSON.stringify(html))===visual.document.renderedHtmlHash}))return null;
  walked.push({scope:b.scope,base:{draftId:current.id,visualId:visual.id,researchJobId:b.researchJobId,
    documentDigest:digest(JSON.stringify(current.document))},approvedTaskIds:tasks.filter(t=>t.state==='approved').map(t=>t.taskId)});
  current=parent;visual=old;
 }
 if(current?.payload?.copyOnlyRevision!==true||current.document?.sourceOnlyResearchJobId!==researchJobId)return null;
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
 const binding={researchJobId,visualId:visual.id,draftId:current.id,copyJobId:current.jobId,sourceId:key,
  sourceHash:live[0].sha256,snapshotHash:snapshot.snapshotHash,documentDigest:proof.documentDigest};
 if(walked.some(v=>!equal(v.scope,binding)))return null;
 return {binding,...(walked.length?{successor:walked[0].base,approvedTaskIds:walked[0].approvedTaskIds}:{}),
  projectedInputs:{...inputs,sources:inputs.sources.filter(s=>s.sourceId!==key)}};
}

