import {isDeepStrictEqual as equal} from 'node:util'
import {createHash} from 'node:crypto'

const id=/^[a-zA-Z0-9_-]{1,140}$/u
const hash=/^[0-9a-f]{64}$/u
const publicSpatial=/地貌|水面|山体|水库|场地|岸线|街道|入口|广场|山脊|沟谷|建筑|步道/u
const sensitiveEvidenceClaim=/\d|原件|场景概念|现状航拍|权属|红线|水质|污染|有权|合法|合规|期限|航拍|方位|距离|高程/u
const noPrivate=/本页|本轮|原件|资料来源|制作|工作说明|讲稿/u
const layoutFields=['itemId','blockId','chapterId','hierarchyNumber','sectionTitle']
const digest=x=>createHash('sha256').update(JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex')

export function exactPhotoTablePartition({pages,sourcePageId,draftItem}){
 if(!Array.isArray(pages)||!id.test(sourcePageId)||!Array.isArray(draftItem?.table?.rows))return null
 const group=pages.filter(p=>p.tablePart?.sourcePageId===sourcePageId)
 const start=pages.indexOf(group[0]),rows=draftItem.table.rows
 if(start<0||group.length<2||group[0]?.id!==sourcePageId||new Set(group.map(p=>p.id)).size!==group.length)return null
 let offset=0
 for(const [i,p] of group.entries()){
  const t=p.tablePart
  if(pages[start+i]!==p||!layoutFields.every(k=>equal(p[k],group[0][k]))||
     t.part!==i+1||t.parts!==group.length||t.rowStart!==offset||!Number.isInteger(t.rowEnd)||t.rowEnd<=offset||t.rowEnd>rows.length||
     !equal(p.item?.table,{...draftItem.table,rows:rows.slice(offset,t.rowEnd)}))return null
  const expected=i===0?{...draftItem,table:p.item.table}:{...draftItem,title:draftItem.title.endsWith('（续）')?draftItem.title:draftItem.title+'（续）',
    paragraphs:[],points:[],table:p.item.table}
  if(i)delete expected.textBlocks
  if(!equal(p.item,expected))return null
  offset=t.rowEnd
 }
 return offset===rows.length?{start,group}:null
}

// A new, narrowly bounded visual companion rather than editing the table or
// its pagination. A model must still independently match the original photo.
export function preparePhotoCompanion({pages,draftBlock,draftItem,sourcePageId,approvedTaskIds,asset}){
 const f=exactPhotoTablePartition({pages,sourcePageId,draftItem})
 if(!f||!(approvedTaskIds instanceof Set)||!approvedTaskIds.has(draftBlock?.sourceTaskId??draftBlock?.id)||
    draftBlock?.id!==f.group[0].blockId||!draftBlock.items?.includes(draftItem)||!draftItem.evidenceIndexes?.length||
    !Array.isArray(draftItem.paragraphs)||draftItem.paragraphs.length<1||
    !asset?.materialId||!hash.test(asset.sha256)||asset.contentStatus!=='metadata-only')return null
 const [lead]=draftItem.paragraphs
 if(typeof lead!=='string'||lead.length>100||noPrivate.test(lead))return null
 const front=lead.split(/[，。；]/u)[0]
 if(front.length<8||front.length>36||!publicSpatial.test(front)||sensitiveEvidenceClaim.test(front))return null
 const companionId=sourcePageId+'-photo'
 if(!id.test(companionId)||pages.some(x=>x.id===companionId||x.item?.figure?.materialId===asset.materialId||
    x.item?.figures?.some(fig=>fig.materialId===asset.materialId)))return null
 const request={sourcePageId,companionId,taskId:draftBlock.sourceTaskId??draftBlock.id,materialId:asset.materialId,
  materialHash:asset.sha256,draftItemHash:digest(draftItem),groupHash:digest(f.group),visualPagesHash:digest(pages),
  approvedAnchorClause:front,openParagraph:lead}
 const item={title:draftItem.title,paragraphs:[lead],points:[],pageIntent:{relationship:'spatial',visualPriority:'text'},
  evidenceIndexes:[...draftItem.evidenceIndexes],...(draftItem.researchRefs?{researchRefs:structuredClone(draftItem.researchRefs)}:{})}
 return {request,scopeHash:digest(request),item,insertAfter:f.group.at(-1).id}
}

export function bindPhotoCompanionReview(plan,record){
 if(!plan||record?.scopeHash!==plan.scopeHash||record?.decision!=='depicts-page-object'||
   record.materialId!==plan.request.materialId||record.materialHash!==plan.request.materialHash||
   !/^[\p{L}、·]{3,24}$/u.test(record.anchor??'')||!plan.request.approvedAnchorClause.includes(record.anchor)||
   sensitiveEvidenceClaim.test(record.anchor)||typeof record.observed!=='string'||!record.observed.includes(record.anchor))return null
 const {anchor}=record
 return {targetPageId:plan.request.companionId,insertAfter:plan.insertAfter,
  item:{...plan.item,figure:{source:'project',materialId:record.materialId,caption:anchor,textAnchor:anchor},
    pageIntent:{relationship:'spatial',visualPriority:'balanced'},presentation:{layout:'image-left',visualAnchor:anchor,figureReference:'见图'}},
  binding:{scopeHash:plan.scopeHash,originalAssetDigest:record.materialHash,sourcePageId:plan.request.sourcePageId}}
}

// A measured-only, one-pass fit of the companion's own reading column. It
// must have unused room in the same column; the font size and all photo,
// existing pages, text, and other slots stay untouched.
export function fitPhotoCompanionClaim(pages,error,target){
 const [issue,...other]=error?.pageIssues??[]
 if(error?.code!=='LAYOUT_PAGE_UNFIT'||other.length||issue?.pageId!==target||issue.code!=='overflow'||
    issue.slot!=='claim'||issue.binding||![issue.clientHeight,issue.scrollHeight,issue.scrollWidth,issue.clientWidth].every(Number.isFinite)||
    issue.clientHeight<=0||issue.scrollHeight<=issue.clientHeight+2||issue.scrollWidth>issue.clientWidth+2)return null
 const page=pages.find(p=>p.id===target),spec=page?.nativeLayout,slots=spec?.layout?.slots
 if(!page||!target.endsWith('-photo')||page?.item?.presentation?.figureReference!=='见图'||
    spec.resourceRefs?.length||Object.keys(spec.manual??{}).some(k=>k!=='theme')||!Array.isArray(slots))return null
 const claims=slots.filter(s=>s.role==='claim')
 if(claims.length!==1)return null
 const slot=claims[0],r=slot.rect
 if(!r||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.h<=0)return null
 const proposed=Math.ceil(r.h*(issue.scrollHeight+6)/issue.clientHeight*1000)/1000
 const limit=Math.min(.94,...slots.filter(s=>s!==slot&&s.rect?.x<r.x+r.w-.006&&s.rect.x+s.rect.w>r.x+.006&&s.rect.y>r.y)
  .map(s=>s.rect.y-.02))
 if(proposed<=r.h||proposed-r.h>.12||r.y+proposed>limit)return null
 const newSpec={...spec,layout:{...spec.layout,slots:slots.map(s=>s===slot?{...s,rect:{...r,h:proposed}}:s)}}
 return pages.map(p=>p===page?{...page,nativeLayout:newSpec}:p)
}
