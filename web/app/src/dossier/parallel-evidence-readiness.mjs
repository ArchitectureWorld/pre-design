import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

// Versioned, source-only inventory policy. Registry IDs identify methods, not a
// project, a chapter's user-selected ordinal or the wording of a single case.
export const parallelEvidenceVersion='source-inventory-v1'
const locatableInventory=new Set([
 'S02.01','S02.03','S02.04','S02.05','S02.06',
 'S04.01','S04.05',
 'S06.02','S06.04','S06.05','S06.06',
])
const boundBases=new Set(['exact_title','section_id'])
const sameKind='01'

export function splitEvidencePrerequisites(task,upstream,{enabled=false,planningDepth,externalDependencies=[],methodResultIds=[]}={}){
 const hard=new Set(methodResultIds),context=[]
 // In a confirmed outline, an edited task that once matched a registered review
 // section can have changed its intent. Keep its chapter prerequisites intact.
 const binding=task.sectionBinding
 const direct=enabled&&planningDepth==='inventory'&&externalDependencies.length===0&&
   boundBases.has(binding?.basis)&&locatableInventory.has(binding.sectionId)&&binding.roles?.owner?.length===1
 for(const prior of upstream){
  if(direct&&prior.chapterId===sameKind&&!hard.has(prior.id))context.push(prior.id)
  else hard.add(prior.id)
 }
 return {hard:[...hard],context:[...new Set(context)]}
}
export const directInventoryFieldLimits='按本节标题只盘点本轮实际读到的原始资料。未审核的前序章节不是事实。不得由现场形态推断法律边界、土地权属、目标客群、实际通行、容量结论或批复。将真正影响本节的缺口说明成待核，不扩张为全项目阻塞。若有具体的必需专业成果，仍须绑定本轮已审核卡片。'

export const parallelEvidencePolicyHash=createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')
export const sealedParallelEvidence={version:parallelEvidenceVersion,digest:parallelEvidencePolicyHash}
export function validParallelEvidence(value){
 return !!value&&Object.keys(value).length===2&&value.version===parallelEvidenceVersion&&value.digest===parallelEvidencePolicyHash
}
// Strip new guarded logic from the digest used by archived legacy runs.
// The opt-in plan instead includes this module's independent policy digest.
export function legacySectionContractText(source){
 const lines=source.split('\n')
 let inside=false
 return lines.filter(line=>{
  if(line.trim()==='// BEGIN parallel-inventory-pilot'){if(inside)throw Error('nested inventory contract block');inside=true;return false}
  if(line.trim()==='// END parallel-inventory-pilot'){if(!inside)throw Error('missing inventory contract start');inside=false;return false}
  return !inside
 }).join('\n')
}
export function applyParallelEvidenceReadiness(tasks,plan){
 const optIn=plan?.parallelEvidence
 if(optIn===undefined)return tasks
 if(!validParallelEvidence(optIn))throw Object.assign(new Error('原独立盘点规则版本不同，请重新确认。'),{code:'SECTION_PLAN_INVALID',statusCode:409})
 const byId=new Map(tasks.map(t=>[t.id,t]))
 return tasks.map(task=>{
  const deep=[...new Set([...(task.requiredResults??[]).flatMap(result=>result.taskIds??[]),...(task.referenceTaskIds??[])])]
  const {hard,context}=splitEvidencePrerequisites(task,task.dependsOn.map(id=>byId.get(id)??{id,chapterId:null}),{
   enabled:true,planningDepth:task.depth,externalDependencies:task.externalDependencies,methodResultIds:deep,
  })
  if(!context.length)return task
  return {...task,dependsOn:task.dependsOn.filter(id=>hard.includes(id)),contextualTaskIds:context,
   parallelEvidenceVersion,independentSourceRule:directInventoryFieldLimits}
 })
}
