import {fitReviewedStageTableCompanions} from './reviewed-stage-table-companions.mjs'
import {qualitativeChoiceMatrix,preservesChoiceMatrix} from './qualitative-choice-matrix.mjs'
import {fitArchivedSpatialPhoto} from './archived-standalone-photo.mjs'
import {balanceContinuationPhoto,onlyPhotoLayoutChanged,photoBalanceTarget} from './balance-source-photo-preview.mjs'
import {fitPhotoCompanionClaim} from './photo-companion-proof.mjs'
import {chronologyOnly,chronologyPreview} from './chronology-preview.mjs'
import {photoOnlyRenderPreservesContent} from './source-only-photo-preview-proof.mjs'
import {rebindStrictCopyPages,preservesStrictCopyPreview,fitStrictCopyClaim} from './strict-copy-preview.mjs'
import {qualifiedRefreshPages,preservesQualifiedPages,fitQualifiedTableOverflow} from './qualified-refresh.mjs'
import {pairedEvidenceLayout} from './paired-evidence-preview.mjs'
import {reflowFormalDecision,isFormalDecisionLayoutOnly} from './formal-decision-preview.mjs'
import {focusSelectedSourceFigures} from './source-figure-focus.mjs'
import {compilePreviewTables,splitMeasuredPreviewTables} from './preview-table-pagination.mjs'
import {fitMixedSourcePreview} from './preview-measured-claims.mjs'
import {assertProjectSourceMedia,sourceOnlyPreviewOk,sourceProjectPhotoIds} from './media-gate.mjs'
import {applyDerivedPreview} from './derived-source-preview.mjs'
import {prepareWrappedChainPage} from './wrapped-chain-preview.mjs'
import {mediaTheme} from './workflow-visual-theme.mjs'
import {fitExistingLogicPages} from './workflow-visual-fit-revision.mjs'
import {repairMeasuredPresentation} from './workflow-mixed-table-fit.mjs'
import {reflowVisualWeights,requiredVisualsForWeightRevision} from './structured-weight.mjs'
import {projectComparisonPresentation} from './layout-library/composition-render.mjs'
import {prepareEvidenceRevision} from './prepare-revision.mjs'
import {evidenceRegistryOps} from './evidence-registry.mjs'
import {acceptEmbeddedFigure,figureAssetKey} from './layout-library/figure-source.mjs'
import {unavailableLayoutMedia} from './workflow-visual-media.mjs'
import {groupedCases} from './report-editorial.mjs'
import {assertSiteViewLineage} from './workflow-site-design.mjs'
import sharp from 'sharp'
import {pageVisualIssue,isTextLedPresentationPage,isQualitativePresentationTable} from './presentation-page-policy.mjs'
import {workflowResearchScope,workflowDeliveryResult} from './workflow-research-delivery.mjs'
import {hasLogicGraphic,hasVisualMedia,nativeFigures,illustrationKey,effectiveDiagramApproach,pendingWorkflowGraphics,resolvePageFigureAsset} from './layout-library/composition-render.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {taskProgress} from './task-progress.mjs'
import {workflowError} from './workflow-contract.mjs'
import {workflowBlockItems,bindReportNumbers} from './workflow-content.mjs'
import {verifyPages} from './layout-library/validation.mjs'
import {packageDigest,resolvePage,RENDERER,RENDERER_V2,RENDERER_V3} from './layout-library/contract.mjs'
import {VISUAL_THEME,PUBLIC_COPY_VERSION,OPENING_LAYOUT_VERSION,renderVisualDeck,reportOpeningPages} from './workflow-visual-view.mjs'
import {OPENING_COPY_VERSION} from './workflow-opening-copy.mjs'
const fingerprint=body=>createHash('sha256').update(JSON.stringify(body)).digest('hex')
export async function fitOriginalPhotoCandidate(page){
 const layout=page.nativeLayout,item=page.item
 if(item.diagram||item.timeline||item.chart||item.table)return page
 const figures=nativeFigures(item)
 const presized=layout?.platformReportLayout?.startsWith('scene')
 const asset=figures.length===1?resolvePageFigureAsset(page,figures[0],0):undefined
 // The first compile can fall back to legacy image-left before a verified
 // raster is resolved. Only upgrade that default slot, never a selected layout.
 const manual=layout?.manual??{}
 const defaultPhotoLayout=!presized&&layout?.renderer===RENDERER&&layout.layout?.kind==='image-left'&&
  !layout.resourceRefs?.length&&!Object.keys(manual).some(k=>k!=='theme')&&
  !page.protectedLayout&&!page.contentMappingSource&&!page.illustrationPlan&&!page.mediaStyle&&!page.tablePart&&
  figures.length===1&&asset?.source==='project'&&asset.format==='raster'&&
  asset.materialId===figures[0]?.materialId&&/^[a-f0-9]{64}$/u.test(asset.sourceHash??'')&&
  asset.provenance?.source==='project'&&asset.provenance.materialId===asset.materialId&&asset.provenance.sourceHash===asset.sourceHash
 if(!presized&&!defaultPhotoLayout)return page
 const imageGeometry=await Promise.all(figures.map(async (figure,index)=>{
  const asset=resolvePageFigureAsset(page,figure,index)
  if(!asset||asset.format==='svg')return undefined
  if(asset.width&&asset.height)return {width:asset.width,height:asset.height}
  const data=Buffer.from(asset.dataUrl.slice(asset.dataUrl.indexOf(',')+1),'base64')
  return sharp(data,{limitInputPixels:40_000_000}).metadata().then(({width,height})=>({width,height}),()=>undefined)
 }))
 if(!imageGeometry.some(Boolean))return page
 return {...page,nativeLayout:resolvePage({page,globalOverrides:{theme:layout.theme},manual:layout.manual,imageGeometry})}
}

export async function createWorkflowVisualStore(db,{currentDraft,layoutLibrary,verifyLayoutPages=verifyPages,resolveLayoutAssets=async pages=>pages,prepareVisualMedia,runProjectAgent=(_id,_role,action)=>action()}){
 await db.query(`CREATE TABLE IF NOT EXISTS workflow_visuals(id uuid PRIMARY KEY,project_id uuid NOT NULL REFERENCES projects(id),version integer NOT NULL,draft_id uuid NOT NULL REFERENCES workflow_drafts(id),document jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(project_id,version));
 CREATE TABLE IF NOT EXISTS workflow_visual_requests(project_id uuid NOT NULL REFERENCES projects(id),request_id text NOT NULL,fingerprint text NOT NULL,result jsonb NOT NULL,PRIMARY KEY(project_id,request_id));`)
 const query=async(sql,args=[],c=db)=>(await c.query(sql,args)).rows
 const hydrate=row=>row?{...row.document,id:row.id,version:row.version,createdAt:new Date(row.created_at).toISOString()}:null
 async function current(p,draft,c=db){
  // The project overview needs only version metadata for history and separately renders the current preview.
  const rows=await query(`SELECT v.id,v.version,v.draft_id,v.created_at,
    CASE WHEN v.id=(SELECT id FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC LIMIT 1)
      THEN v.document-'renderedHtml' END AS document
    FROM workflow_visuals v WHERE v.project_id=$1 ORDER BY v.version DESC`,[p.id],c)
  const doc=hydrate(rows[0])
  if(doc){doc.stale=!draft||draft.stale||draft.id!==doc.draftId||!(draft.approval||doc.generationMode==='one-pass'||doc.reviewPreview===true);doc.graphicsPending=doc.pages.some(page=>pendingWorkflowGraphics(page)||effectiveDiagramApproach(page)==='logic'&&!hasLogicGraphic(page));delete doc.renderedHtml}
  if(doc&&layoutLibrary){const config=await layoutLibrary.bindings(p,c);doc.layoutPending=config.revision!==(doc.layoutBindingRevision??0)||config.draftId!==null&&config.draftId!==draft?.id}
  return {current:doc,history:rows.map(row=>({id:row.id,version:row.version,draftId:row.draft_id,createdAt:new Date(row.created_at).toISOString()}))}
 }
 function generate(p,body,options={}){
  // A synchronous layout change must reserve before it begins the project transaction.
  if(!options.job)return runProjectAgent(p.id,'layout',()=>generatePages(p,body,options),options)
  return generatePages(p,body,options)
 }

 async function generatePages(p,body,{job,draft:pendingDraft,previous:sourceDraft,signal,report,beforeSave,assertCurrent,jobResult,reuseMediaOnly=false,resumePendingVisualMedia=false,projectSourcePreview=false,derivedSource,providePhoto}={}){
  const selected=job?.payload.imageEdits
  const pageId=selected?.length===1?'visual-page-'+selected[0].itemId:null
  const layoutTarget=pageId?{kind:'page',id:pageId,pageId,version:job.payload.sourceVisualId,title:selected[0].title}:undefined
  const layout = action=>job?runProjectAgent(p.id,'layout',action,{signal,report,jobId:job.id,taskId:job.id,stage:'checking_presentation',target:layoutTarget}):action()
  const hash=fingerprint(projectSourcePreview?{...body,reviewPreview:true}:body)
  let conn=db,transaction=false
  const begin=async()=>{
   conn=await db.connect()
   await conn.query('BEGIN')
   transaction=true
   // Serialize project edits while allowing an Agent slot to reference the same project.
   await conn.query('SELECT id FROM projects WHERE id=$1 FOR NO KEY UPDATE',[p.id])
  }
  try{
   if(!job)await begin()
   const prior=(await conn.query('SELECT fingerprint,result FROM workflow_visual_requests WHERE project_id=$1 AND request_id=$2',[p.id,body.requestId])).rows[0]
   if(prior){if(prior.fingerprint!==hash)throw workflowError('请求编号已用于其他成果操作。');if(transaction)await conn.query('COMMIT');return prior.result}
   if(!job&&(await conn.query("SELECT id FROM jobs WHERE project_id=$1 AND status IN ('queued','running','cancelling') LIMIT 1",[p.id])).rows.length)throw workflowError('项目任务正在执行，请结束后生成成果。')
   const sourceDraftNow=job?pendingDraft:await currentDraft(p)
   const draft=projectSourcePreview&&!job?applyDerivedPreview(sourceDraftNow,derivedSource):sourceDraftNow
   const sourceJobId=job?.payload.resumeLayoutJobId
   if(sourceJobId&&!reuseMediaOnly&&!resumePendingVisualMedia)throw workflowError('续排须使用原稿已保存的图片。')
   const reuseStoredWebAssets=reuseMediaOnly||resumePendingVisualMedia
   if(reuseStoredWebAssets&&!layoutLibrary)throw workflowError('未能读取当前项目的版式配置，已停止排版。')
   const writingJobId=sourceJobId??job?.id
   const atomicStage=job?.payload.publishPinned?.stagePreview===true&&draft?.stageReviewPreview===true&&draft?.research?.completion==='partial'
   const eligiblePreview=(projectSourcePreview&&!job||atomicStage)&&sourceOnlyPreviewOk(draft,body.draftId)
   if(projectSourcePreview&&!eligiblePreview)throw workflowError('预览须对应当前仅用本项目资料、已完成研究审核的初稿。')
   if(!draft||draft.id!==body.draftId||draft.stale||draft.formatVersion!==2||!(eligiblePreview||(job?draft.generationMode==='one-pass'&&draft.jobId===writingJobId:draft.approval||draft.generationMode==='one-pass')))throw workflowError('需要当前版本的汇报内容，请重新生成图文成果。')
   let projectPhotos
   if(draft.sourceOnlyResearchJobId){
    projectPhotos=sourceProjectPhotoIds(await query('SELECT id,image,bytes,sha256 FROM materials WHERE project_id=$1',[p.id],conn))
    if(body.illustrationPlans||body.figureTonePlans||Object.values(body.diagramApproaches??{}).some(a=>a!=='logic'))
     throw workflowError('只用项目原图的版本不能添加生成图或改为插画图。')
    assertProjectSourceMedia(draft.blocks.flatMap(workflowBlockItems).map(item=>({item})),projectPhotos)
   }
   signal?.throwIfAborted()
   const previous=(await conn.query('SELECT * FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC LIMIT 1',[p.id])).rows[0]
   const source=hydrate(previous),isRevision=!!body.baseVisualId
   if(eligiblePreview&&source?.draftId===draft.id&&!body.pairMedia&&!body.compareCharts&&!body.focusFigures&&!body.formalPair&&!body.balanceOriginalPhoto&&!body.photoReview&&!body.archivedPhotoCompanion&&!body.chronology&&!body.wrappedChain)throw workflowError('此稿已有排版，未创建重复预览。')
   if(job?.payload.sourceVisualId&&source?.id!==job.payload.sourceVisualId)throw workflowError('批注对应的汇报版本已更新，请重新定位。')
   const noteTargets=new Map(job?.payload.noteTargets?.map(target=>[target.blockId,target]))
   const untouched=new Map(),edited=new Map(),changedMasters=new Set(),oldDays=new Map()
   for(const e of job?.payload.imageEdits??[]){
    if(!edited.has(e.itemId))edited.set(e.itemId,new Set())
    edited.get(e.itemId).add(e.key)
   }
   if(edited.size)for(const page of source?.pages??[]){
    const view=page.item.illustration?.siteView
    if(view?.role==='day'){
     oldDays.set(view.pointId,page.nativeAssets?.generated?.illustration)
     if(edited.has(page.itemId))changedMasters.add(view.pointId)
    }
   }
   if(isRevision&&(!source||source.id!==body.baseVisualId||source.draftId!==draft.id))throw workflowError('成果或脚本版本已更新，请打开当前成果再修改。')
   if(!isRevision&&(body.pageIds||body.layout))throw workflowError('首次生成须使用整份脚本与统一版式。',400)
   let pages, bindingRevision=null,qa=null,observedBindingRevision,carry,keepExistingMedia=false,requiredVisualPageIds
   let photoProof,matrixProof
   if(body.photoReview||body.archivedPhotoCompanion){
    if(!eligiblePreview||!isRevision||!layoutLibrary||!projectPhotos||!providePhoto)
     throw workflowError('只可对当前已审项目预览补配项目原图。')
    photoProof=await providePhoto(conn)
    if(!photoProof)throw workflowError('没有与当前原图和页面版次一致的已审结果，原预览保留。')
    const {change,bindingProof}=photoProof
    const cfg=await layoutLibrary.bindings(p,conn)
    if(cfg.revision!==bindingProof.expectedBindingRevision||source.layoutBindingRevision!==cfg.revision)
     throw workflowError('排版配置已变动，原预览保留。')
    const prior=source.pages.find(page=>page.id===(change.companion?bindingProof.sourcePageId:change.targetPageId))
    if(!prior)throw workflowError('不能核实配图的原页。')
    const {tablePart:_tablePart,nativeLayout:_priorLayout,nativeAssets:_priorAssets,...seed}=prior
    const shaped=change.companion?{...seed,id:change.targetPageId,itemId:change.targetPageId,
     hierarchyNumber:prior.hierarchyNumber?prior.hierarchyNumber+' 图':undefined,item:change.item}: {...prior,item:change.item}
    const [compiled]=await layoutLibrary.compilePages([shaped],cfg)
    assertProjectSourceMedia([compiled],projectPhotos)
    const [resolved]=await resolveLayoutAssets([compiled],p,conn,{signal})
    const baseFit=await fitOriginalPhotoCandidate(resolved)
    const fitted=change.spatialInline?fitArchivedSpatialPhoto(baseFit):baseFit
    pages=change.companion?source.pages.flatMap(page=>page.id===change.insertAfter?[page,fitted]:[page]):
     source.pages.map(page=>page.id===change.targetPageId?fitted:page)
    bindingRevision=cfg.revision
    requiredVisualPageIds=[change.targetPageId]
    keepExistingMedia=true
   }else if(body.qualifiedRefresh){
    if(!eligiblePreview||isRevision||!layoutLibrary||!projectPhotos||!derivedSource?.qualifiedRefreshProof)
     throw workflowError('仅可复用当前已审项目定点修订稿的原版式。')
    const cfg=await layoutLibrary.bindings(p,conn)
    pages=qualifiedRefreshPages(source,draft,cfg,body.qualifiedRefresh,derivedSource.qualifiedRefreshProof,packageDigest)
    if(!pages)throw workflowError('原页、已审资料或版式已变化，保留原预览。')
    assertProjectSourceMedia(pages,projectPhotos)
    bindingRevision=cfg.revision
    keepExistingMedia=true
   }else if(body.copyRefresh){
    if(!eligiblePreview||isRevision||!layoutLibrary||!projectPhotos||!derivedSource?.copyOnlyProof||
       body.formalPair||body.focusFigures||body.compareCharts||body.pairMedia)
     throw workflowError('仅可对照原项目资料复核单页正文。')
    const cfg=await layoutLibrary.bindings(p,conn)
    if(cfg.revision!==body.copyRefresh.bindingRevision||cfg.draftId!==null&&cfg.draftId!==draft.id)
     throw workflowError('版式配置已变化，原预览保留。')
    pages=rebindStrictCopyPages({source,draft,proof:derivedSource.copyOnlyProof,options:body.copyRefresh,digest:packageDigest})
    if(!pages)throw workflowError('原成果页面、资料或结构已变化，原预览保留。')
    assertProjectSourceMedia(pages,projectPhotos)
    bindingRevision=cfg.revision
    keepExistingMedia=true
   }else if(body.chronology){
    if(!eligiblePreview||!isRevision||!layoutLibrary||!projectPhotos)
     throw workflowError('仅可对当前项目待审预览的已核日期表试排。')
    const cfg=await layoutLibrary.bindings(p,conn)
    pages=chronologyPreview(source,draft,cfg,body.chronology,packageDigest)
    if(!pages)throw workflowError('日期、记录顺序、内容或版式已变；原预览保留。')
    assertProjectSourceMedia(pages,projectPhotos)
    bindingRevision=cfg.revision
    requiredVisualPageIds=[body.chronology.pageId]
    keepExistingMedia=true
   }else if(body.balanceOriginalPhoto){
    if(!eligiblePreview||!isRevision||!layoutLibrary||!projectPhotos)
     throw workflowError('仅可对当前仅用项目原图的已审预览试排。')
    const opts=body.balanceOriginalPhoto,cfg=await layoutLibrary.bindings(p,conn)
    const photo=photoBalanceTarget(source,draft,cfg,opts,packageDigest)
    if(!photo)throw workflowError('目标页、原图或排版配置已变更。')
    assertProjectSourceMedia([photo],projectPhotos)
    const [verified]=await resolveLayoutAssets([photo],p,conn,{signal})
    if(packageDigest(verified.nativeAssets)!==packageDigest(photo.nativeAssets))
      throw workflowError('重新核验的原图与已存页面不一致，原预览保留。')
    const fitted=photo.tablePart?balanceContinuationPhoto(photo):await fitOriginalPhotoCandidate(photo)
    if(!fitted)throw workflowError('无法无损调整当前续页。')
    pages=source.pages.map(page=>page===photo?fitted:page)
    bindingRevision=cfg.revision
    requiredVisualPageIds=[photo.id]
    keepExistingMedia=true
   }else if(body.formalPair){
    if(!eligiblePreview||!isRevision||!layoutLibrary||!projectPhotos||body.focusFigures||body.compareCharts||body.pairMedia)
     throw workflowError('仅可在已锁定的项目原图审阅稿上试排。')
    const cfg=await layoutLibrary.bindings(p,conn)
    pages=reflowFormalDecision(source,draft,cfg,body.formalPair,{digest:packageDigest,resolve:resolvePage})
    if(!pages)throw workflowError('页面内容、版式或版本已变更；原预览保留。')
    assertProjectSourceMedia(pages.filter(page=>page.id===body.formalPair.pageId),projectPhotos)
    bindingRevision=cfg.revision
    keepExistingMedia=true
   }else if(body.focusFigures){
    if(!eligiblePreview||!isRevision||source?.reviewPreview!==true||!layoutLibrary||!source.pages?.length||body.pairMedia||body.compareCharts)
     throw workflowError('仅能调整当前待审预览中的项目原图。')
    const opts=body.focusFigures,cfg=await layoutLibrary.bindings(p,conn)
    if(source.id!==opts.sourceVisualId||cfg.revision!==opts.bindingRevision||cfg.revision!==source.layoutBindingRevision||
       cfg.draftId!==null&&cfg.draftId!==draft.id)throw workflowError('预览或排版绑定已变动。')
    const revised=focusSelectedSourceFigures(source.pages,opts.pageIds)
    if(!revised)throw workflowError('所选页面当前不适合放大原图；原预览保留。')
    const ids=new Set(opts.pageIds)
    assertProjectSourceMedia(revised.filter(page=>ids.has(page.id)),projectPhotos)
    pages=revised
    bindingRevision=cfg.revision
    requiredVisualPageIds=opts.pageIds
    keepExistingMedia=true
   }else if(body.wrappedChain){
    const opt=body.wrappedChain
    if(job||!eligiblePreview||!isRevision||source?.reviewPreview!==true||source.id!==opt.sourceVisualId||
       source.draftId!==draft.id||!layoutLibrary||!source.pages?.length)throw workflowError('只可调整当前待审稿已通过审核的关系图。')
    const cfg=await layoutLibrary.bindings(p,conn)
    if(cfg.revision!==opt.bindingRevision||cfg.revision!==source.layoutBindingRevision||
       cfg.draftId!==null&&cfg.draftId!==draft.id||cfg.global||Object.keys(cfg.globalOverrides??{}).length||
       Object.keys(cfg.local??{}).length||Object.keys(cfg.manual??{}).length||Object.keys(cfg.contentMappings??{}).length)
       throw workflowError('版式配置已变化，原预览保留。')
    const values=source.pages.filter(page=>page.id===opt.pageId)
    const target=values[0],candidate=values.length===1&&prepareWrappedChainPage(target,opt.expectedAssetHash,mediaTheme(target.nativeLayout))
    if(!candidate)throw workflowError('未能确认流程图完整且字号有足够提升，原预览保留。')
    assertProjectSourceMedia([candidate.page],projectPhotos)
    pages=source.pages.map(page=>page===target?candidate.page:page)
    bindingRevision=cfg.revision
    requiredVisualPageIds=[target.id]
    keepExistingMedia=true
   }else if(body.compareCharts){
    if(!eligiblePreview||!isRevision||source?.reviewPreview!==true||!layoutLibrary||!source.pages?.length||body.pairMedia)
     throw workflowError('仅能调整当前待审预览中可比较的图表。')
    const cfg=await layoutLibrary.bindings(p,conn),opts=body.compareCharts
    if(source.id!==opts.sourceVisualId||cfg.revision!==opts.bindingRevision||cfg.revision!==source.layoutBindingRevision||
       cfg.draftId!==null&&cfg.draftId!==draft.id)throw workflowError('预览或排版绑定已变动。')
    const ids=new Set(opts.pageIds),selected=source.pages.filter(page=>ids.has(page.id))
    if(opts.display==='matrix'){
     if(selected.length!==1||opts.pageIds.length!==1||cfg.global||
        Object.keys(cfg.globalOverrides??{}).length||Object.keys(cfg.local??{}).length||
        Object.keys(cfg.manual??{}).length||Object.keys(cfg.contentMappings??{}).length)
      throw workflowError('版式配置已变化，原预览保留。')
     matrixProof=qualitativeChoiceMatrix(selected[0],draft,opts.expectedItemDigest,packageDigest)
     if(!matrixProof)throw workflowError('选定页面不是可逐项对读的已审定性比较表，原预览保留。')
     assertProjectSourceMedia(selected,projectPhotos)
     pages=source.pages.map(page=>page.id===matrixProof.id?matrixProof:page)
    }else{
     const presentations=new Map(selected.map(page=>[page.id,projectComparisonPresentation(page,opts.display)]))
     if(!ids.size||ids.size>8||opts.pageIds.length!==ids.size||selected.length!==ids.size||
        selected.some(page=>page.chartPresentation||!presentations.get(page.id)))
      throw workflowError('选定页面含不适合自动比较的图表；原预览保留。')
     assertProjectSourceMedia(selected,projectPhotos)
     pages=source.pages.map(page=>ids.has(page.id)?{...page,chartPresentation:presentations.get(page.id),...(opts.unitAssumed===true&&opts.display==='range'?{chartRangeUnitAssumed:true}:{})}:page)
    }
    bindingRevision=cfg.revision
    // A matrix is native tabular text. It needs normal browser overflow
    // verification, not the independently reserved raster/diagram gate.
    requiredVisualPageIds=matrixProof?undefined:opts.pageIds
    keepExistingMedia=true
   }else if(body.pairMedia){
    if(!eligiblePreview||!isRevision||!source?.reviewPreview||!layoutLibrary||!source.pages?.length)
     throw workflowError('仅能调整当前待审预览的双原图页面。')
    const config=await layoutLibrary.bindings(p,conn)
    if(config.revision!==body.pairMedia.bindingRevision||config.revision!==source.layoutBindingRevision||
       config.draftId!==null&&config.draftId!==draft.id)throw workflowError('排版绑定已变动，请刷新预览。')
    const target=source.pages.find(page=>page.id===body.pairMedia.pageId)
    if(!target)throw workflowError('目标页不属于当前预览。',404)
    assertProjectSourceMedia([target],projectPhotos)
    const paired=pairedEvidenceLayout(target)
    if(paired===target)throw workflowError('当前页面不适用全宽并列，原预览保留。')
    pages=source.pages.map(page=>page.id===target.id?paired:page)
    bindingRevision=config.revision
    requiredVisualPageIds=[target.id]
    keepExistingMedia=true
   }else if(body.applyHierarchyNumbering){
    if(job||!isRevision||!source?.pages?.length)throw workflowError('编号修订须从当前成果开始。')
    if(source.pages.some(page=>page.nativeLayout)&&!layoutLibrary)throw workflowError('版式配置暂不可核验。')
    const bindings=layoutLibrary?await layoutLibrary.bindings(p,conn):null
    if(bindings&&(bindings.revision!==body.expectedBindingRevision||
       source.layoutBindingRevision!==undefined&&bindings.revision!==source.layoutBindingRevision||
       bindings.draftId!==null&&bindings.draftId!==draft.id))throw workflowError('版式配置或稿件已变更，请重新打开当前成果。')
    pages=source.pages
    bindingRevision=source.layoutBindingRevision??null
    keepExistingMedia=true
   }else if(body.fitLogicPageIds){
    if(job||!layoutLibrary||!source?.pages?.length||!isRevision)throw workflowError('修订必须对应当前已发布的原生版式。',409)
    const config=await layoutLibrary.bindings(p,conn)
    if(config.draftId!==null&&config.draftId!==draft.id)throw workflowError('版式绑定属于旧稿。',409)
    pages=await fitExistingLogicPages(source,body,config.revision)
    requiredVisualPageIds=body.fitLogicPageIds
    bindingRevision=config.revision
   }else if(body.weightPageIds){
    if(job||!layoutLibrary||!source?.pages?.length||!source.pages.every(page=>page.nativeLayout)||!isRevision)throw workflowError('修订必须对应当前已发布的原生版式。',409)
    const config=await layoutLibrary.bindings(p,conn)
    if(config.draftId!==null&&config.draftId!==draft.id)throw workflowError('版式绑定属于旧稿。',409)
    pages=reflowVisualWeights(source,body,config.revision)
    requiredVisualPageIds=requiredVisualsForWeightRevision(source,pages,body.weightPageIds)
    bindingRevision=config.revision
   }else if(body.repairs){
    if(job||!layoutLibrary||!source?.pages?.length||!source.pages.every(page=>page.nativeLayout)||!isRevision)throw workflowError('修订必须对应当前已发布的原生版式。',409)
    const config=await layoutLibrary.bindings(p,conn)
    if(config.draftId!==null&&config.draftId!==draft.id)throw workflowError('版式绑定属于旧稿。',409)
    const result=await prepareEvidenceRevision({projectId:p.id,source,draft,request:body,observedBindingRevision:config.revision,...evidenceRegistryOps(conn)})
    pages=result.pages
    if(!result.changedPageIds.length)throw workflowError('没有可替换的证据图。',409)
    requiredVisualPageIds=result.changedPageIds
    bindingRevision=config.revision
   }else{
   if(isRevision&&!body.applyLibrary){
    if(!body.pageIds?.length||!body.layout)throw workflowError('请选择要调整的页面和版式。',400)
    const ids=new Set(body.pageIds)
    if([...ids].some(id=>!source.pages.some(page=>page.id===id)))throw workflowError('选定页面不在当前成果中。',404)
    pages=source.pages.map(page=>ids.has(page.id)?{...page,layout:body.layout,...(page.nativeLayout?{protectedLayout:{...page.protectedLayout,layoutId:body.layout}}:{})}:page)
   }else if(isRevision){pages=source.pages.map(p=>({...p}))
   }else{
    let number=0
    pages=draft.flow.flatMap(chapterId=>draft.blocks.filter(block=>block.chapterId===chapterId).flatMap(block=>workflowBlockItems(block).map(item=>({id:'visual-page-'+item.id,itemId:item.id,blockId:block.id,chapterId,itemCount:workflowBlockItems(block).length,number:++number,chapterTitle:draft.chapters.find(chapter=>chapter.id===chapterId)?.title??chapterId,sectionTitle:block.illustrative?'情景假设｜'+block.title:block.title,item:block.illustrative?{...item,title:'情景假设｜'+item.title}:item,layout:item.presentation?.layout??'points'}))))
   }
   if(job&&(draft.changedBlockId||noteTargets.size||draft.siteDesign)&&source?.draftId===draft.sourceDraftId){
    const oldPages=new Map(source.pages.map(page=>[page.id,page]))
    pages=pages.map(page=>{
     const old=oldPages.get(page.id)
     const scope=noteTargets.get(page.blockId)
     if(!old||changedMasters.has(page.item.illustration?.siteView?.pointId)||draft.siteDesign?.updatedBlocks.includes(page.blockId)||scope&&(!scope.itemIds||scope.itemIds.includes(page.itemId))
       ||page.blockId===draft.changedBlockId&&(!draft.changedItemId||page.itemId===draft.changedItemId))return page
     if((noteTargets.size||draft.siteDesign)&&old.nativeLayout)untouched.set(page.id,{...old,number:page.number})
     return {...page,...(old.illustrationPlan?{illustrationPlan:old.illustrationPlan}:{}),...(old.diagramApproach?{diagramApproach:old.diagramApproach}:{})}
    })
   }
   if(!pages.length)throw workflowError('当前脚本没有可生成的条目。')
   if(['linked-visual-per-page-v1','linked-visual-per-page-v2'].includes(draft.visualPolicy)){
    const invalid=pages.map(page=>({number:page.number,issue:pageVisualIssue(page.item)})).filter(page=>page.issue)
    if(invalid.length)throw workflowError('图文页存在未满足配图要求的内容：'+invalid.slice(0,6).map(p=>`第${p.number}页：${p.issue}`).join(' '))
    requiredVisualPageIds=pages.filter(page=>page.item.presentation?.visualException!=='calculation'&&!isTextLedPresentationPage(page.item)&&!isQualitativePresentationTable(page.item)).map(page=>page.id)
   }

   if(body.diagramApproaches){
    const diagrams=new Set(pages.filter(page=>page.item.diagram).map(page=>page.id))
    if(Object.keys(body.diagramApproaches).some(id=>!diagrams.has(id)))throw workflowError('图型设置须对应当前成果中的流程图。',400)
    pages=pages.map(page=>Object.hasOwn(body.diagramApproaches,page.id)?{...page,diagramApproach:body.diagramApproaches[page.id]}:page)
   }
   if(body.illustrationPlans){
    if(isRevision&&!body.applyLibrary)throw workflowError('补充配图需要按当前版式重新排版。',400)
    const textPages=new Set(pages.filter(page=>{
     const item=page.contentMappingSource?.item??page.item
     return page.illustrationPlan||(!item.illustration&&!item.illustrations&&!item.figure&&!item.figures?.length&&!item.diagram&&!item.timeline&&!item.chart&&!item.table)
    }).map(page=>page.id))
    if(Object.keys(body.illustrationPlans).some(id=>!textPages.has(id)))throw workflowError('补充配图须对应当前已确认稿中的文字页。',400)
    pages=pages.map(page=>Object.hasOwn(body.illustrationPlans,page.id)?{...page,illustrationPlan:body.illustrationPlans[page.id]}:page)
   }
   const toneOnly=!!body.figureTonePlans
   if(toneOnly){
    if(!isRevision||!body.applyLibrary||body.illustrationPlans||body.diagramApproaches)throw workflowError('请在已有成果中单独应用图片调色。',400)
    const changes=body.figureTonePlans
    const figures=new Map(pages.map(page=>[page.id,(page.item.figures??(page.item.figure?[page.item.figure]:[])).map(figure=>figure.materialId)]))
    if(Object.entries(changes).some(([id,plan])=>!figures.has(id)||plan.some(assetId=>!figures.get(id).includes(assetId))))
     throw workflowError('调色图片不属于当前已确认页。',400)
    pages=pages.map(page=>Object.hasOwn(changes,page.id)?{...page,figureTonePlan:changes[page.id]}:page)
   }
   if(projectPhotos)assertProjectSourceMedia(pages,projectPhotos)
   if(layoutLibrary){
    const saved=await layoutLibrary.bindings(p,conn)
    if(untouched.size&&saved.revision!==source.layoutBindingRevision)untouched.clear()
    observedBindingRevision=saved.revision
    if(toneOnly&&saved.revision!==(source.layoutBindingRevision??0))throw workflowError('有新的版式配置待应用，请应用后再处理图片。')
    if(job&&sourceDraft&&saved.draftId!==null&&saved.draftId!==draft.id){
     carry=await layoutLibrary.previewCarryBindings(p,sourceDraft,draft)
    }
    const config=carry??saved
    // Applying the same saved configuration is a geometric reflow. Earlier
    // verified media remain authoritative, including manually reviewed images.
    keepExistingMedia=isRevision&&body.applyLibrary&&config.revision===source.layoutBindingRevision
     &&!body.diagramApproaches&&!body.illustrationPlans&&!toneOnly
     &&source.pages.every(page=>page.nativeLayout&&!pendingWorkflowGraphics(page)
       &&nativeFigures(page.item).every((_,index)=>hasVisualMedia(page,'figure-'+index)))
    if(isRevision&&!body.applyLibrary&&[RENDERER,RENDERER_V2,RENDERER_V3].includes(source?.renderer)&&config.revision!==source.layoutBindingRevision)throw workflowError('另有版式配置待应用，请先应用该配置，再做单页修改。')
    if(body.applyLibrary&&body.expectedBindingRevision!==config.revision)throw workflowError('版式配置已经改变，请刷新后重排。')
    if(job||body.applyLibrary||config.revision||[RENDERER,RENDERER_V2,RENDERER_V3].includes(source?.renderer)||pages.some(p=>p.illustrationPlan||p.item.figure||p.item.figures?.length||p.item.illustration||p.item.illustrations||p.item.table||p.item.chart||p.item.timeline||p.item.diagram)){
     if(config.draftId!==null&&config.draftId!==draft.id)throw workflowError('版式绑定属于旧稿，请先在版式库为当前稿重新保存配置。')
     const changedPages=pages.filter(page=>!untouched.has(page.id))
     const reuseApplied=edited.size&&saved.revision===source?.layoutBindingRevision
     const oldById=new Map(reuseApplied?source.pages.map(page=>[page.id,page]):[])
     const compiled=reuseApplied?changedPages.map(page=>{
      const old=oldById.get(page.id)
      if(!old?.nativeLayout)throw workflowError('找不到这页已应用的版式。')
      // Retain template, style, geometry and project assets. Only replace the approved illustration instructions.
      const item={...old.item,illustration:page.item.illustration,illustrations:page.item.illustrations}
      return {...old,item,...(old.contentMappingSource?{contentMappingSource:{item:page.item,projectedFingerprint:packageDigest(item)}}:{})}
     }):await layout(()=>eligiblePreview?compilePreviewTables(changedPages,config,layoutLibrary.compilePages):layoutLibrary.compilePages(changedPages,config))
     if(eligiblePreview&&compiled.length!==changedPages.length)pages=compiled
     // Layout retries can reuse verified original bytes saved with the draft or with an earlier visual.
     const embedded=(source?.pages??[]).flatMap(page=>page.nativeAssets?.images??[]).map(asset=>[asset.materialId,{asset}])
     const checked=reuseStoredWebAssets?new Map([...embedded,...(job?.checkedWebFigures??[])].filter(([key,{asset}])=>
      asset?.source==='web'&&key&&key===asset.materialId&&asset.sourceHash&&asset.provenance?.source==='web'&&
      asset.provenance.sourceHash===asset.sourceHash&&acceptEmbeddedFigure(asset))):job?.checkedWebFigures
     const withVerifiedImages=checked?compiled.map(page=>{
      const assets=nativeFigures(page.item).filter(figure=>figure.source==='web')
       .map(figure=>{
        const asset=checked.get(figureAssetKey(figure))?.asset
        if(reuseStoredWebAssets&&!asset)throw unavailableLayoutMedia()
        return asset
       }).filter(Boolean)
      return assets.length?{...page,nativeAssets:{...page.nativeAssets,images:[...assets,...(page.nativeAssets?.images??[])]}}:page
     }):compiled
     if(projectPhotos)assertProjectSourceMedia(withVerifiedImages,projectPhotos)
     const resolved=keepExistingMedia||reuseApplied?compiled:await resolveLayoutAssets(withVerifiedImages,p,conn,{signal})
     const fitted=reuseApplied?resolved:await Promise.all(resolved.map(fitOriginalPhotoCandidate))
     const byPage=new Map(fitted.map(page=>[page.id,page]))
     pages=pages.map(page=>untouched.get(page.id)??byPage.get(page.id))
     bindingRevision=config.revision
    }
   }
   if(!keepExistingMedia){
    const previousPages=new Map(source?.pages.map(page=>[page.id,page]))
    const pending=pages.filter(page=>!untouched.has(page.id)).map(page=>{
     if(edited.has(page.itemId)){
      const old=previousPages.get(page.id),keys=edited.get(page.itemId)
      const prior=Object.entries(old?.nativeAssets?.generated??{})
      if(!old||[...keys].some(key=>!old.nativeAssets?.generated?.[key]?.sha256))throw unavailableLayoutMedia()
      return {...page,editOriginals:Object.fromEntries(prior.filter(([key])=>keys.has(key))),
       reuseGenerated:Object.fromEntries(prior.filter(([key])=>!keys.has(key)))}
     }
     if(!noteTargets.has(page.blockId)||!page.item.illustrations||source?.layoutBindingRevision!==bindingRevision)return page
     const old=previousPages.get(page.id)
     const unchanged=page.item.illustrations.filter(image=>old?.item.illustrations?.some(previous=>JSON.stringify(previous)===JSON.stringify(image)))
     const reuseGenerated=Object.fromEntries(unchanged.map(image=>{
      const key=illustrationKey(image)
      return [key,old.nativeAssets?.generated?.[key]]
     }).filter(([,asset])=>asset))
     return {...page,reuseGenerated}
    })
    if(reuseStoredWebAssets&&!prepareVisualMedia&&pending.some(page=>page.item.illustration||page.item.illustrations?.length||
     page.item.diagram||page.item.timeline||page.figureTonePlan?.length))throw unavailableLayoutMedia()
    if(projectPhotos)assertProjectSourceMedia(pending,projectPhotos)
    const prepared=prepareVisualMedia?await prepareVisualMedia(pending,p,draft,{signal,report,policy:job?.policy_snapshot,toneOnly,reuseMediaOnly,oldDays,jobId:job?.id,sourceVisualId:job?.payload.sourceVisualId}):pending
    const mediaPages=new Map(prepared.map(page=>[page.id,page]))
    pages=pages.map(page=>untouched.get(page.id)??mediaPages.get(page.id))
   }
   }
   const numberedPages=(photoProof?.change.companion||photoProof?.change.spatialInline||body.balanceOriginalPhoto||matrixProof||body.wrappedChain)?pages:bindReportNumbers(draft,pages)
   if(body.applyHierarchyNumbering&&numberedPages.every((page,i)=>page.hierarchyNumber===pages[i].hierarchyNumber&&page.hierarchyChapterNumber===pages[i].hierarchyChapterNumber))
    throw workflowError('当前成果已经采用统一编号。')
   pages=numberedPages
   if(matrixProof&&!preservesChoiceMatrix(source.pages,pages,matrixProof))
    throw workflowError('定性比较试排改变了非目标页，原预览保留。')
   if(photoProof&&!photoOnlyRenderPreservesContent({previousPages:source.pages,nextPages:pages,...photoProof}))
    throw workflowError('单页试排改变了受保护内容，原预览保留。')
   if(body.qualifiedRefresh&&!preservesQualifiedPages(source,pages,derivedSource.qualifiedRefreshProof))
    throw workflowError('定点修订改变了原版式或非目标页面，保留原预览。')
   if(body.copyRefresh&&!preservesStrictCopyPreview(source,pages,derivedSource.copyOnlyProof,body.copyRefresh))
    throw workflowError('试排改变了原结构或非目标页，原预览保留。')
   if(body.chronology&&!chronologyOnly(source.pages,pages,body.chronology.pageId,packageDigest))
    throw workflowError('时间序列试排改变了原标题、正文或非目标页；原预览保留。')
   if(body.balanceOriginalPhoto&&!onlyPhotoLayoutChanged(source.pages,pages,body.balanceOriginalPhoto.pageId))
    throw workflowError('试排改变了原图、正文、编号或非目标页，原预览保留。')
   if(body.formalPair&&!isFormalDecisionLayoutOnly(source.pages,pages,body.formalPair.pageId,packageDigest))
    throw workflowError('试排改变了正文或非目标页，原预览保留。')
   if(draft.clientReport?.editorial){
    const byItem=new Map(pages.map(page=>[page.itemId,page]))
    for(const group of groupedCases(draft.blocks)){
     const photos=new Set(group.flatMap(({item})=>(byItem.get(item.id)?.nativeAssets?.images??[])
      .filter(asset=>asset.sourceHash&&asset.format==='raster').map(asset=>asset.sourceHash)))
     if(photos.size<2)throw workflowError(group[0].item.caseStudy.name+'尚未取得至少两张不同的真实图片，案例图文未发布。')
    }
   }
   assertSiteViewLineage(pages)
   report?.({stage:'checking_presentation'})
   if(job?.payload.publishPinned){
    const required=job.pinnedArchivePhoto
    const hits=pages.filter(p=>p.blockId===required?.blockId&&nativeFigures(p.item).some(f=>f.materialId===required?.materialId&&f.textAnchor===required?.anchor))
    if(hits.length!==1)throw workflowError('归档原图未出现在已核验章页；旧成果保留。')
    const page=hits[0], figures=nativeFigures(page.item), index=figures.findIndex(f=>f.materialId===required.materialId)
    const asset=resolvePageFigureAsset(page,figures[index],index)
    if(asset?.source!=='project'||asset.sourceHash!==required.sourceHash||
       asset.provenance?.materialId!==required.materialId||asset.provenance?.sourceHash!==required.sourceHash)
      throw workflowError('归档原图在排版时不再可核；旧成果保留。')
    requiredVisualPageIds=[...new Set([...(requiredVisualPageIds??[]),page.id])]
   }
   if(bindingRevision!==null){
    await layout(async()=>{
     const qaOptions={signal,requiredVisualPageIds:requiredVisualPageIds?.filter(id=>{
      if(body.chronology?.pageId===id||body.photoReview||body.archivedPhotoCompanion||job?.payload.publishPinned&&pages.find(p=>p.id===id)?.blockId===job.pinnedArchivePhoto?.blockId&&nativeFigures(pages.find(p=>p.id===id).item).some(f=>f.materialId===job.pinnedArchivePhoto.materialId))return true
      const item=pages.find(page=>page.id===id)?.item
      return !isTextLedPresentationPage(item)&&!isQualitativePresentationTable(item)
     })}
     try{qa=await verifyLayoutPages(pages,qaOptions)}
     catch(error){
      if(photoProof?.change.companion){
       const fitted=fitPhotoCompanionClaim(pages,error,photoProof.change.targetPageId)
       if(!fitted||!photoOnlyRenderPreservesContent({previousPages:source.pages,nextPages:fitted,...photoProof}))throw error
       qa=await verifyLayoutPages(fitted,qaOptions)
       pages=fitted
       return
      }
      if(body.copyRefresh){
       const config=await layoutLibrary.bindings(p,conn)
       if(config.revision!==body.copyRefresh.bindingRevision||config.draftId!==null&&config.draftId!==draft.id)throw error
       const fixed=fitStrictCopyClaim(source,pages,derivedSource.copyOnlyProof,body.copyRefresh,error,config)
       if(!fixed)throw error
       qa=await verifyLayoutPages(fixed,qaOptions)
       pages=fixed
       return
      }
      if(body.qualifiedRefresh){
       const fitted=fitQualifiedTableOverflow(source,pages,derivedSource.qualifiedRefreshProof,error)
       if(!fitted)throw error
       qa=await verifyLayoutPages(fitted,qaOptions)
       pages=fitted
       return
      }
      if(body.formalPair||body.chronology||body.balanceOriginalPhoto||body.photoReview||body.archivedPhotoCompanion||body.wrappedChain||job?.payload.publishPinned&&!atomicStage)throw error
      if(eligiblePreview){
       const config=await layoutLibrary.bindings(p,conn)
       const verify=next=>verifyLayoutPages(next,qaOptions)
       const verifyMatrix=!isRevision?async next=>{
        const internal=await verify(next)
        await verifyLayoutPages(next,{...qaOptions,requiredVisualPageIds:qaOptions.requiredVisualPageIds??[]})
        return internal
       }:undefined
       const separated=body.reviewedStagePreview===true&&!isRevision?
        fitReviewedStageTableCompanions(pages,error,config,layoutLibrary.compilePages):null
       if(separated){
        // Browser QA still checks every page. No truncation/degraded export.
        qa=await verify(separated)
        pages=separated
        return
       }
       const updated=await fitMixedSourcePreview(pages,error,config,layoutLibrary.compilePages,verify,splitMeasuredPreviewTables,{verifyMatrix})
       pages=updated.pages
       qa=updated.qa
       return
      }
      if(!job?.payload.generatePresentation)throw error
      const config=await layoutLibrary.bindings(p,conn)
      pages=repairMeasuredPresentation(pages,error,config,layoutLibrary.compilePages,
       page=>resolvePage({page,globalOverrides:{theme:page.nativeLayout.theme},forceStacked:true}))
      qa=await verifyLayoutPages(pages,qaOptions)
     }
    })
   }
   if(atomicStage){
    const required=job.pinnedArchivePhoto
    const [page,...duplicates]=pages.filter(page=>page.blockId===required?.blockId&&nativeFigures(page.item).some(f=>f.materialId===required.materialId&&f.textAnchor===required.anchor))
    if(!page||duplicates.length)throw workflowError('阶段预览排版后无法核实原图。')
    const figures=nativeFigures(page.item),index=figures.findIndex(f=>f.materialId===required.materialId)
    const asset=resolvePageFigureAsset(page,figures[index],index)
    if(asset?.source!=='project'||asset.sourceHash!==required.sourceHash||asset.provenance?.sourceHash!==required.sourceHash)
     throw workflowError('阶段预览排版改变了原图。')
   }
   signal?.throwIfAborted()
   if(job){
    await beforeSave?.()
    await begin()
    await assertCurrent?.(conn)
    if(layoutLibrary&&(await layoutLibrary.bindings(p,conn)).revision!==observedBindingRevision)throw workflowError('出图期间版式已变化，请按新版式重新生成。')
    if(carry)await layoutLibrary.carryBindings(p,sourceDraft,draft,conn)
    const running=(await conn.query("SELECT status FROM jobs WHERE project_id=$1 AND id=$2 FOR UPDATE",[p.id,job.id])).rows[0]
    if(running?.status!=='running')throw workflowError('生成任务已中止，成果未提交。')
    signal?.throwIfAborted()
   }

   if(!job&&projectSourcePreview&&body.reviewedStagePreview===true){
    if(typeof assertCurrent!=='function')throw workflowError('阶段预览缺少提交前的原资料复核。')
    await assertCurrent(conn)
   }
   const id=randomUUID(),version=(previous?.version??0)+1,createdAt=new Date().toISOString(),document={id,version,publicCopyVersion:PUBLIC_COPY_VERSION,projectName:draft.projectName,...(eligiblePreview?{reviewPreview:true}:{}),draftId:draft.id,draftVersion:draft.version,theme:source?.theme??VISUAL_THEME,pages,evidence:draft.evidence,...(draft.clientReport?.editorial?{editorial:{...draft.clientReport.editorial,title:draft.clientReport.title}}:{}),createdAt,sourceVisualId:source?.id??null,...(draft.generationMode==='one-pass'?{generationMode:draft.generationMode}:{})}
   const researchScope=workflowResearchScope(draft.research)
   if(researchScope)document.researchScope=researchScope
   if(bindingRevision!==null&&document.editorial){
    document.openingLayoutVersion=OPENING_LAYOUT_VERSION
    // Layout-only revisions keep the opening policy of their source visual.
    if((!isRevision&&!body.copyRefresh&&!body.qualifiedRefresh)||source?.openingCopyVersion===OPENING_COPY_VERSION)document.openingCopyVersion=OPENING_COPY_VERSION
   }
   if(document.editorial||researchScope?.completion==='partial')document.pageCount=pages.length+reportOpeningPages(document).length
   if(bindingRevision!==null){
    document.layoutBindingRevision=bindingRevision;document.renderer=pages.some(p=>p.nativeLayout.renderer===RENDERER_V3)?RENDERER_V3:pages.some(p=>p.nativeLayout.renderer===RENDERER_V2)?RENDERER_V2:RENDERER;document.layoutQa=qa;document.layoutSkillIds=['V07','V08','V10','V11','V12','V13','Q07']
    document.renderedHtml=renderVisualDeck(document);document.renderedHtmlHash=packageDigest(document.renderedHtml)
   }
   await conn.query('INSERT INTO workflow_visuals(id,project_id,version,draft_id,document) VALUES($1,$2,$3,$4,$5)',[id,p.id,version,draft.id,document])
   if(bindingRevision!==null)for(const page of pages)for(const ref of page.nativeLayout.resourceRefs){
    await conn.query('INSERT INTO layout_library_usage(visual_id,resource_id,resource_version,page_id,project_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(visual_id,resource_id,page_id) DO NOTHING',[id,ref.resourceId,ref.version,page.id,p.id])
   }
   const pageCount=document.pageCount??pages.length,delivery=workflowDeliveryResult(draft,{visualVersion:version,pageCount})
   const result={id,version,draftId:draft.id,pageCount,status:delivery.status,...(eligiblePreview?{reviewPreview:true}:{})}

   await conn.query('INSERT INTO workflow_visual_requests(project_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4)',[p.id,body.requestId,hash,result])
   if(job)await conn.query("UPDATE jobs SET status=$4,result=$2,finished_at=now(),progress=$3 WHERE id=$1",[
    job.id,{...jobResult,...delivery,workflowDraftId:draft.id,workflowVersion:draft.version,visualId:id,visualVersion:version,pageCount},taskProgress(delivery.status),delivery.status,
   ])
   if(job?.payload.noteTargets){
    if(sourceJobId){
     const ids=job.payload.annotationIds
     const updated=await conn.query(`UPDATE annotations SET status='completed',batch_id=$4
      WHERE project_id=$1 AND batch_id=$2 AND id=ANY($3::uuid[]) AND status IN ('submitted','failed','interrupted')`,[p.id,sourceJobId,ids,job.id])
     if(updated.rowCount!==ids.length)throw workflowError('原批注已变化，旧稿未发布。')
    }else await conn.query("UPDATE annotations SET status='completed' WHERE batch_id=$1 AND status='submitted'",[job.id])
   }
   await conn.query('COMMIT');return result
  }catch(error){if(transaction)await conn.query('ROLLBACK');throw error}finally{if(conn!==db)conn.release()}
 }
 const filename=doc=>`${doc.projectName.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,90)}_${doc.reviewPreview?'排版预览':doc.researchScope?.completion==='partial'?'阶段成果':'汇报成果'}_V${doc.version}.html`
 async function listArtifacts(p){return(await query('SELECT * FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC',[p.id])).map(row=>{const doc=hydrate(row);return {id:`workflow-visual-${row.id}-html`,filename:filename(doc),kind:'workflow-visual',bytes:Buffer.byteLength(renderVisualDeck(doc)),version:doc.version,draftVersion:doc.draftVersion,pageCount:doc.pageCount??doc.pages.length,status:doc.reviewPreview?'review-pending':'generated',...(doc.reviewPreview?{reviewPreview:true}:{})}})}
 async function readArtifact(p,id){const match=/^workflow-visual-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-html$/.exec(id);if(!match)throw workflowError('成果文件不存在。',404);const row=(await query('SELECT * FROM workflow_visuals WHERE project_id=$1 AND id=$2',[p.id,match[1]]))[0];if(!row)throw workflowError('成果文件不存在。',404);const doc=hydrate(row);return {data:Buffer.from(renderVisualDeck(doc)),filename:filename(doc),reviewPreview:doc.reviewPreview===true,contentType:'text/html; charset=utf-8'}}
 async function presentationHtml(p,draftId){
  const [row]=await query('SELECT * FROM workflow_visuals WHERE project_id=$1 AND draft_id=$2 ORDER BY version DESC LIMIT 1',[p.id,draftId])
  if(!row)throw workflowError('找不到此版图文汇报。',404)
  return renderVisualDeck(hydrate(row))
 }
 return {current,generate,listArtifacts,readArtifact,presentationHtml}
}
