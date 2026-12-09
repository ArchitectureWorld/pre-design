import {preservesCopyOnlyPage} from './copy-only-revision.mjs'
import {publishedSectionResearch} from './published-section-research.mjs'
import {imageEditTargets,imageRevisionPrompt,applyImageEdits} from './workflow-image-revision.mjs'
import {acquirePresentationWebFigure} from './layout-library/presentation-image-sources.mjs'
import {acceptEmbeddedFigure,figureAssetKey} from './layout-library/figure-source.mjs'
import {caseStudyIssues} from './report-editorial.mjs'
import {tableRestoreInheritsSourceMode} from './workflow-table-archive-scope.mjs'
import {freezeSiteDesign,siteDesignPrompt,readSiteDesign,compileSiteSections,reuseSiteScript,SITE_DESIGN_SKILLS} from './workflow-site-design.mjs'
import {bindExistingVisualAnchors} from './presentation-page-policy.mjs'
import {compileResearchPlan,researchSkillHash} from './research-matrix.mjs'
import {sealedParallelEvidence,validParallelEvidence} from './dossier/parallel-evidence-readiness.mjs'
import {isDeepStrictEqual} from 'node:util'
import {assertProjectSourceMedia} from './media-gate.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {outlineInputHash} from './outline-contract.mjs'
import {workflowError,workflowFingerprint,workflowTargets,workflowLimitations,checkTransitionOrder,workflowPrompt,parseWorkflowResult,renderWorkflowArtifact,reportSkillHash,reportSkills} from './workflow-contract.mjs'
import {workflowBlockItems,workflowBodyMarkdown,workflowDataGaps} from './workflow-content.mjs'
import {createWorkflowVisualStore} from './workflow-visual-store.mjs'
import {clientReportPdf,presentationPdf} from './client-report.mjs'
import {sameLockedDraftCarryScope,sameCarryEvidencePrefix} from './outline-draft-carry.mjs'

const historicalMediaPending='生图尚未返回可确认的图片，已有任务可以继续查询。'
const historicalLayoutFailure='页面存在内容溢出或缺少素材，请调整分页、内容或版式；未生成新成果。'

export async function createWorkflowStore(db,{layoutLibrary,verifyLayoutPages,resolveLayoutAssets,prepareVisualMedia,runProjectAgent,acquireWebFigure=acquirePresentationWebFigure}={}){
 const query=async(sql,args=[],c=db)=> (await c.query(sql,args)).rows
 await query(`CREATE TABLE IF NOT EXISTS workflow_drafts(
  id uuid PRIMARY KEY,project_id uuid NOT NULL REFERENCES projects(id),job_id uuid NOT NULL UNIQUE REFERENCES jobs(id),
  version integer NOT NULL,outline_version integer NOT NULL,input_hash text NOT NULL,document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(project_id,version));
 CREATE TABLE IF NOT EXISTS workflow_draft_web_images(
  draft_id uuid NOT NULL REFERENCES workflow_drafts(id) ON DELETE CASCADE,asset_key text NOT NULL,asset jsonb NOT NULL,
  PRIMARY KEY(draft_id,asset_key));
 CREATE TABLE IF NOT EXISTS workflow_reviews(
  project_id uuid NOT NULL REFERENCES projects(id),draft_id uuid NOT NULL REFERENCES workflow_drafts(id),block_id text NOT NULL,
  request_id text NOT NULL,fingerprint text NOT NULL,user_id text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id,request_id));
 ALTER TABLE workflow_reviews ADD COLUMN IF NOT EXISTS item_id text;
 CREATE TABLE IF NOT EXISTS workflow_approvals(project_id uuid NOT NULL REFERENCES projects(id),draft_id uuid NOT NULL REFERENCES workflow_drafts(id),request_id text NOT NULL,fingerprint text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(project_id,request_id));`)
 const visuals=await createWorkflowVisualStore(db,{layoutLibrary,verifyLayoutPages,resolveLayoutAssets,prepareVisualMedia,runProjectAgent,currentDraft:async p=>(await current(p,false)).current})
 const visibleDraft=`(d.document->>'generationMode' IS DISTINCT FROM 'one-pass' OR d.document->>'presentationBlocked'='true'
   OR EXISTS(SELECT 1 FROM workflow_visuals v WHERE v.draft_id=d.id))`
 const latest=(p,c=db)=>query(`SELECT d.* FROM workflow_drafts d WHERE d.project_id=$1 AND ${visibleDraft} ORDER BY d.version DESC LIMIT 1`,[p.id],c).then(rows=>rows[0])
 async function hydrate(row,c=db){
  if(!row)return null
  const reviews=await query('SELECT DISTINCT block_id,item_id FROM workflow_reviews WHERE project_id=$1 AND draft_id=$2 ORDER BY block_id,item_id',[row.project_id,row.id],c)
  const approval=(await query('SELECT result FROM workflow_approvals WHERE project_id=$1 AND draft_id=$2 ORDER BY created_at DESC LIMIT 1',[row.project_id,row.id],c))[0]?.result??null
  const wholeBlockReviews=reviews.filter(r=>!r.item_id).map(r=>r.block_id)
  const reviewedItemIds=[...new Set([...reviews.flatMap(r=>r.item_id?[r.item_id]:[]),...row.document.blocks.filter(b=>wholeBlockReviews.includes(b.id)).flatMap(b=>workflowBlockItems(b).map(item=>item.id))])].sort()
  const reviewedBlockIds=row.document.blocks.filter(block=>wholeBlockReviews.includes(block.id)||workflowBlockItems(block).length&&workflowBlockItems(block).every(item=>reviewedItemIds.includes(item.id))).map(block=>block.id)
  return {...row.document,formatVersion:row.document.formatVersion??1,id:row.id,version:row.version,outlineVersion:row.outline_version,inputHash:row.input_hash,jobId:row.job_id,createdAt:new Date(row.created_at).toISOString(),reviewedBlockIds,reviewedItemIds,approval}
 }
 async function current(p,includeVisuals=true,c=db){
  const [rows,outlineRows,projectRows,files,lastJobs]=await Promise.all([
   query(`SELECT d.id,d.version,d.outline_version,d.input_hash,d.created_at,d.job_id FROM workflow_drafts d WHERE d.project_id=$1 AND ${visibleDraft} ORDER BY d.version DESC`,[p.id],c),
   query('SELECT version,input_hash,confirmed_at,job_id FROM outline_versions WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id],c),
   query('SELECT name,metadata FROM projects WHERE id=$1',[p.id],c),
   query('SELECT id,filename,relative_path,sha256 FROM materials WHERE project_id=$1 ORDER BY id',[p.id],c),
   query("SELECT id FROM jobs WHERE project_id=$1 AND kind='outline' ORDER BY created_at DESC,id DESC LIMIT 1",[p.id],c),
  ])
  const doc=rows.length?await hydrate(await latest(p,c),c):null,outline=outlineRows[0],hash=outlineInputHash(projectRows[0]??p,files)
  if(doc)doc.stale=!outline?.confirmed_at||doc.outlineVersion!==outline.version||doc.inputHash!==hash||outline.input_hash!==hash||!!lastJobs[0]&&lastJobs[0].id!==outline.job_id
  return {current:doc,history:rows.map(r=>({id:r.id,version:r.version,outlineVersion:r.outline_version,createdAt:new Date(r.created_at).toISOString(),jobId:r.job_id})),...(includeVisuals?{visuals:await visuals.current(p,doc,c)}:{})}
 }
 async function latestLayoutFailure(p,includeDraft=false,conn=db){
  // Select the latest draft first. A pending, published or unrelated newer version supersedes all older checkpoints.
  const fields=includeDraft?'d.*, j.payload AS source_payload, j.policy_snapshot AS source_policy':'d.id, d.job_id, d.outline_version, d.input_hash'
  const [row]=await query(`SELECT ${fields}, j.payload->>'inputFingerprint' AS input_fingerprint, o.confirmed_at,
    (j.status='failed' AND j.result->>'retryStage' IS NULL AND j.error=$3) IS TRUE AS resume_media,
    CASE WHEN j.payload ? 'noteTargets' THEN COALESCE(j.payload->'annotationIds','[]'::jsonb) END AS annotation_ids,
    p.name,p.metadata, (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id',m.id,'filename',m.filename,'relative_path',m.relative_path,'sha256',m.sha256)), '[]'::jsonb)
      FROM materials m WHERE m.project_id=d.project_id) AS files
   FROM (SELECT * FROM workflow_drafts WHERE project_id=$1 ORDER BY version DESC LIMIT 1) d
   JOIN jobs j ON j.id=d.job_id AND j.project_id=d.project_id
   JOIN projects p ON p.id=d.project_id
   JOIN LATERAL (SELECT version,input_hash,confirmed_at,job_id FROM outline_versions
    WHERE project_id=d.project_id ORDER BY version DESC LIMIT 1) o
    ON o.confirmed_at IS NOT NULL AND o.version=d.outline_version AND o.input_hash=d.input_hash
   LEFT JOIN LATERAL (SELECT id FROM jobs WHERE project_id=d.project_id AND kind='outline'
    ORDER BY created_at DESC,id DESC LIMIT 1) last_outline ON true
   WHERE j.kind='workflow' AND (
     (j.status='failed' AND (j.result->>'retryStage'='layout' OR (j.result->>'retryStage' IS NULL AND starts_with(j.error,$2))))
     OR (j.status='failed' AND j.result->>'retryStage' IS NULL AND j.error=$3 AND j.payload->'generatePresentation'='true'::jsonb)
     OR (j.status='interrupted' AND j.payload ? 'imageEdits' AND j.payload ? 'sourceVisualId' AND j.payload ? 'noteTargets')
   )
    AND d.document->>'generationMode'='one-pass' AND d.document->>'presentationBlocked' IS DISTINCT FROM 'true'
    AND j.payload->'baseRevision'=COALESCE(p.state->'project'->'currentRevision','0'::jsonb)
    AND j.payload->'outlineVersion'=to_jsonb(d.outline_version) AND j.payload->>'outlineInputHash'=d.input_hash
    AND (last_outline.id IS NULL OR last_outline.id=o.job_id)
    AND NOT EXISTS (SELECT 1 FROM workflow_visuals v WHERE v.project_id=d.project_id AND v.draft_id=d.id)`,
   [p.id,historicalLayoutFailure,historicalMediaPending],conn)
  if(!row||outlineInputHash(row,row.files)!==row.input_hash)return null
  if(row.annotation_ids!==null){
   if(!Array.isArray(row.annotation_ids)||!row.annotation_ids.length)return null
   const [notes]=await query(`SELECT count(*)::int AS count FROM annotations WHERE project_id=$1
    AND batch_id=$2 AND id=ANY($3::uuid[]) AND status IN ('submitted','failed','interrupted')`,[p.id,row.job_id,row.annotation_ids],conn)
   if(notes.count!==row.annotation_ids.length)return null
  }
  return row
 }
 async function layoutCheckpoint(p,outline,{sourceJobId,includeDraft=false}={}){
  if(outline?.status!=='confirmed'||!outline.flow?.length||outline.inputHash!==outline.currentInputHash)return null
  const row=await latestLayoutFailure(p,includeDraft)
  if(!row||sourceJobId!==undefined&&row.job_id!==sourceJobId||row.outline_version!==outline.version||row.input_hash!==outline.currentInputHash
    ||new Date(row.confirmed_at).getTime()!==new Date(outline.confirmedAt).getTime()||row.input_fingerprint!==workflowFingerprint(outline))return null
  return {sourceJobId:row.job_id,draftId:row.id,outlineVersion:row.outline_version,...(row.resume_media?{resumeMedia:true}:{}),...(includeDraft?{
   draft:{...await hydrate(row),stale:false},sourcePayload:row.source_payload,sourcePolicy:row.source_policy,
  }:{})}
 }
 function requireOutline(outline){if(outline.status!=='confirmed'||!outline.flow?.length||outline.inputHash!==outline.currentInputHash)throw workflowError('请先确认当前章节流程，再生成本轮初稿。')}
 async function prepareNoteBatch(p,outline,notes){
  requireOutline(outline)
  const {current:draft,visuals:deck}=await current(p)
  if(!draft||draft.stale||draft.formatVersion!==2)throw workflowError('请打开当前汇报成果后再提交批注。')
  const grouped=new Map()
  for(const note of notes){
   const ref=note.reference,block=draft.blocks.find(item=>item.id===ref.blockId)
   if(ref.workflowDraftId!==draft.id||ref.outlineVersion!==outline.version||!block||!outline.flow.includes(block.chapterId)
     ||(ref.itemId&&!workflowBlockItems(block).some(item=>item.id===ref.itemId))
     ||(ref.visualId&&(deck.current?.stale||ref.visualId!==deck.current?.id))){
    throw workflowError('批注引用的章节或成果已更新，请在最新页面重新定位。')
   }
   const group=grouped.get(block.id)??{blockId:block.id,notes:[]}
   group.notes.push({kind:ref.kind,itemId:ref.itemId,mediaId:ref.mediaId,title:ref.title,excerpt:ref.excerpt,text:note.text})
   grouped.set(block.id,group)
  }
  const noteTargets=[...grouped.values()].map(group=>group.notes.every(note=>note.itemId)?
   {...group,itemIds:[...new Set(group.notes.map(note=>note.itemId))]}:group)
  const edits=imageEditTargets(draft,noteTargets)
  return {outlineVersion:outline.version,baseDraftId:draft.id,noteTargets,...(edits.length?{imageEdits:edits}:{}),
   ...(notes.some(note=>note.reference.visualId)?{sourceVisualId:deck.current.id}:{}),generatePresentation:true}
 }
 // Reuse only an older, reviewed-evidence draft under a separately confirmed equivalent outline.
 // Never reinterpret individual user decisions or propagate an older report approval.
 async function proveCarryConfirmedOutline(p,outline,previous,c=db){
  const mismatch=()=>workflowError('旧稿、大纲或证据尚不能等价承接，现有稿件未改动。')
  if(!previous||previous.outline_version>=outline.version||previous.input_hash!==outline.currentInputHash||
   previous.document?.formatVersion!==2||previous.document.research?.reviewStatus!=='approved'||!Array.isArray(previous.document.blocks))
   throw mismatch()
  const rows=await query('SELECT version,input_hash,flow,flow_reviewed,draft,confirmed_at,retained_waivers FROM outline_versions WHERE project_id=$1 AND version IN ($2,$3) ORDER BY version',
   [p.id,previous.outline_version,outline.version],c)
  const [old,current]=rows
  if(rows.length!==2||!old.flow_reviewed||!current.flow_reviewed||
   current.input_hash!==outline.currentInputHash||!isDeepStrictEqual(current.draft,outline.draft)||!isDeepStrictEqual(current.flow,outline.flow))throw mismatch()
  const decisions=await query('SELECT 1 FROM outline_question_decisions WHERE project_id=$1 AND version IN ($2,$3) LIMIT 1',
   [p.id,old.version,current.version],c)
  if(decisions.length)throw mismatch()
  const frame=row=>({projectId:p.id,inputHash:row.input_hash,version:row.version,confirmedAt:row.confirmed_at?new Date(row.confirmed_at).toISOString():null,
   flow:row.flow,waivers:[],retainedWaivers:row.retained_waivers??[],draft:row.draft})
  if(!sameLockedDraftCarryScope(frame(old),frame(current))||!sameCarryEvidencePrefix(previous.document.evidence,old.draft.evidence))throw mismatch()
  return {baseDraftId:previous.id,from:old.version,to:current.version,
   receipt:createHash('sha256').update(JSON.stringify([previous.id,frame(old),frame(current)])).digest('hex')}
 }
 async function prepare(p,outline,body){
  requireOutline(outline)
  if(outline.busy)throw workflowError('项目任务仍在执行，请结束后再生成初稿。')
  if(body.outlineVersion!==outline.version)throw workflowError('章节流程已更新，请刷新后生成初稿。')
  const previous=await latest(p)
  if(body.baseDraftId&&previous?.id!==body.baseDraftId)throw workflowError('初稿版本已变化，请打开最新稿再修改。')
  if(body.publishedReview){
   if(!body.sectionResearchOnly||!previous||previous.id!==body.publishedReview.draftId)throw workflowError('复核须绑定当前已发布稿。')
   const [deck]=await query('SELECT draft_id FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id])
   if(deck?.draft_id!==previous.id)throw workflowError('发布版本已变化，请刷新后再选节。')
   return publishedSectionResearch(outline,previous.document,body.publishedReview,body.requestId)
  }
  if(body.sitePoints){
   if(!previous||previous.document.formatVersion!==2||previous.outline_version!==outline.version||previous.input_hash!==outline.currentInputHash
     ||!outline.flow.includes('08'))throw workflowError('点位深化须关联当前已成稿的空间布局章节。')
   const files=await query('SELECT * FROM materials WHERE project_id=$1',[p.id])
   const sitePlan=await freezeSiteDesign(p.workspace,files,body.sitePoints,previous.document)
   let scriptSource
   if(body.resumeSiteJobId){
    const [staged]=await query(`SELECT d.document FROM workflow_drafts d JOIN jobs j ON j.id=d.job_id
      WHERE d.project_id=$1 AND d.job_id=$2 AND d.input_hash=$3 AND d.outline_version=$4
       AND d.document->>'sourceDraftId'=$5 AND j.status IN ('interrupted','failed')
       AND jsonb_typeof(d.document->'siteDesign')='object'`,
      [p.id,body.resumeSiteJobId,outline.currentInputHash,outline.version,previous.id])
    if(!staged)throw workflowError('续跑须使用当前原件、章节和汇报所对应的未发布点位脚本。')
    scriptSource=staged.document
   }else if(body.reuseSiteScript)scriptSource=previous.document
   const siteScript=scriptSource?reuseSiteScript(scriptSource,sitePlan):undefined
   return {baseDraftId:previous.id,sitePlan,siteDesignBaseJobId:previous.document.siteDesign?.dossierInstructionJobId??previous.job_id,
    ...(siteScript?{siteScript}:{}),reportSkillHash,sectionPages:true,skillIds:SITE_DESIGN_SKILLS,
    outlineInputHash:outline.currentInputHash,inputFingerprint:workflowFingerprint(outline),generatePresentation:true}
  }
  const carry=body.carryConfirmedOutline===true
  if(carry&&(!body.blockId||body.itemId||body.noteTargets||body.generatePresentation||body.researchMatrix||body.sectionAgents||
    body.allowAssumptions||body.approvedSourceJobId||body.sitePoints||body.imageEdits||body.publicResearch||body.policyResearch))
   throw workflowError('只允许按已经重新确认的等价大纲承接一节文字修订。',400)
  let carryEvidence
  if(body.blockId){
   if(!body.baseDraftId||!body.text?.trim())throw workflowError('请指定当前初稿和修改意见。',400)
   if(!previous||(!carry&&previous.outline_version!==outline.version)||previous.input_hash!==outline.currentInputHash||!previous.document.blocks.some(b=>b.id===body.blockId))throw workflowError('该节不属于当前初稿，请先生成当前流程的初稿。')
   if(carry)carryEvidence=await proveCarryConfirmedOutline(p,outline,previous)
   if(body.itemId&&!workflowBlockItems(previous.document.blocks.find(b=>b.id===body.blockId)).some(item=>item.id===body.itemId))throw workflowError('该条不属于选定章节，请重新引用当前内容。')
  }
  const revisedBlock=previous?.document.blocks.find(b=>b.id===body.blockId)
  if(body.allowAssumptions&&(!body.blockId||body.itemId||!revisedBlock||!workflowDataGaps(revisedBlock,previous.document.research?.findings).length)){
   throw workflowError('只能对当前确因缺少数据而暂停的节启用情景假设。',400)
  }
  workflowTargets(outline)
  if(body.blockId&&body.researchMatrix)throw workflowError('局部文字编辑不能重跑研究，请重新生成整稿。')
  const revision=body.blockId||body.noteTargets
  const inheritedContinuation=revision&&previous?.document.research?.researchContinuationVersion===1?previous.document.research:undefined
  const researchPlan=body.researchMatrix?compileResearchPlan(outline):inheritedContinuation?.plan
  if(body.researchMatrix){
   const predecessorId=body.approvedSourceJobId??body.recoverSectionRunJobId??body.resumeSectionRunJobId??body.frozenReviewSelector?.sourceJobId
   if(body.parallelEvidenceInventory===true){
    if(predecessorId||body.projectSourceOnly!==true||body.sectionResearchOnly!==true||body.generatePresentation||body.publicResearch||body.policyResearch)
      throw workflowError('独立盘点仅用于新建的项目原资料研究。')
    researchPlan.parallelEvidence={...sealedParallelEvidence}
   }else if(predecessorId){
    const [original]=await query("SELECT payload->'researchPlan'->'parallelEvidence' AS pilot FROM jobs WHERE id=$1 AND project_id=$2",[predecessorId,p.id])
    if(original?.pilot){
     if(!validParallelEvidence(original.pilot))throw workflowError('原独立盘点规则版本不同。')
     researchPlan.parallelEvidence=original.pilot
    }
   }
  }
  let resumedContinuationVersion
  if(body.resumeSectionRunJobId){
   const [source]=await query("SELECT payload FROM jobs WHERE id=$1 AND project_id=$2 AND kind='workflow'",[body.resumeSectionRunJobId,p.id])
   if(!source?.payload.sectionAgents)throw workflowError('未找到本项目可承接的原逐节研究。')
   resumedContinuationVersion=source.payload.researchContinuationVersion
  }
  const newSectionResearch=body.researchMatrix&&body.sectionAgents&&!body.resumeSectionRunJobId&&!body.recoverSectionRunJobId&&!body.approvedSourceJobId&&!body.frozenReviewSelector&&!body.resumeReportJobId
  const sectionPages=!revision||previous?.document.clientReport?.sectionPages===true
  const inputFingerprint=workflowFingerprint(outline)
  const policyRequested=!revision&&outline.flow.includes('01')
  let policyDraft=revision?previous:null
  if(policyRequested){
   // Preserve known official excerpts for this exact confirmed evidence context.
   // A later brief without policy citations must not discard an older verified source.
   ;[policyDraft]=await query(`SELECT w.id,w.document FROM workflow_drafts w JOIN jobs j ON j.id=w.job_id
    WHERE w.project_id=$1 AND w.outline_version=$2 AND w.input_hash=$3 AND j.payload->>'inputFingerprint'=$4
    AND w.document->'evidence' @> '[{"kind":"official_policy"}]'::jsonb ORDER BY w.version DESC LIMIT 1`,
    [p.id,outline.version,outline.currentInputHash,inputFingerprint])
  }
  const publicEvidence=revision&&previous?.document.research?.reviewStatus==='approved'
   ?previous.document.evidence.slice(outline.draft.evidence.length)
   :(policyDraft?.document.evidence??[]).filter(e=>['official_policy','official_public'].includes(e.kind))
  return {formatVersion:2,sectionPages,reportSkillHash,...(carryEvidence?{carryOutlineEvidence:carryEvidence}:{}),...(researchPlan?{researchPlan}:{}),
   ...(newSectionResearch||inheritedContinuation?{researchContinuationVersion:1}:{}),
   ...(resumedContinuationVersion!==undefined?{researchContinuationVersion:resumedContinuationVersion}:{}),
   ...(revision&&previous?.document.research?{inheritedResearch:previous.document.research}:{}),skillIds:reportSkills,outlineInputHash:outline.currentInputHash,inputFingerprint,baseDraftId:previous?.id??null,
   policyRequested,...(body.deepReport||revision&&previous?.document.clientReport?.editorial?{deepReport:true,...(!revision?{automaticPublicResearchRequested:outline.flow.some(id=>['01','02','04','05','06','09','10'].includes(id))}:{})}:{}),
   ...(publicEvidence.length?{publicEvidence}:{}),
   ...(revision?{policySections:previous?.document.blocks.some(b=>b.policyTopic)??false}:{}),
  }
 }
 function checkSnapshot(outline,job){
  if(!job.payload.inheritedResearch&&job.payload.researchPlan?.skillHash&&job.payload.researchPlan.skillHash!==researchSkillHash)throw workflowError('排队期间研究 Skill 已更新，请重新生成。')
  requireOutline(outline)
  if(outline.version!==job.payload.outlineVersion||outline.currentInputHash!==job.payload.outlineInputHash||workflowFingerprint(outline)!==job.payload.inputFingerprint)throw workflowError('资料或章节确认版本已变化，本次初稿未保存；请按新流程重试。')
 }
 async function prompt(p,outline,job){
  checkSnapshot(outline,job)
  if(job.payload.reportSkillHash&&job.payload.reportSkillHash!==reportSkillHash)throw workflowError('排队期间写稿 Skill 已更新，请重新生成。')
  const previous=job.payload.baseDraftId?(await query('SELECT document FROM workflow_drafts WHERE project_id=$1 AND id=$2',[p.id,job.payload.baseDraftId]))[0]?.document:undefined
  if((job.payload.blockId||job.payload.noteTargets)&&!previous)throw workflowError('待修改的初稿不存在。',404)
  if(job.payload.noteTargets&&(await latest(p))?.id!==job.payload.baseDraftId)throw workflowError('汇报已更新，请在最新版本重新定位批注。')
  if(job.payload.sourceVisualId){
   const [visual]=await query('SELECT id FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id])
   if(visual?.id!==job.payload.sourceVisualId)throw workflowError('汇报已更新，请在最新版本重新定位批注。')
  }
  if(job.payload.imageEdits)return imageRevisionPrompt(job.payload.imageEdits)
  return job.payload.sitePlan?siteDesignPrompt(job.payload.sitePlan,previous):workflowPrompt(p,outline,job,previous)
 }
 function readResponse(response,outline,job,previous,webReads=[]){
  if(job.payload.imageEdits)return applyImageEdits(response,previous,job.payload.imageEdits)
  const {blockId,itemId,sectionPages,noteTargets,sitePlan}=job.payload
  if(sitePlan){
   const compiled=compileSiteSections(previous,sitePlan,readSiteDesign(response,sitePlan))
   return {...compiled,blocks:compiled.blocks.map(block=>({
    ...block,items:block.items.map(bindExistingVisualAnchors),
   }))}
  }
  const declaredStage=job.payload.publishPinned?.stagePreview===true&&job.payload.projectSourceOnly===true&&job.payload.allowStageDraft===true&&
   !!job.payload.stageConditionGrant&&job.sectionHandoff?.completion==='partial'
  const enforceVisualCoverage=!!job.payload.generatePresentation&&!declaredStage
  const normalized=parseWorkflowResult(response,outline,blockId,{requireStructured:true,itemId,sectionPages,sourceOnlyEditorial:!!job.payload.approvedSourceJobId,requirePageVisuals:enforceVisualCoverage,requireDeckVisualCoverage:enforceVisualCoverage&&!blockId&&!itemId&&!noteTargets&&!sitePlan,requireReport:!!job.payload.reportSkillHash,allowAssumptions:!!job.payload.allowAssumptions,existingSectionText:previous?.blocks.find(b=>b.id===blockId)?.sectionText,noteTargets,previousBlocks:previous?.blocks,
   researchPlan:job.payload.researchPlan??job.payload.inheritedResearch?.plan,sectionHandoff:job.sectionHandoff,requireSectionHandoff:job.payload.sectionAgents,
   researchContinuationVersion:job.payload.researchContinuationVersion,existingResearchContinuation:job.payload.inheritedResearch,
   existingResearchFindings:job.payload.inheritedResearch?.findings,existingResearchReviewed:job.payload.inheritedResearch?.reviewStatus==='approved',
   scopedResearch:job.payload.scopedResearch??job.payload.inheritedResearch?.reportReferenceScopes,
   policyResearch:job.payload.policyResearch,publicResearch:job.payload.publicResearch,automaticPublicResearch:job.payload.automaticPublicResearch,deepReport:job.payload.deepReport,requireDecisionLedger:job.payload.reportSkillHash===reportSkillHash&&!!job.payload.generatePresentation,policySections:job.payload.policySections,policyRequested:job.payload.policyRequested,publicEvidence:job.payload.publicEvidence,webReads})
  if(job.payload.copyOnlyRevision&&!preservesCopyOnlyPage(previous,normalized,blockId,itemId))throw workflowError('正文校订改变了原有表格、图件、版式、来源、数值或备注；本轮不保存。')
  if(job.payload.approvedSourceJobId)assertProjectSourceMedia(normalized.blocks.flatMap(workflowBlockItems).map(item=>({item})),job.sourceOnlyPhotoIds)
  return normalized
 }
 function usedWebFigures(blocks){
  const figures=blocks.flatMap(workflowBlockItems).flatMap(item=>item.figures??(item.figure?[item.figure]:[]))
  return new Map(figures.filter(figure=>figure.source==='web').map(figure=>[figureAssetKey(figure),figure]))
 }
 async function cacheDraftImage(draftId,key,asset,conn=db){
  if(asset?.source!=='web'||asset.materialId!==key||!asset.sourceHash||
   asset.provenance?.sourceHash!==asset.sourceHash||asset.provenance.source!=='web'||!acceptEmbeddedFigure(asset))return
  await query('INSERT INTO workflow_draft_web_images(draft_id,asset_key,asset) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
   [draftId,key,asset],conn)
 }
 async function restoreDraftWebImages(draft,job,signal){
  const stored=await query('SELECT asset_key,asset FROM workflow_draft_web_images WHERE draft_id=$1',[draft.id])
  const checked=new Map(stored.map(row=>[row.asset_key,{asset:row.asset}]))
  if(job.payload.refreshWebOriginals){
   for(const [key,figure] of usedWebFigures(draft.blocks)){
    if(checked.has(key))continue
    signal?.throwIfAborted()
    const asset={...await acquireWebFigure(figure,{signal}),materialId:key}
    await cacheDraftImage(draft.id,key,asset)
    checked.set(key,{asset})
   }
  }
  return checked
 }
 function assertCopyRoundtrip(outline,job,raw,original){
  const normalized=readResponse(JSON.stringify(raw),outline,job,undefined,[])
  if(!isDeepStrictEqual(normalized.blocks,original.blocks))
   throw Object.assign(workflowError('原稿无法逐字段还原，不能安全局部校对。'),{code:'SOURCE_COPY_SCOPE'})
 }
 async function checkWriting(p,outline,job,response,webReads,{signal}={}){
  const previous=(job.payload.blockId||job.payload.noteTargets||job.payload.sitePlan)?(await query('SELECT document FROM workflow_drafts WHERE project_id=$1 AND id=$2',[p.id,job.payload.baseDraftId]))[0]?.document:undefined
  let parsed
  try{parsed=readResponse(response,outline,job,previous,webReads)}
  catch(error){if(error.editorialFeedback)return error.editorialFeedback;throw error}
  if(job.payload.imageEdits)return
  if(!job.payload.generatePresentation&&!job.payload.repairReportFields)return
  if(!job.payload.deepReport)return
  if(!job.checkedWebFigures){
   const previousAssets=job.payload.noteTargets||job.payload.blockId?await query(
    "SELECT image.asset FROM (SELECT document FROM workflow_visuals WHERE project_id=$1 AND draft_id=$2 ORDER BY version DESC LIMIT 1) v, LATERAL jsonb_array_elements(v.document->'pages') p, LATERAL jsonb_array_elements(COALESCE(p->'nativeAssets'->'images','[]'::jsonb)) AS image(asset) WHERE image.asset->>'source'='web'",
    [p.id,job.payload.baseDraftId],
   ):[]
   job.checkedWebFigures=new Map(previousAssets.map(row=>row.asset)
    .filter(asset=>asset.materialId&&asset.sourceHash&&asset.provenance?.source==='web'&&acceptEmbeddedFigure(asset))
    .map(asset=>[asset.materialId,{asset}]))
  }
  const checked=job.checkedWebFigures,issues=[]
  for(const item of parsed.blocks.flatMap(workflowBlockItems)){
   const figures=item.figures??(item.figure?[item.figure]:[])
   for(const [figureIndex,figure] of figures.entries()){
    if(figure.source!=='web')continue
    signal?.throwIfAborted()
    const key=figureAssetKey(figure)
    if(!checked.has(key)){
     try{checked.set(key,{asset:{...await acquireWebFigure(figure,{signal}),materialId:key}})}
     catch(error){signal?.throwIfAborted();checked.set(key,{error})}
    }
    const {error}=checked.get(key)
    if(error){
     const status=error.httpStatus>=400?'HTTP '+error.httpStatus+'，':''
     const address=new URL(figure.imageUrl??figure.publicationUrl)
     const host=address.protocol==='https:'?address.hostname:new URL(figure.publicationUrl).hostname
     issues.push({target:item.id,figureIndex,field:'网络实景下载',category:'page-visual',
      instruction:'原图暂不能取得（'+status+host+'）。请换用可公开下载、实际在发布页中出现的不同实景。案例仍须满足独立真实照片与已读来源的要求。'})
    }
   }
  }
  return issues.length?issues:undefined
 }
 async function save(p,outline,job,response,webReads){
  checkSnapshot(outline,job)
  const conn=await db.connect()
  let row
  try{
   await conn.query('BEGIN')
   const task=(await conn.query('SELECT status FROM jobs WHERE project_id=$1 AND id=$2 FOR UPDATE',[p.id,job.id])).rows[0]
   const existing=(await conn.query('SELECT * FROM workflow_drafts WHERE project_id=$1 AND job_id=$2',[p.id,job.id])).rows[0]
   if(existing){await conn.query('COMMIT');return {...await hydrate(existing),stale:false}}
   if(task?.status!=='running')throw workflowError('任务已中止或结束，本次内容未保存。')
   const project=(await conn.query('SELECT name,metadata FROM projects WHERE id=$1 FOR UPDATE',[p.id])).rows[0]
   const files=(await conn.query('SELECT id,filename,relative_path,sha256 FROM materials WHERE project_id=$1 ORDER BY id',[p.id])).rows
   const currentOutline=(await conn.query('SELECT version,input_hash,confirmed_at FROM outline_versions WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id])).rows[0]
   if(!currentOutline?.confirmed_at||currentOutline.version!==job.payload.outlineVersion||outlineInputHash(project,files)!==job.payload.outlineInputHash)throw workflowError('资料或章节版本已改变，本次初稿未保存。')
   const previous=await latest(p,conn)
   if((previous?.id??null)!==(job.payload.baseDraftId??null))throw workflowError('已有更新的初稿，本次结果未覆盖新版本。')
   if(job.payload.carryConfirmedOutline===true){
    const carryNow=await proveCarryConfirmedOutline(p,outline,previous,conn)
    if(!isDeepStrictEqual(carryNow,job.payload.carryOutlineEvidence))throw workflowError('已确认范围或原稿绑定发生变化，保留现有结果。')
   }
   const {blocks:generated,reportTitle,editorial,evidence,policyResearch,researchFindings,publicResearchStatus}=readResponse(response,outline,job,previous?.document,webReads)
   if(job.payload.blockId&&!job.payload.itemId&&job.payload.sectionPages&&previous.document.blocks.some(b=>b.id!==job.payload.blockId&&b.chapterId===generated[0].chapterId&&(b.title===generated[0].title||b.sectionText===generated[0].sectionText)))throw workflowError('本章已有相同的节标题或正文，当前稿保留。')
   const noteTargets=new Map(job.payload.noteTargets?.map(target=>[target.blockId,target]))
   const isRevision=job.payload.blockId||job.payload.noteTargets||job.payload.sitePlan
   const changed=new Map(generated.map(block=>[block.id,block]))
   const blocks=isRevision&&!job.payload.sitePlan?previous.document.blocks.map(b=>{
    const replacement=changed.get(b.id)
    if(!replacement)return b
    if(job.payload.imageEdits)return {...b,items:b.items.map(i=>replacement.items.find(r=>r.id===i.id)??i)}
    if(!job.payload.itemId&&!noteTargets.get(b.id)?.itemIds){
     if(replacement.publication==='notes-only')return replacement
     if(job.payload.allowAssumptions||b.illustrative)return {...replacement,illustrative:true,missingData:b.missingData??workflowDataGaps(b,previous.document.research?.findings)}
     return replacement
    }
    const replacements=new Map(workflowBlockItems(replacement).map(item=>[item.id,item]))
    const items=workflowBlockItems(b).map(item=>replacements.get(item.id)??item)
    return {...b,items,body:b.sectionText??workflowBodyMarkdown(items),evidenceIndexes:[...new Set(items.flatMap(item=>item.evidenceIndexes))],internalNotes:[...new Set([...(b.internalNotes??[]),...replacement.internalNotes])]}
   }):generated
   checkTransitionOrder(blocks)
   if(isRevision&&previous.document.clientReport?.editorial){
    const inherited=previous.document.research,adoptedIds=new Set(inherited?.findings?.map(finding=>finding.taskId))
    const plan=inherited?.reviewStatus==='approved'?inherited.plan:undefined
    const publicPlan=plan&&inherited.researchContinuationVersion===1?{...plan,tasks:plan.tasks.filter(task=>adoptedIds.has(task.id))}:plan
    let inheritedSourceOnly=false
    if(job.payload.archivedCarry?.mode==='table-rows-envelope'&&previous.document.sourceOnlyResearchJobId){
     const [baseWriter]=await query('SELECT id,kind,status,payload,result FROM jobs WHERE project_id=$1 AND id=$2',[p.id,previous.job_id],conn)
     inheritedSourceOnly=tableRestoreInheritsSourceMode(previous,baseWriter,job.payload,webReads)
     if(!inheritedSourceOnly)throw workflowError('基稿的原件研究模式未核实，不能承接该版表格草稿。')
    }
    const issues=caseStudyIssues(blocks,evidence,undefined,{researchPlan:publicPlan,sourceOnly:inheritedSourceOnly})
    if(issues.length)throw workflowError(issues[0].instruction)
   }
   if(job.payload.noteTargets&&!blocks.some(block=>workflowBlockItems(block).length))throw workflowError('批注修订后没有可展示的页面，已保留当前成果。')
   const report=isRevision?previous.document.clientReport:job.payload.reportSkillHash?{title:reportTitle,skillHash:job.payload.reportSkillHash,skills:job.payload.skillIds??reportSkills,...(editorial?{editorial}:{}),sectionPages:!!job.payload.sectionPages,...(policyResearch?{policyResearch}:{})}:undefined
   const [sequence]=await query('SELECT COALESCE(MAX(version),0)+1 AS version FROM workflow_drafts WHERE project_id=$1',[p.id],conn)
   const id=randomUUID(),version=sequence.version,createdAt=new Date().toISOString(),byId=new Map(files.map(f=>[f.id,f]))
   const atomicStage=job.payload.publishPinned?.stagePreview===true&&job.payload.projectSourceOnly===true&&job.payload.allowStageDraft===true&&
    !!job.payload.stageConditionGrant&&job.sectionHandoff?.completion==='partial'
   const generation=job.payload.generatePresentation?{generationMode:'one-pass',
    ...(atomicStage?{stageReviewPreview:true}:{visualPolicy:'linked-visual-per-page-v2'}),
    presentationBlocked:!blocks.some(b=>workflowBlockItems(b).length)}:{}
   let research
   if(researchFindings){
    const approved=job.sectionHandoff
    research={
     plan:approved?{...job.payload.researchPlan,mode:'section-agents',acceptance:'independently-reviewed'}:job.payload.researchPlan,
     findings:researchFindings,jobId:approved?.runJobId??job.id,reviewStatus:approved?'approved':'unreviewed',
     ...(publicResearchStatus?{publicResearch:publicResearchStatus}:{}),
     ...(approved?.researchContinuationVersion===1?{researchContinuationVersion:1,completion:approved.completion,
      deferredTasks:approved.deferredTasks,sourceVersions:approved.sourceVersions}:{}),
     ...(approved?.calculations?.length?{calculations:approved.calculations}:{}),
     ...(approved?.scopeReviews?.length?{scopeReviews:approved.scopeReviews}:{}),
     ...(approved?{reportReferenceScopes:Object.fromEntries(Object.entries(job.payload.scopedResearch??{}).map(([taskId,scope])=>[taskId,{groundingEvidence:!!scope.groundingEvidence}]))}:{}),
    }
   }else if(isRevision&&previous?.document.research){
    research={...previous.document.research,writingOnlyRevision:true}
   }
   // A guarded page-copy revision keeps the reviewed original source for later edits.
   const sourceOnlyResearchJobId=job.payload.approvedSourceJobId??(
    job.payload.copyOnlyRevision&&research?.reviewStatus==='approved'&&research.jobId===previous?.document.sourceOnlyResearchJobId
     ?previous.document.sourceOnlyResearchJobId:null)
   const document={id,formatVersion:blocks.every(block=>Array.isArray(block.items))?2:1,projectName:project.name,version,outlineVersion:outline.version,inputHash:outline.currentInputHash,jobId:job.id,createdAt,flow:[...outline.flow],
    ...generation,...(sourceOnlyResearchJobId?{sourceOnlyResearchJobId}:{}),...(job.payload.imageEdits?{imageRevision:{pageIds:[...new Set(job.payload.imageEdits.map(e=>'visual-page-'+e.itemId))]}}:{}),...(report?{clientReport:report}:{}),...(research?{research}:{}),
    chapters:outline.flow.map(chapterId=>{const chapter=outline.draft.chapters.find(c=>c.id===chapterId);return {id:chapter.id,title:chapter.title}}),blocks,
    evidence:evidence.map(e=>({...e,filename:['official_policy','official_public'].includes(e.kind)?e.filename:byId.get(e.materialId)?.relative_path??byId.get(e.materialId)?.filename??'资料'})),
    ...(job.payload.sitePlan?{siteDesign:{updatedBlocks:job.payload.sitePlan.map(point=>point.blockId),dossierInstructionJobId:job.payload.siteDesignBaseJobId,skillIds:SITE_DESIGN_SKILLS}}:{}),
    limitations:workflowLimitations(outline),sourceDraftId:previous?.id??null,changedBlockId:job.payload.blockId??null,changedItemId:job.payload.itemId??null}
   if(job.payload.carryOutlineEvidence){
    const old=previous.document
    if(!isDeepStrictEqual(document.evidence,old.evidence)||
     blocks.length!==old.blocks.length||blocks.some((block,i)=>block.id!==old.blocks[i].id||block.id!==job.payload.blockId&&!isDeepStrictEqual(block,old.blocks[i])))
     throw workflowError('承接修订改变了冻结证据或非目标章节，保留原稿。')
   }
   row=(await conn.query('INSERT INTO workflow_drafts(id,project_id,job_id,version,outline_version,input_hash,document,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[id,p.id,job.id,version,outline.version,outline.currentInputHash,document,createdAt])).rows[0]
   for(const key of usedWebFigures(blocks).keys()){
    const asset=job.checkedWebFigures?.get(key)?.asset
    if(asset)await cacheDraftImage(id,key,asset,conn)
   }
   if(job.payload.blockId&&!job.payload.generatePresentation)await layoutLibrary?.carryBindings?.(p,previous,document,conn)
   await conn.query('COMMIT')
  }catch(error){await conn.query('ROLLBACK');throw error}finally{conn.release()}
  return {...await hydrate(row),stale:false}
 }
 async function review(p,outline,body,userId){
  const fingerprint=createHash('sha256').update(JSON.stringify(body)).digest('hex')
  const prior=(await query('SELECT fingerprint,result FROM workflow_reviews WHERE project_id=$1 AND request_id=$2',[p.id,body.requestId]))[0]
  if(prior){if(prior.fingerprint!==fingerprint)throw workflowError('请求编号已用于其他初稿审阅。');return prior.result}
  requireOutline(outline)
  if(outline.busy)throw workflowError('任务正在执行，请结束后审阅最新稿。')
  const row=await latest(p)
  if(!row||row.id!==body.draftId||row.outline_version!==outline.version||row.input_hash!==outline.currentInputHash)throw workflowError('初稿或资料版本已变化，请审阅最新稿。')
  if(!row.document.blocks.some(b=>b.id===body.blockId))throw workflowError('当前初稿不存在这节内容。',404)
  if(body.itemId&&!workflowBlockItems(row.document.blocks.find(b=>b.id===body.blockId)).some(item=>item.id===body.itemId))throw workflowError('当前初稿不存在这条内容。',404)
  const result={draftId:row.id,blockId:body.blockId,...(body.itemId?{itemId:body.itemId}:{}),status:'reviewed',reviewedAt:new Date().toISOString(),reviewedBy:userId}
  await query('INSERT INTO workflow_reviews(project_id,draft_id,block_id,item_id,request_id,fingerprint,user_id,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[p.id,row.id,body.blockId,body.itemId??null,body.requestId,fingerprint,userId,result])
  return result
 }
 async function approve(p,outline,body,userId){
  const fingerprint=createHash('sha256').update(JSON.stringify(body)).digest('hex'),conn=await db.connect()
  try{
   await conn.query('BEGIN');await conn.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE',[p.id])
   const prior=(await conn.query('SELECT fingerprint,result FROM workflow_approvals WHERE project_id=$1 AND request_id=$2',[p.id,body.requestId])).rows[0]
   if(prior){if(prior.fingerprint!==fingerprint)throw workflowError('请求编号已用于其他整稿确认。');await conn.query('COMMIT');return prior.result}
   requireOutline(outline)
   const doc=(await current(p,false)).current
   if(outline.busy||!doc||doc.id!==body.draftId||doc.stale||doc.formatVersion!==2)throw workflowError('请先生成并审阅当前完整条目脚本。')
   const result={draftId:doc.id,approvedAt:new Date().toISOString(),approvedBy:userId}
   await conn.query('INSERT INTO workflow_approvals(project_id,draft_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4,$5)',[p.id,doc.id,body.requestId,fingerprint,result]);await conn.query('COMMIT');return result
  }catch(error){await conn.query('ROLLBACK');throw error}finally{conn.release()}
 }
 const filename=(doc,format)=>`${doc.projectName.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,90)}_阶段初稿_V${doc.version}.${format}`
 const reportFilename=doc=>doc.clientReport.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_')+'_V'+doc.version+'.pdf'
 async function listArtifacts(p){
  const rows=await query(`SELECT d.* FROM workflow_drafts d WHERE d.project_id=$1 AND ${visibleDraft} ORDER BY d.version DESC`,[p.id]),artifacts=[]
  for(const row of rows){
   const doc=await hydrate(row)
   if(doc.clientReport&&doc.blocks.some(b=>b.publication!=='notes-only'))artifacts.push({id:`workflow-${doc.id}-pdf`,draftId:doc.id,filename:reportFilename(doc),kind:'client-report',createdAt:doc.createdAt,version:doc.version,outlineVersion:doc.outlineVersion})
   if(doc.generationMode!=='one-pass')for(const format of ['html','md'])artifacts.push({id:`workflow-${row.id}-${format}`,filename:filename(doc,format),bytes:Buffer.byteLength(renderWorkflowArtifact(doc,format)),kind:'workflow-draft',status:doc.approval?.draftId===doc.id||doc.reviewedBlockIds.length===doc.blocks.length?'reviewed':'draft',createdAt:doc.createdAt,version:doc.version,outlineVersion:doc.outlineVersion})
  }
  const layouts=await visuals.listArtifacts(p)
  return [...artifacts,...layouts.flatMap(doc=>doc.reviewPreview?[doc,{...doc,id:doc.id.replace(/-html$/,'-pdf'),filename:doc.filename.replace(/\.html$/u,'.pdf'),bytes:undefined}]:[doc])]
 }
 async function readArtifact(p,id){
  if(/^workflow-visual-[a-f0-9-]{36}-pdf$/i.test(id)){
   const artifact=await visuals.readArtifact(p,id.replace(/-pdf$/,'-html'))
   if(!artifact.reviewPreview)throw workflowError('该成果没有此预览 PDF。',404)
   return {data:await presentationPdf(artifact.data.toString('utf8')),filename:artifact.filename.replace(/\.html$/u,'.pdf'),contentType:'application/pdf'}
  }
  if(id.startsWith('workflow-visual-'))return visuals.readArtifact(p,id)
  const match=/^workflow-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-(html|md|pdf)$/.exec(id)
  if(!match)throw workflowError('阶段稿文件不存在。',404)
  const row=(await query(`SELECT d.* FROM workflow_drafts d WHERE d.project_id=$1 AND d.id=$2 AND ${visibleDraft}`,[p.id,match[1]]))[0]
  if(!row)throw workflowError('阶段稿文件不存在。',404)
  const doc=await hydrate(row),format=match[2]
  if(format==='pdf'){
   if(!doc.clientReport||!doc.blocks.some(b=>b.publication!=='notes-only'))throw workflowError('此版本没有可对外发布的汇报内容。',404)
   const data=doc.generationMode==='one-pass'?await presentationPdf(await visuals.presentationHtml(p,doc.id)):await clientReportPdf(doc)
   return {data,filename:reportFilename(doc),contentType:'application/pdf'}
  }
  return {data:Buffer.from(renderWorkflowArtifact(doc,format)),filename:filename(doc,format),contentType:format==='html'?'text/html; charset=utf-8':'text/markdown; charset=utf-8'}
 }
 async function publishPresentation(p,draft,job,{signal,report,beforeSave,jobResult,reuseMediaOnly=false,resumePendingVisualMedia=false,verifyInputs}={}){
  const previous=draft.sourceDraftId?(await query('SELECT * FROM workflow_drafts WHERE id=$1 AND project_id=$2',[draft.sourceDraftId,p.id]))[0]:null
  const assertCurrent=async conn=>{
   const project=(await query('SELECT name,metadata,state FROM projects WHERE id=$1',[p.id],conn))[0]
   const files=await query('SELECT id,filename,relative_path,sha256 FROM materials WHERE project_id=$1 ORDER BY id',[p.id],conn)
   const [outline]=await query('SELECT version,input_hash,confirmed_at FROM outline_versions WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id],conn)
   if(!project||!outline?.confirmed_at||outline.version!==draft.outlineVersion||outline.input_hash!==draft.inputHash||outlineInputHash(project,files)!==draft.inputHash||(project.state?.project?.currentRevision??0)!==job.payload.baseRevision){
    throw workflowError('章节、资料或项目版本已更新，请重新生成汇报。')
   }
   if(job.payload.resumeLayoutJobId){
    const checkpoint=await latestLayoutFailure(p,false,conn)
    if(!checkpoint||checkpoint.id!==draft.id||checkpoint.job_id!==job.payload.resumeLayoutJobId||
     checkpoint.input_fingerprint!==job.payload.inputFingerprint||checkpoint.resume_media!==resumePendingVisualMedia)throw workflowError('该版本的排版断点已过期。')
   }
   await verifyInputs?.(conn)
  }
  if(reuseMediaOnly||resumePendingVisualMedia)job.checkedWebFigures=await restoreDraftWebImages(draft,job,signal)
  return visuals.generate(p,{draftId:draft.id,requestId:job.id},{
   job,draft,previous,signal,report,beforeSave,assertCurrent,jobResult,reuseMediaOnly,resumePendingVisualMedia,
  })
 }
 return {current,layoutCheckpoint,prepare,prepareNoteBatch,prompt,checkWriting,assertCopyRoundtrip,save,review,approve,publishPresentation,generateVisuals:visuals.generate,generateProjectSourcePreview:(p,body,derivedSource,providePhoto,assertCurrent)=>visuals.generate(p,body,{projectSourcePreview:true,derivedSource,providePhoto,assertCurrent}),listArtifacts,readArtifact}
}
