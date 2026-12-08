import {isDeepStrictEqual as same} from 'node:util'
import {approvedQualificationScope} from './historical-qualification-scope.mjs'
import {qualifyWriterPlan} from './repair-writer.mjs'
import {verifiedThresholdRebase} from './threshold-qualified-rebase.mjs'
export async function openQualifiedWriter({query,project,target,digest,completedDraftId}){
 if(!target||!project?.id||!project.owner_id||typeof digest!=='function'||!Array.isArray(target.targets))return null
 const [latest]=await query('SELECT id,job_id,document FROM workflow_drafts WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[project.id])
 let head=latest
 if(completedDraftId){
  if(latest?.id!==completedDraftId||latest.document?.sourceDraftId!==target.draftId)return null
  ;[head]=await query('SELECT id,job_id,document FROM workflow_drafts WHERE project_id=$1 AND id=$2',[project.id,target.draftId])
 }
 if(head?.id!==target.draftId||head.document?.id!==head.id||
    !head.document.sourceOnlyResearchJobId||head.document.research?.reviewStatus!=='approved')return null
 const [visual]=await query('SELECT id,draft_id,document FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[project.id])
 if(visual?.id!==target.visualId||visual.draft_id!==head.id||visual.document?.draftId!==head.id)return null
 const threshold=target.targets.length>0&&target.targets.every(t=>t.thresholdOnly===true)
 if(threshold!==!!target.thresholdRebase)return null
 const peer=threshold?await verifiedThresholdRebase({query,project,target,head,visual}):null
 if(threshold&&!peer)return null
 const [proof]=await query(`SELECT t.task_id,t.state,j.status job_status,j.payload->'publishedReview' selection,j.payload->'projectSourceOnly' project_source_only,
  j.payload->>'outlineInputHash' AS input_hash,z.outline_version,a.result candidate,w.result independent
  FROM pd_section_agent_tasks t JOIN pd_section_agent_runs z ON z.job_id=t.job_id AND z.project_id=$1 AND z.owner_id=$2
  JOIN jobs j ON j.id=z.job_id AND j.project_id=z.project_id AND (j.owner_id IS NULL OR j.owner_id=z.owner_id)
  JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.job_id=j.id AND a.role='research' AND a.state='saved'
  JOIN pd_section_agent_attempts w ON w.id=t.review_id AND w.job_id=j.id AND w.role='review' AND w.state='saved'
  WHERE t.job_id=$3 AND t.task_id=$4`,[project.id,project.owner_id,target.reviewJobId,target.blockId])
 if(proof?.job_status!=='completed'||proof.state!=='approved'||proof.project_source_only!==true||
    proof.task_id!==target.blockId||!same(proof.selection,{draftId:peer?.originalDraftId??head.id,blockIds:[target.blockId]})||
    proof.outline_version!==head.document.outlineVersion||proof.input_hash!==head.document.inputHash||
    proof.independent?.decision!=='pass'||proof.independent?.modelDecision!=='pass'||proof.independent.issues?.length||
    !proof.candidate||typeof target.candidateHash!=='string'||target.candidateHash!==proof.candidate.candidateHash)return null
 const {candidateHash,...bare}=proof.candidate
 if(digest(bare)!==candidateHash)return null
 const draft={...head.document,projectId:project.id,ownerId:project.owner_id}
 const choice={...target,projectId:project.id,ownerId:project.owner_id}
 const approved={projectId:project.id,ownerId:project.owner_id,draftId:head.id,taskId:proof.task_id,completed:true,approved:true,reviewPass:true,candidate:proof.candidate}
 const scope=approvedQualificationScope({draft,proof:approved,choice})
 if(!scope)return null
 const sourceItems=visual.document.pages.filter(pg=>pg.itemId===target.itemId)
 const oldItem=head.document.blocks.find(b=>b.id===target.blockId)?.items.find(i=>i.id===target.itemId)
 const [page]=sourceItems
 if(sourceItems.length!==1||page.id!==target.pageId||page.blockId!==target.blockId||
    !page.nativeLayout||page.tablePart||page.contentMappingSource||!same(page.item,oldItem))return null
 const plan=qualifyWriterPlan({draft:head.document,scope,evidence:head.document.evidence,targets:target.targets})
 return plan?{plan,draft:head.document,sourceWriterJobId:head.job_id,reviewJobId:target.reviewJobId}:null
}
