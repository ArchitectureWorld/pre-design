import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {workflowBlockItems} from '../web/app/src/workflow-content.mjs'
import {reportOpeningPages} from '../web/app/src/workflow-visual-view.mjs'
import {isTextLedPresentationPage,isQualitativePresentationTable} from '../web/app/src/presentation-page-policy.mjs'

const exec=promisify(execFile)
const sha256=value=>createHash('sha256').update(value).digest('hex')
export function layoutContinuation(project,expectedSource,requestedSource){
  const checkpoint=project.workflow?.layoutCheckpoint,source=project.jobs.find(j=>j.id===requestedSource)
  assert(expectedSource===requestedSource&&source?.kind==='workflow'&&source.status==='failed'&&
    checkpoint?.sourceJobId===requestedSource&&checkpoint.draftId&&project.outline.status==='confirmed'&&
    checkpoint.outlineVersion===project.outline.version,'仅排版的来源须为本批失败作业、当前目录与存档稿件')
  return {baseRevision:project.revision,outlineVersion:checkpoint.outlineVersion,sourceJobId:requestedSource}
}

const sourceIdentity=e=>e?.kind==='project_record'?[e.kind,e.sourceId,e.sourceKind,e.recordId,e.informationClass,e.dossierHash,e.contentHash,e.startLine,e.endLine,e.quote]:
  [e?.kind,e?.materialId??e?.url,e?.quote,e?.contentHash??null]
function comparable(finding,lookup){
  return {...finding,conclusions:finding.conclusions.map(({evidenceIndexes,...c})=>({...c,sources:evidenceIndexes.map(i=>{
    const e=lookup(i)
    assert(e,'发布稿缺少研究结论引用的依据')
    return sourceIdentity(e)
  })}))}
}
export function verifyPublication(project,{sourceJobId,deliveryJobId,layoutDraftId,baseline},research,artifacts){
  const draft=project.workflow.current,deck=project.workflow.visuals.current,job=project.jobs.find(j=>j.id===deliveryJobId)
  assert(job?.kind==='workflow'&&job.status==='completed','本次发布作业未成功')
  const result=job.result
  if(sourceJobId!==deliveryJobId){
    assert(result?.resumedFromJobId===sourceJobId&&layoutDraftId===draft?.id,'发布作业未绑定本轮排版来源与原稿')
  }else assert(!result?.resumedFromJobId,'意外的排版续跑来源')
  assert(draft?.generationMode==='one-pass'&&draft.jobId===sourceJobId&&!draft.stale&&deck&&!deck.stale&&deck.draftId===draft.id&&
    deck.draftVersion===draft.version&&project.outline.status==='confirmed'&&draft.outlineVersion===project.outline.version&&
    draft.inputHash===project.outline.currentInputHash,'当前稿件、原件、目录或图文与本轮作业不匹配')
  assert(draft.version>baseline.draftVersion&&deck.version>baseline.visualVersion&&draft.id!==baseline.draftId&&deck.id!==baseline.visualId,
    '成果不是本次提交之后的新版本')
  assert(result?.visualId===deck.id&&result.visualVersion===deck.version&&result.workflowDraftId===draft.id&&result.workflowVersion===draft.version,
    '平台保存的发布结果属于其他作业或版本')
  assert(research.outcome==='research-approved'&&research.jobId===sourceJobId&&draft.research?.reviewStatus==='approved'&&
    [sourceJobId,research.sourceJobId].filter(Boolean).includes(draft.research.jobId),'发布稿缺少本批通过的逐节研究')
  assert.deepEqual(draft.research.findings.map(f=>f.taskId),research.sections.map(s=>s.taskId),'发布研究卡没有覆盖本轮任务')
  const calculations=research.sections.flatMap(s=>s.toolExecutions?.length?[{taskId:s.taskId,
    receipts:s.toolExecutions.map(({sourceJobId,sourceAttemptId,affectedSteps,...original})=>original)}]:[])
  assert.deepEqual(draft.research.calculations??[],calculations,'发布稿的复算收执与已审采用部分不符')
  const limits=research.sections.flatMap(s=>s.adoptedScope?[{taskId:s.taskId,...s.adoptedScope}]:[])
  assert.deepEqual(draft.research.scopeReviews??[],limits,'发布稿没有照录范围复核批准的条件及保留缺口')
  let sourced=false
  for(const [i,section] of research.sections.entries()){
    assert.deepEqual(comparable(draft.research.findings[i],i=>draft.evidence[i]),
      comparable(section.finding,i=>section.sources.find(e=>e.index===i)),'发布结论与独立审核的研究卡或依据不同')
    if(section.sources.length)sourced=true
  }
  assert(sourced,'本轮没有可溯源的研究结论，无法验证有据交付')
  const items=draft.flow.flatMap(id=>draft.blocks.filter(b=>b.chapterId===id).flatMap(b=>workflowBlockItems(b).map(item=>[b.id,item.id])))
  assert(items.length&&new Set(items.map(([,id])=>id)).size===items.length,'当前文稿缺少唯一页脚本')
  assert.deepEqual(deck.pages.map(p=>[p.blockId,p.itemId]),items,'图文页与本轮逐页脚本不同')
  const pageIds=[...reportOpeningPages(deck),...deck.pages].map(page=>page.id)
  assert(new Set(pageIds).size===pageIds.length&&pageIds.length===result.pageCount,'平台发布页数或编号不符')
  const htmlId='workflow-visual-'+deck.id+'-html',pdfId='workflow-'+draft.id+'-pdf'
  const html=artifacts.find(a=>a.id===htmlId),pdf=artifacts.find(a=>a.id===pdfId)
  assert(html?.kind==='workflow-visual'&&html.version===deck.version&&html.draftVersion===draft.version&&html.pageCount===pageIds.length&&
    pdf?.kind==='client-report'&&pdf.draftId===draft.id&&pdf.version===draft.version&&pdf.outlineVersion===draft.outlineVersion,'成果列表缺少本次版本的图文或 PDF')
  return {sourceJobId,deliveryJobId,draftId:draft.id,draftVersion:draft.version,visualId:deck.id,visualVersion:deck.version,
    pages:pageIds.length,contentPages:deck.pages.length,pageIds,htmlId,pdfId,layoutQa:deck.layoutQa??null}
}

function imageReceipt(asset,role,markup,generated){
  const match=/^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/]+={0,2})$/i.exec(asset?.dataUrl??'')
  assert(match,'页面图像缺少可核对的实际字节')
  const actual=sha256(Buffer.from(match[1],'base64'))
  if(asset.sha256||generated)assert.equal(actual,asset.sha256,'页面图像与存档哈希不符')
  if(generated&&asset.engine!=='elkjs')assert(asset.promptId&&asset.provider&&asset.model&&asset.requestKey,'生成图缺少媒体任务收执')
  return {role,sha256:actual,sourceHash:asset.sourceHash,materialId:asset.materialId,displayed:markup.includes(asset.dataUrl),
    engine:asset.engine,requestKey:asset.requestKey,promptId:asset.promptId,provider:asset.provider,model:asset.model,lineage:asset.lineage}
}
export function inspectMarkup(html,deck,pageIds){
  const markup=html.toString('utf8')
  assert.match(markup,/<(?:!doctype html|html)\b/i)
  const matches=[...markup.matchAll(/\bdata-visual-page="([^"]+)"/g)]
  assert.deepEqual(matches.map(m=>m[1]),pageIds,'下载的页面与本次发布顺序不同')
  const fragments=new Map(matches.map((m,i)=>[m[1],markup.slice(m.index,matches[i+1]?.index)]))
  const pages=deck.pages.map(page=>{
    const fragment=fragments.get(page.id),assets=page.nativeAssets??{},originals=assets.images?.length?assets.images:assets.image?[assets.image]:[]
    const images=[...originals.map((asset,i)=>imageReceipt(asset,'source-'+(i+1),fragment,false)),
      ...Object.entries(assets.generated??{}).map(([role,asset])=>imageReceipt(asset,role,fragment,true))]
    const chart=!!page.item.chart&&/data-chart-type=/.test(fragment)
    const qualitativeTable=isQualitativePresentationTable(page.item)&&/<table\b/.test(fragment)
    return {pageId:page.id,itemId:page.itemId,blockId:page.blockId,title:page.item.title,paragraphs:page.item.paragraphs,points:page.item.points,
      visualAnchor:page.item.presentation?.visualAnchor,visualException:page.item.presentation?.visualException,images,chart,qualitativeTable,
      visualVerified:chart||images.some(image=>image.displayed)||page.item.presentation?.visualException==='calculation'||isTextLedPresentationPage(page.item)||qualitativeTable}
  })
  return {pageEvidence:pages,missingVisuals:pages.filter(p=>!p.visualVerified).map(p=>p.pageId),htmlSha256:sha256(html)}
}
export async function pdfPageCount(filename){
  const {stdout}=await exec('pdfinfo',[filename],{encoding:'utf8',timeout:60_000,env:{...process.env,LC_ALL:'C'}})
  const count=Number(/^Pages:\s+(\d+)\s*$/m.exec(stdout)?.[1])
  assert(Number.isSafeInteger(count)&&count>0,'PDF 缺少可解析的页面')
  return count
}
