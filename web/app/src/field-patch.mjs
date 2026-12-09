import {isDeepStrictEqual as same} from 'node:util'
// Fixed edit slots, no model-supplied paths. Caller retains archive identity checks
// and must pass the merged draft back through the ordinary editorial/media checks.
const fail=()=>new Error('Scoped editorial field patch rejected')
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))
export function compileFieldPatch(plan){
 const source=structuredClone(plan.source)
 if(!Array.isArray(source?.blocks)||!Array.isArray(plan.ids)||!Array.isArray(plan.issues)||
    !Array.isArray(plan.headerKeys)||plan.headerKeys.length||!plan.issues.length||plan.issues.length>16)throw fail()
 const byKey=new Map()
 for(const issue of plan.issues){
  if(issue.field==='节正文'&&issue.category==='汇报用语'&&plan.ids.includes(issue.target)){
   const i=source.blocks.findIndex(b=>b.id===issue.target)
   if(i===-1||source.blocks.filter(b=>b.id===issue.target).length!==1||
      typeof source.blocks[i].sectionText!=='string'||!source.blocks[i].sectionText.trim())throw fail()
   const path=['blocks',i,'sectionText']
   byKey.set(JSON.stringify(path),{path,previous:source.blocks[i].sectionText})
   continue
  }
  const m=/^(outline-\d{2}-\d+)-item-([1-9]\d*)$/u.exec(issue.target??'')
  const {area,row,column}=issue.tableCell??{}
  if(!m||issue.field!=='表格内容'||!['汇报用语','调研安排'].includes(issue.category)||!plan.ids.includes(m[1])||
     !Number.isSafeInteger(column)||column<1||!(area==='header'&&row===undefined||area==='body'&&Number.isSafeInteger(row)&&row>0))throw fail()
  const i=source.blocks.findIndex(b=>b.id===m[1]),off=Number(m[2])-1
  if(i===-1||source.blocks.filter(b=>b.id===m[1]).length!==1)throw fail()
  const table=source.blocks[i].items?.[off]?.table
  if(!Array.isArray(table?.columns)||!Array.isArray(table?.rows)||column>table.columns.length||
     area==='body'&&!Array.isArray(table.rows[row-1]))throw fail()
  const previous=area==='header'?table.columns[column-1]:table.rows[row-1][column-1]
  if(typeof previous!=='string'||!previous.trim()||previous.trim()!==issue.statement)throw fail()
  const path=['blocks',i,'items',off,'table',...(area==='header'?['columns']:['rows',row-1]),column-1]
  byKey.set(JSON.stringify(path),{path,previous})
 }
 const edits=[...byKey.values()].map((row,i)=>({...row,slot:'s'+(i+1)}))
 return {source,edits}
}
// Keep each number with its adjacent common unit; normalizing whitespace and
// width but not magnitude. Context, modality and citation validity still go
// through the stock whole-draft checks.
function quantities(value){
 const units=/(?:\d+(?:[.,]\d+)*)(?:\s*(?:亿元|万元|千元|万亩|公顷|平方米|立方米|[亿万千百年月日时亩元%℃]|(?:km|cm|mm|m)(?:[23](?:\/s)?|\/s)?(?![A-Za-z])|ha(?![A-Za-z])|L\/s|kg(?![A-Za-z])))/gu
 return [...value.normalize('NFKC').matchAll(units)].map(m=>m[0].replace(/\s+/gu,'')).sort()
}
export function applyFieldPatch(plan,response){
 let patch
 try { patch=JSON.parse(response) } catch{throw fail()}
 if(!exact(patch,['edits'])||!Array.isArray(patch.edits)||patch.edits.length!==plan.edits.length)throw fail()
 const bySlot=new Map()
 for(const edit of patch.edits){
  if(!exact(edit,['slot','value'])||typeof edit.slot!=='string'||bySlot.has(edit.slot)||
     typeof edit.value!=='string'||!edit.value.trim()||edit.value!==edit.value.trim()||edit.value.length>9000)throw fail()
  bySlot.set(edit.slot,edit.value)
 }
 const out=structuredClone(plan.source)
 for(const field of plan.edits){
  const value=bySlot.get(field.slot)
  if(value===undefined||value===field.previous||!same(quantities(value),quantities(field.previous)))throw fail()
  const box=field.path.slice(0,-1).reduce((object,key)=>object[key],out),key=field.path.at(-1)
  if(box[key]!==field.previous)throw fail()
  box[key]=value
 }
 return JSON.stringify(out)
}

const scope=['repairSourceDraftJobId','approvedSourceJobId','baseRevision','baseDraftId','inputFingerprint','outlineVersion','outlineInputHash']
export function authorizeFieldRetry(jobs,body,policy){
 if(jobs.length!==1)return false
 const [job]=jobs,x=job.payload
 return job.id===body.stageFieldRetryOf&&job.status==='failed'&&
  job.error==='局部汇报修订超出已退回位置，已停止且未改动原稿。'&&
  job.saved===false&&job.owner_id===body.ownerId&&!!body.ownerId&&same(job.policy_snapshot,policy)&&
  x?.allowStageDraft===true&&x.projectSourceOnly===true&&x.researchContinuationVersion===1&&
  !['stageFieldRetryOf','resumeEditorialJobId','generatePresentation','stageBatchAfterJobId','sourceTimelineArchiveHash','retainedChronologyRepairJobId','publicResearch','policyResearch'].some(k=>Boolean(x[k]))&&
  scope.every(k=>Object.hasOwn(x,k)&&Object.hasOwn(body,k)&&x[k]===body[k])
}
