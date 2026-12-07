import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {z} from 'zod'
import {nativeTableSchema,nativeDiagramSchema} from './layout-library/contract.mjs'

const taskId=z.string().regex(/^outline-(0[1-9]|1[01])-([1-9]|1[0-2])$/u)
const indices=z.array(z.number().int().nonnegative()).min(1).max(80)
 .refine(values=>new Set(values).size===values.length,'结论序号不能重复。')
export const reportResearchRefsSchema=z.array(z.object({
 taskId,conclusionIndexes:indices,findingHash:z.string().regex(/^[a-f0-9]{64}$/u).optional(),
}).strict()).min(1).max(24).refine(refs=>new Set(refs.map(ref=>ref.taskId)).size===refs.length,'同一研究任务的结论引用须合并。')

// This is a projection of reviewed conclusions, not a waiver for arbitrary
// graphics. The page selects sources; the server supplies every cell and edge.
export const qualitativeReportBasisSchema=z.object({
 version:z.literal(1),kind:z.enum(['comparison','dependencies']),
}).strict()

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
const reviewedAssumptions=(conclusion,taskId,{scopeReviews=[]}={})=>[
 ...new Set([...conclusion.assumptions,...(scopeReviews.find(scope=>scope.taskId===taskId)?.conditions??[])])
]

/** A model sees original conclusion indexes even when internal/scoped conclusions are omitted. */
export function approvedReportConclusionCatalog(findings,options={}){
 if(!hasKnownReportReferenceScopes(options.scopedResearch))return []
 return findings.flatMap(finding=>finding.conclusions.flatMap((conclusion,conclusionIndex)=>
  publicConclusion(finding,conclusion,options)?[{
   taskId:finding.taskId,conclusionIndex,findingHash:researchFindingHash(finding),
   status:finding.status,...conclusion,assumptions:reviewedAssumptions(conclusion,finding.taskId,options),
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

const quantitativeText=/\p{N}|[零〇一二两三四五六七八九十百千万亿半]+\s*(?:成|倍|%|％|‰|元|人|户|座|栋|间|个|条|项|件|批|组|种|处|位|层|米|公里|公顷|亩|平方米|吨|年|月|日|天|周|小时|分钟|秒)|百分之/u

export function resolveQualitativeReportVisual(item,context){
 if(item.presentation?.qualitativeBasis===undefined)return item
 const basis=qualitativeReportBasisSchema.safeParse(item.presentation.qualitativeBasis)
 if(!basis.success)fail('定性图件须使用受支持的已审结论投影版本。')
 if(!item.researchRefs?.length)fail('定性图件须逐项绑定本页采用的已审提案或条件判断。')
 const refs=resolveReportResearchRefs(item.researchRefs,context)
 const conclusions=refs.flatMap(ref=>ref.conclusionIndexes.map(index=>{
  const conclusion=context.findingsByTask.get(ref.taskId).conclusions[index]
  return {...conclusion,assumptions:reviewedAssumptions(conclusion,ref.taskId,context)}
 }))
 if(conclusions.some(conclusion=>!['proposal','inference'].includes(conclusion.kind)||!conclusion.assumptions.length)
  ||refs.some(ref=>context.findingsByTask.get(ref.taskId).status!=='conditional')){
  fail('定性图件仅承载已审的条件性提案或推断，全部成立前提须一并呈现。')
 }
 if(item.pageRole==='transition'||item.figure||item.figures?.length||item.chart||item.timeline){
  fail('定性图件不能免除真实图片、数据图表或时间轴的来源要求。')
 }
 if(conclusions.some(conclusion=>[conclusion.text,...conclusion.assumptions].some(text=>quantitativeText.test(text)))){
  fail('定性图件不能承载数量、比例、日期或测算值；量化内容仍须走实际依据或获准情景演算。')
 }
 let field,graphic
 if(basis.data.kind==='comparison'){
  if(item.diagram||conclusions.length<2)fail('定性对照表须比较至少两项已审方向或条件判断，不同时声明关系图。')
  field='table'
  graphic={columns:['拟议方向与条件判断','成立前提'],rows:conclusions.map(conclusion=>[conclusion.text,conclusion.assumptions.join('\n')])}
 }else{
  if(item.table)fail('定性依赖图不能同时声明独立表格。')
  field='diagram'
  const conditions=[...new Set(conclusions.flatMap(conclusion=>conclusion.assumptions))]
  graphic={title:'拟议方向与成立前提',direction:'vertical',visualApproach:'logic',purpose:'dependencies',
   nodes:[...conditions.map((label,index)=>({id:'condition'+(index+1),label})),...conclusions.map((conclusion,index)=>({id:'proposal'+(index+1),label:conclusion.text}))],
   edges:conclusions.flatMap((conclusion,index)=>conclusion.assumptions.map(condition=>({from:'condition'+(conditions.indexOf(condition)+1),to:'proposal'+(index+1),label:'成立前提'})))}
  if(graphic.nodes.length<3||graphic.edges.length<2)fail('单一前提与单一判断直接写入正文；定性关系图须有实际可比较的依赖关系。')
 }
 if(!(field==='table'?nativeTableSchema:nativeDiagramSchema).safeParse(graphic).success){
  fail('已审结论及前提超过定性图件容量，请保留为连续正文，不截断或改写已审含义。')
 }
 if(item[field]!==undefined&&!isDeepStrictEqual(item[field],graphic)){
  fail('定性图件的每个单元格、节点和连线须与所引已审结论及全部前提一致。')
 }
 return {...item,researchRefs:refs,[field]:graphic}
}
