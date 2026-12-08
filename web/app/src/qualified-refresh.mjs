import {isDeepStrictEqual as same} from 'node:util'
import {applyQualifiedFields} from './repair-writer.mjs'
import {historicalQualificationRetry,spatialQualification,thresholdQualification} from './scope-handoff-pin.mjs'
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
export function equalQualificationBuild(current,original,target,build){
 if(same(current.research,original.research)&&same(current.clientReport,original.clientReport))return true
 const allowBuildLabels=spatialQualification({qualification:target})||thresholdQualification({qualification:target})||
  historicalQualificationRetry({qualification:target,qualificationPreflightRetryOf:build?.qualificationPreflightRetryOf})
 if(!allowBuildLabels||!sha(build?.researchSkillHash)||!sha(build?.reportSkillHash)||
    !sha(original.research?.plan?.skillHash)||!sha(original.clientReport?.skillHash)||
    current.research?.plan?.skillHash!==build.researchSkillHash||current.clientReport?.skillHash!==build.reportSkillHash)return false
 // Permit exactly the two new build labels from the saved job, not a changed
 // plan, facts, references, section order or editorial disposition.
 return same({...current.research,plan:{...current.research.plan,skillHash:original.research.plan.skillHash}},original.research)&&
  same({...current.clientReport,skillHash:original.clientReport.skillHash},original.clientReport)
}
// Rows and plans are created server-side from the same-project completed write and earlier audit.
export function proveQualifiedRefresh({current,original,plan,target,originalSource,currentBuild}){
 if(!current||!original||!plan||!target||current.id===original.id||
    current.sourceDraftId!==original.id||current.version!==original.version+1||
    current.outlineVersion!==original.outlineVersion||current.inputHash!==original.inputHash||
    current.research?.reviewStatus!=='approved'||current.sourceOnlyResearchJobId!==originalSource||
    original.sourceOnlyResearchJobId!==originalSource||
    !equalQualificationBuild(current,original,target,currentBuild)||!same(current.evidence,original.evidence))return null
 const block=current.blocks.find(b=>b.id===target.blockId)
 const item=block?.items.find(i=>i.id===target.itemId)
 if(!item)return null
 const changes=plan.edits.map(x=>({path:x.path,text:x.path==='sectionText'?block.sectionText:x.path.split('.').reduce((h,k)=>h?.[k],item)}))
 let reconstructed
 try{reconstructed=applyQualifiedFields(original,plan,JSON.stringify({changes}))}catch{return null}
 if(!same(reconstructed.blocks,current.blocks))return null
 const oldItem=original.blocks.find(b=>b.id===target.blockId)?.items.find(i=>i.id===target.itemId)
 return {sourceVisualId:target.visualId,pageId:target.pageId,oldDraftId:original.id,newDraftId:current.id,oldItem,newItem:item}
}
export function qualifiedRefreshPages(source,draft,config,request,proof,digest){
 if(!proof||source?.id!==request.sourceVisualId||source.id!==proof.sourceVisualId||source.reviewPreview!==true||
    source.draftId!==proof.oldDraftId||draft.id!==proof.newDraftId||
    config.revision!==request.bindingRevision||source.layoutBindingRevision!==config.revision||
    config.draftId!==null&&config.draftId!==draft.id||
    !Array.isArray(source.pages)||!same(source.evidence,draft.evidence)||proof.pageId!==request.pageId)return null
 const hits=source.pages.filter(pg=>pg.itemId===proof.oldItem.id)
 const [page]=hits
 if(hits.length!==1||page.id!==request.pageId||page.tablePart||page.contentMappingSource||!page.nativeLayout||
    !same(page.item,proof.oldItem)||digest(page.item)!==request.expectedItemDigest)return null
 return source.pages.map(pg=>pg===page?{...pg,item:proof.newItem}:pg)
}
export function preservesQualifiedPages(source,pages,proof){
 if(!source||!proof||source.pages.length!==pages?.length)return false
 let replaced=0
 for(const [i,page] of source.pages.entries()){
  const next=pages[i]
  if(page.id!==proof.pageId){if(!same(page,next))return false;continue}
  if(!same(next,{...page,item:proof.newItem}))return false
  replaced++
 }
 return replaced===1
}

const roles=['title','claim','body','table','source']
const eps=1e-6
const finite=Number.isFinite
// Reclaim only the explicitly empty body row. Clip, change font or move neighbouring pages: never.
export function fitQualifiedTableOverflow(source,pages,proof,error){
 if(!preservesQualifiedPages(source,pages,proof)||error?.code!=='LAYOUT_PAGE_UNFIT'||
    !Array.isArray(error.pageIssues)||error.pageIssues.length<1||error.pageIssues.length>2)return null
 const page=pages.find(p=>p.id===proof.pageId),native=page?.nativeLayout,canvas=native?.canvas,layout=native?.layout,slots=layout?.slots
 if(!canvas||!finite(canvas.height)||canvas.height<500||canvas.height>2400||
    !['pre-design-native-html-v1.0','pre-design-native-html-v2.0'].includes(native.renderer)||
    !Array.isArray(page.item.points)||page.item.points.length||
    !Array.isArray(page.item.table?.rows)||!page.item.table.rows.length||page.tablePart||!Array.isArray(slots))return null
 if(layout.kind==='composition')return fitQualifiedCompositionClaim(pages,page,error)
 if(layout.kind!=='table'||!same(slots.map(s=>s.role),roles))return null
 for(let i=0;i<slots.length;i++){
  const s=slots[i],r=s.rect
  if(!r||s.binding||s.layer!=null&&s.layer!==0||s.id&&s.id!==s.role||
    ![r.x,r.y,r.w,r.h].every(finite)||r.w<=0||r.h<=0||
    r.x<0||r.y<0||r.x+r.w>1+eps||r.y+r.h>1+eps||
    Math.abs(r.x-slots[0].rect.x)>eps||Math.abs(r.w-slots[0].rect.w)>eps||
    i>0&&r.y+eps<slots[i-1].rect.y+slots[i-1].rect.h)return null
 }
 const debts=new Map()
 for(const issue of error.pageIssues){
  if(issue.pageId!==page.id||issue.code!=='overflow'||!['claim','table'].includes(issue.slot)||debts.has(issue.slot)||
     issue.slotId||issue.binding||!Number.isInteger(issue.scrollHeight)||!Number.isInteger(issue.clientHeight)||
     !Number.isInteger(issue.scrollWidth)||!Number.isInteger(issue.clientWidth)||issue.scrollWidth>issue.clientWidth||
     issue.clientHeight<=0||issue.scrollHeight<=issue.clientHeight)return null
  const slot=slots.find(s=>s.role===issue.slot)
  // Chromium's measurements use the same pixel canvas. A stale or differently-sized observation cannot allocate space.
  if(Math.abs(slot.rect.h*canvas.height-issue.clientHeight)>2)return null
  debts.set(issue.slot,(issue.scrollHeight-issue.clientHeight+6)/canvas.height)
 }
 const claim=debts.get('claim')??0,table=debts.get('table')??0
 if(slots[2].rect.h-claim-table<Math.max(.018,14/canvas.height))return null
 const adjusted=slots.map(s=>s.role==='claim'?{...s,rect:{...s.rect,h:s.rect.h+claim}}:
  s.role==='body'?{...s,rect:{...s.rect,y:s.rect.y+claim,h:s.rect.h-claim-table}}:
  s.role==='table'?{...s,rect:{...s.rect,y:s.rect.y-table,h:s.rect.h+table}}:s)
 return pages.map(p=>p===page?{...p,nativeLayout:{...native,layout:{...layout,slots:adjusted}}}:p)
}

// A four-band composition has no empty body row to borrow. Use only measured
// whitespace around a proved claim. Fonts, table, source and other pages do not move.
function fitQualifiedCompositionClaim(pages,page,error){
 const native=page.nativeLayout, {canvas,layout}=native, slots=layout.slots
 if(!Number.isFinite(canvas.width)||canvas.width<500||canvas.width>4000||error.pageIssues.length!==1||
    !same(slots.map(s=>s.role),['title','claim','table','source']))return null
 const scaling=canvas.height
 for(const [i,s] of slots.entries()){
  const r=s.rect
  if(!r||s.binding||s.layer!=null&&s.layer!==0||s.id&&s.id!==s.role||
     ![r.x,r.y,r.w,r.h].every(finite)||r.w<=0||r.h<=0||r.x<0||r.y<0||
     r.x+r.w>1+eps||r.y+r.h>1+eps||
     Math.abs(r.x-slots[0].rect.x)>eps||Math.abs(r.w-slots[0].rect.w)>eps||
     i>0&&r.y+eps<slots[i-1].rect.y+slots[i-1].rect.h)return null
 }
 const [issue]=error.pageIssues, title=slots[0].rect, claim=slots[1].rect, table=slots[2].rect
 if(issue.pageId!==page.id||issue.slot!=='claim'||issue.code!=='overflow'||issue.slotId||issue.binding||
    ![issue.scrollHeight,issue.clientHeight,issue.scrollWidth,issue.clientWidth].every(Number.isInteger)||
    issue.clientHeight<=0||issue.clientWidth<=0||issue.scrollHeight<=issue.clientHeight||issue.scrollWidth>issue.clientWidth||
    Math.abs(claim.h*scaling-issue.clientHeight)>2||Math.abs(claim.w*canvas.width-issue.clientWidth)>2)return null
 const margin=Math.max(8,Math.ceil(scaling*.009)), upRoom=Math.floor((claim.y-title.y-title.h)*scaling+eps)-margin,
  downRoom=Math.floor((table.y-claim.y-claim.h)*scaling+eps)-margin,
  need=issue.scrollHeight-issue.clientHeight+6
 if(upRoom<0||downRoom<0||need>upRoom+downRoom||need>Math.min(56,scaling*.065))return null
 const up=Math.max(need-downRoom,Math.min(upRoom,Math.ceil(need/2)))
 const adjusted=slots.map((slot,i)=>i===1?{...slot,rect:{...claim,y:claim.y-up/scaling,h:claim.h+need/scaling}}:slot)
 return pages.map(p=>p===page?{...p,nativeLayout:{...native,layout:{...layout,slots:adjusted}}}:p)
}
