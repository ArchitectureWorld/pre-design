import {createHash} from 'node:crypto'
import {z} from 'zod'

const taskId=z.string().regex(/^outline-(0[1-9]|1[01])-([1-9]|1[0-2])$/u)
const indices=z.array(z.number().int().nonnegative()).min(1).max(80)
 .refine(values=>new Set(values).size===values.length,'结论序号不能重复。')
export const reportResearchRefsSchema=z.array(z.object({
 taskId,conclusionIndexes:indices,findingHash:z.string().regex(/^[a-f0-9]{64}$/u).optional(),
}).strict()).min(1).max(24).refine(refs=>new Set(refs.map(ref=>ref.taskId)).size===refs.length,'同一研究任务的结论引用须合并。')

const fail=message=>{throw Object.assign(new Error(message),{code:'WORKFLOW_INVALID',statusCode:409})}
// JSONB may reorder object keys; a saved reference must survive a database round trip.
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
 ?Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)])):value
export const researchFindingHash=finding=>createHash('sha256').update(JSON.stringify(canonical(finding))).digest('hex')
// An explicit empty map means there were no source restrictions. Older saved
// drafts omitted this field, so absence cannot safely be interpreted as {}.
export const hasKnownReportReferenceScopes=value=>!!value&&typeof value==='object'&&!Array.isArray(value)

function publicConclusion(finding,conclusion,{scopedResearch={},evidence=[]}={}){
 if(!conclusion||conclusion.kind==='internal_note'||finding.status==='insufficient')return false
 const scope=scopedResearch[finding.taskId]
 return !scope||conclusion.evidenceIndexes.length>0&&conclusion.evidenceIndexes.every(index=>scope.groundingEvidence?!!evidence[index]:['official_public','official_policy'].includes(evidence[index]?.kind))
}

/** A model sees original conclusion indexes even when internal/scoped conclusions are omitted. */
export function approvedReportConclusionCatalog(findings,options={}){
 if(!hasKnownReportReferenceScopes(options.scopedResearch))return []
 return findings.flatMap(finding=>finding.conclusions.flatMap((conclusion,conclusionIndex)=>
  publicConclusion(finding,conclusion,options)?[{
   taskId:finding.taskId,conclusionIndex,findingHash:researchFindingHash(finding),
   status:finding.status,...conclusion,
  }]:[]))
}

export function resolveReportResearchRefs(refs,{findingsByTask,reviewed=false,scopedResearch,evidence=[]}={}){
 if(refs===undefined)return undefined
 if(!reviewed)fail('跨专业汇报引用须来自独立审核通过的研究交接。')
 if(!hasKnownReportReferenceScopes(scopedResearch))fail('旧稿未保存已审成果的来源范围，当前保留原单卡写作；确认来源范围前不能新增跨专业结论引用。')
 let parsed
 try{parsed=reportResearchRefsSchema.parse(refs)}catch{fail('汇报结论引用须列出唯一的任务与有效结论序号。')}
 return parsed.map(ref=>{
  const finding=findingsByTask.get(ref.taskId)
  if(!finding)fail('汇报引用的研究任务不在本轮已审成果中。')
  const findingHash=researchFindingHash(finding)
  if(ref.findingHash&&ref.findingHash!==findingHash)fail('汇报引用的研究版本已改变，请依据当前已审结论重新组织。')
  for(const index of ref.conclusionIndexes){
   const conclusion=finding.conclusions[index]
   if(!publicConclusion(finding,conclusion,{scopedResearch,evidence}))fail('汇报只能引用已审可公开结论，不能引用越界、内部备注、资料不足或超出确认范围的结论。')
  }
  return {...ref,findingHash}
 })
}

export function referencedEvidenceIndexes(refs,findingsByTask){
 return [...new Set((refs??[]).flatMap(ref=>ref.conclusionIndexes.flatMap(index=>findingsByTask.get(ref.taskId).conclusions[index].evidenceIndexes)))]
}
