
import {createHash} from 'node:crypto'
import {packageDigest} from './layout-library/contract.mjs'
import {proveUntouchedPeerReview} from './peer-review-bridge.mjs'

// Rebuild the binding from authenticated persisted rows, not client proofs.
export async function verifiedThresholdRebase({query,project,target,head,visual}){
 const rb=target?.thresholdRebase
 if(!rb||head?.id!==target.draftId||visual?.id!==target.visualId||head.document?.sourceDraftId!==rb.reviewedDraftId||
    !head.job_id||!project?.id||!project.owner_id)return null
 const [predecessor]=await query(`SELECT id,kind,status,owner_id,payload,result FROM jobs WHERE project_id=$1 AND id=$2`,[project.id,head.job_id])
 const t=predecessor?.payload?.qualification
 if(predecessor?.kind!=='workflow'||predecessor.status!=='completed'||(predecessor.owner_id&&predecessor.owner_id!==project.owner_id)||
    !predecessor.payload.qualificationHistoryCarryOf||predecessor.result?.workflowDraftId!==head.id||t?.draftId!==rb.reviewedDraftId||
    !t.visualId||!t.pageId||!t.blockId||t.blockId===target.blockId||t.pageId===target.pageId||visual.document.sourceVisualId!==t.visualId)return null
 const [older]=await query('SELECT id,job_id,document FROM workflow_drafts WHERE project_id=$1 AND id=$2',[project.id,rb.reviewedDraftId])
 const [olderVisual]=await query("SELECT id,draft_id,document-'renderedHtml' AS document FROM workflow_visuals WHERE project_id=$1 AND id=$2",[project.id,t.visualId])
 const [receipt]=await query('SELECT fingerprint,result FROM workflow_visual_requests WHERE project_id=$1 AND request_id=$2',[project.id,rb.previewRequestId])
 const sourcePage=olderVisual?.document?.pages?.find(x=>x.id===t.pageId)
 if(older?.document?.id!==rb.reviewedDraftId||olderVisual?.id!==t.visualId||olderVisual.draft_id!==older.id||!sourcePage||
    receipt?.result?.id!==visual.id||receipt.result.draftId!==head.id||receipt.result.reviewPreview!==true)return null
 const body={requestId:rb.previewRequestId,baseRevision:predecessor.payload.baseRevision,draftId:head.id,
  qualifiedRefresh:{sourceVisualId:t.visualId,pageId:t.pageId,bindingRevision:olderVisual.document.layoutBindingRevision,expectedItemDigest:packageDigest(sourcePage.item)},reviewPreview:true}
 if(createHash('sha256').update(JSON.stringify(body)).digest('hex')!==receipt.fingerprint)return null
 return proveUntouchedPeerReview({old:older.document,current:head.document,oldVisual:olderVisual.document,currentVisual:visual.document,
  selectedBlockId:target.blockId,selectedPageId:target.pageId,predecessor:{kind:'verified-qualified-refresh',
  sourceVisualId:t.visualId,sourceDraftId:t.draftId,draftId:head.id,visualId:visual.id,blockId:t.blockId,pageId:t.pageId}})
}
