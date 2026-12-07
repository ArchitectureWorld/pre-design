import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {z} from 'zod'
import {professionalMethodsVersion,professionalMethodsHash,professionalMethodCatalog,professionalResultRequirements,requiredResultAvailability,professionalMethodInstruction} from './dossier/professional-methods.mjs'
const registrySource=readFileSync(new URL('./dossier/capability-registry.json',import.meta.url))
const registry=JSON.parse(registrySource)
const skill=readFileSync(new URL('./skills/professional-research/SKILL.md',import.meta.url),'utf8')
const registryHash=createHash('sha256').update(registrySource).digest('hex')
export const researchSkillHash=createHash('sha256').update(skill).update(registrySource).update(professionalMethodsHash).digest('hex')
export const researchSectionTemplates=Object.freeze(registry.sections.map(section=>Object.freeze(section)))
const roleNames=Object.keys(registry.roles)
const professionalIds=new Set(registry.skills.filter(s=>s.family==='C').map(s=>s.id))
const sectionsById=new Map(researchSectionTemplates.map(section=>[section.id,section]))
const rolesBySection=new Map(researchSectionTemplates.map(s=>[s.id,Object.fromEntries(roleNames.map(role=>[role,[]]))]))
for(const {sectionId,skillId,role} of registry.relations)rolesBySection.get(sectionId)[role].push(skillId)
const fail=message=>{throw Object.assign(new Error(message),{code:'WORKFLOW_RESEARCH_INVALID',statusCode:409})}
const narrative=z.string().trim().min(1)
const text=narrative.max(1600)
const upstreamRef=z.object({taskId:z.string().regex(/^outline-(0[1-9]|1[01])-([1-9]|1[0-2])$/),
 conclusionIndex:z.number().int().nonnegative(),candidateHash:z.string().regex(/^[a-f0-9]{64}$/u)}).strict()
const conclusion=z.object({kind:z.enum(['fact','inference','proposal','internal_note']),text:narrative,evidenceIndexes:z.array(z.number().int().nonnegative()),assumptions:z.array(text),upstreamRef:upstreamRef.optional()}).strict()
export const researchFindingsSchema=z.array(z.object({taskId:z.string().regex(/^outline-(0[1-9]|1[01])-([1-9]|1[0-2])$/),skillIds:z.array(z.string()).max(5),status:z.enum(['supported','conditional','insufficient']),answer:narrative,conclusions:z.array(conclusion),gaps:z.array(text)}).strict()).max(132)

function professionalMethods(roles){
 return [...new Set([...roles.owner,...roles.support].filter(id=>professionalIds.has(id)))]
}

function bindSection(chapter,title,entries){
 const byTitle=name=>researchSectionTemplates.find(s=>s.chapterId===chapter.id&&s.title===name)
 const fallback=reason=>({basis:'chapter_default',reason})
 const matching=(entries??[]).filter(row=>row.state!=='deferred'&&row.text===title)
 if(matching.length>1||chapter.tasks.filter(t=>t===title).length>1)return fallback('同名任务对应多条记录，沿用本章可选方法。')
 let template=byTitle(title),basis='exact_title'
 const row=matching[0]
 if(row&&row.original!==title){
  // The editor retains the original of an adopted row even after reordering or deferring its neighbours.
  const original=byTitle(row.original)
  if(row.state!=='adopted'||!original||researchSectionTemplates.some(s=>s.title===title&&s.id!==original.id)){
   return fallback('编辑前后的任务没有唯一对应的同章模板，沿用本章可选方法。')
  }
  template=original
  basis='adopted_template'
 }
 if(!template)return fallback('任务标题和已采纳的原建议均未对应本章登记模板，沿用本章可选方法。')
 const recorded=chapter.taskTemplates?.find(ref=>ref.title===template.title)
 if(recorded){
  if(recorded.sectionId!==template.id)return fallback('已存的节编号与当前登记标题不符，沿用本章可选方法。')
  if(basis==='exact_title')basis='section_id'
 }
 return {basis,sectionId:template.id,title:template.title,roles:structuredClone(rolesBySection.get(template.id)),
  ...(basis==='adopted_template'?{adoptedRow:{original:row.original,text:row.text,state:row.state}}:{})}
}

// The task store and the card validator both use this exception. A blank list in a legacy or custom task is still invalid.
export function sectionWithoutProfessionalMethod(task){
 const binding=task.sectionBinding,template=sectionsById.get(binding?.sectionId)
 if(!template||task.chapterId!==template.chapterId||binding.title!==template.title)return false
 if(binding.basis==='adopted_template'){
  const row=binding.adoptedRow
  if(row?.state!=='adopted'||row.original!==template.title||row.text!==task.title)return false
 }else if(task.title!==template.title||!['section_id','exact_title'].includes(binding.basis))return false
 const roles=rolesBySection.get(template.id)
 return professionalMethods(roles).length===0&&roleNames.every(role=>JSON.stringify(binding.roles?.[role])===JSON.stringify(roles[role]))
}

export function compileResearchPlan(outline){
 const flow=outline?.flow
 if(!Array.isArray(flow)||!flow.length||new Set(flow).size!==flow.length)fail('研究编排章节缺失或重复')
 const chapters=new Map((outline.draft?.chapters??[]).map(c=>[c.id,c]))
 const tasks=flow.flatMap(id=>{
  const chapter=chapters.get(id),skillIds=registry.skills.filter(s=>s.family==='C'&&s.id.startsWith('C'+id+'.')).map(s=>s.id)
  if(!skillIds.length||!chapter?.tasks?.length||chapter.tasks.length>12)fail('研究章节或任务不合法')
  const depth=chapter.assessment?.level??'inventory'
  if(!['inventory','conditional','quantitative','implementation','blocked'].includes(depth))fail('研究深度不合法')
  return chapter.tasks.map((title,i)=>{
   if(typeof title!=='string'||!title.trim())fail('研究任务缺少确认标题')
   const sectionBinding=bindSection(chapter,title,outline.planning?.entries?.[id])
   return {id:`outline-${id}-${i+1}`,chapterId:id,title,skillIds:sectionBinding.roles?professionalMethods(sectionBinding.roles):[...skillIds],
    sectionBinding,depth,limitations:[...new Set([...(chapter.gaps??[]),...(chapter.cannotDo??[])])]}
  })
 })
 for(const task of tasks){
  const methodRefs=professionalMethodCatalog(task.skillIds).map(({skillId,version})=>({skillId,version}))
  if(methodRefs.length)task.methodRefs=methodRefs
  const requirements=professionalResultRequirements(task,tasks)
  if(requirements.length)task.requiredResults=requirements
  if(task.sectionBinding.roles){
   const requiredSkills=new Set(requirements.map(r=>r.skillId))
   task.optionalReferenceSkillIds=task.sectionBinding.roles.reference.filter(id=>professionalIds.has(id)&&!requiredSkills.has(id))
  }
 }
 const executionOrder=[],visiting=new Set(),visited=new Set(),selected=new Set(flow),externalDependencies=[]
 function visit(id){
  if(visiting.has(id))fail('研究章节依赖存在循环')
  if(visited.has(id))return
  visiting.add(id)
  const dependencies=chapters.get(id).dependsOn??[]
  if(dependencies.some(next=>!registry.chapters.some(c=>c.id===next)))fail('研究依赖章节不合法')
  const external=[...new Set(dependencies.filter(next=>!selected.has(next)))]
  if(external.length)externalDependencies.push({chapterId:id,dependsOn:external,state:'not_selected_requires_existing_evidence'})
  for(const next of dependencies.filter(next=>selected.has(next)))visit(next)
  visiting.delete(id);visited.add(id);executionOrder.push(id)
 }
 for(const id of ['01','02','06','03','04','05','07','08','09','10','11'].filter(id=>selected.has(id)))visit(id)
 const selectedSkills=new Set(tasks.flatMap(t=>[...t.skillIds,...Object.values(t.sectionBinding.roles??{}).flat()]))
 return {schemaVersion:'pre-design.research-plan.v1',skillHash:researchSkillHash,registryHash,registryVersion:registry.schemaVersion,
  professionalMethodsVersion,methodCatalogHash:professionalMethodsHash,methodCatalog:professionalMethodCatalog([...selectedSkills]),
  outlineVersion:outline.version,reportOrder:[...flow],executionOrder,externalDependencies,tasks,
  skillCatalog:registry.skills.filter(s=>selectedSkills.has(s.id)).map(({id,name})=>({id,name})),
  feedback:flow.includes('03')&&flow.some(id=>['04','05'].includes(id))?[{from:['04','05'].filter(id=>flow.includes(id)),to:'03',action:'review_direction',requiresNewVersion:true}]:[],
  acceptance:'unreviewed',mode:'combined-research-and-writing'}
}
function validateRequiredResults(task,finding,available){
 const missing=requiredResultAvailability(task,available).filter(result=>!result.available)
 if(!missing.length||finding.status==='insufficient')return
 if(finding.status==='supported'||!finding.gaps.length||!finding.conclusions.some(c=>['inference','proposal'].includes(c.kind)&&c.assumptions.length)){
  fail('缺少本节必需的已审成果：'+missing.map(r=>r.title).join('、')+'。不得声明已完成有据比较或推荐；保留有据部分，定性设想须写明前提和缺口，不能回答时标记资料不足')
 }
}
function referenceOnlyRoles(task){
 const roles=task.sectionBinding?.roles
 if(!roles)return
 const dossierOnly=roles.owner.includes('D09')&&!task.skillIds.length
 if(roles.owner.length&&!dossierOnly)return
 return roles
}
function referencedFindings(task,available){
 const roles=referenceOnlyRoles(task)
 if(!roles)return []
 return available.filter(source=>source.taskId!==task.id&&source.status!=='insufficient'
  &&source.skillIds.some(id=>roles.reference.includes(id)))
}

// Only server-supplied, approved candidate versions can open this exception.
// conclusionIndex belongs to the current adopted candidate, before any later filtering.
export function referencedProposalCatalog(task,upstreamFindings=[]){
 if(!sectionWithoutProfessionalMethod(task)||!referenceOnlyRoles(task))return []
 const counts=new Map()
 for(const source of upstreamFindings)counts.set(source.taskId,(counts.get(source.taskId)??0)+1)
 return referencedFindings(task,upstreamFindings).flatMap(source=>{
  if(counts.get(source.taskId)!==1||source.status!=='conditional'||!/^[a-f0-9]{64}$/u.test(source.candidateHash??''))return []
  const scopeConditions=source.scopeReview?.conditions??[]
  if(!Array.isArray(scopeConditions)||scopeConditions.some(value=>typeof value!=='string'||!value.trim()))return []
  return source.conclusions.flatMap((c,conclusionIndex)=>{
   if(c.kind!=='proposal'||c.evidenceIndexes.length||!c.assumptions.length)return []
   return [{taskId:source.taskId,conclusionIndex,candidateHash:source.candidateHash,
    kind:'proposal',text:c.text,assumptions:[...new Set([...c.assumptions,...scopeConditions])]}]
  })
 })
}

function validateReferencedConclusions(task,finding,available){
 const inherited=finding.conclusions.filter(c=>c.upstreamRef!==undefined),roles=referenceOnlyRoles(task)
 if(inherited.some(c=>c.kind!=='proposal')||inherited.length&&(!roles||!sectionWithoutProfessionalMethod(task))){
  fail('上游结论身份只用于引用型综述精确继承已审定性方案，不能给事实、推断或内部备注变更性质')
 }
 if(!roles)return
 const dossierOnly=roles.owner.includes('D09')&&!task.skillIds.length
 const assertions=finding.conclusions.filter(c=>c.kind!=='internal_note'&&(!dossierOnly||c.kind!=='fact'))
 if(!assertions.length)return
 const conclusions=referencedFindings(task,available)
  .flatMap(source=>source.conclusions.map(c=>({...c,conditional:source.status==='conditional'||c.assumptions.length>0})))
 const proposals=inherited.length?referencedProposalCatalog(task,available):[]
 for(const c of assertions){
  if(c.upstreamRef){
   const ref=c.upstreamRef,source=proposals.find(entry=>entry.taskId===ref.taskId&&entry.conclusionIndex===ref.conclusionIndex&&entry.candidateHash===ref.candidateHash)
   if(!source||c.evidenceIndexes.length||finding.status==='insufficient'){
    fail('定性方案须引用本轮获准上游的当前已审候选版本及原结论序号；无引文例外不能由缺失、资料不足或伪造版本开启')
   }
   if(c.text!==source.text||new Set(c.assumptions).size!==c.assumptions.length||c.assumptions.length!==source.assumptions.length||
      source.assumptions.some(value=>!c.assumptions.includes(value))){
    fail('继承已审定性方案须保留原结论文本和全部适用前提，不能新增主张、替换假设或消除受限审核条件')
   }
   finding.status='conditional'
   continue
  }
  const matching=conclusions.filter(upstream=>upstream.kind===c.kind)
  if(!c.evidenceIndexes.length||c.evidenceIndexes.some(i=>!matching.some(upstream=>upstream.evidenceIndexes.includes(i)))){
   fail('本节须引用对应已有研究结论的原文依据，并保留原有事实、推断或建议的性质。资料不足时应列出缺口')
  }
  if(c.kind!=='fact'&&finding.status==='supported'&&c.evidenceIndexes.some(i=>!matching.some(upstream=>!upstream.conditional&&upstream.evidenceIndexes.includes(i)))){
   finding.status='conditional'
  }
 }
}

export function validateResearchFindings(input,plan,evidence,{upstreamFindings}={}){
 let findings
 try{findings=researchFindingsSchema.parse(input)}catch{fail('研究卡结构不完整；原稿保留')}
 const byId=new Map(findings.map(f=>[f.taskId,f]))
 if(findings.length!==plan.tasks.length||byId.size!==findings.length||plan.tasks.some(t=>!byId.has(t.id)))fail('研究卡须逐项覆盖本轮确认任务，不能遗漏或添加任务')
 for(const task of plan.tasks){
  const finding=byId.get(task.id)
  if((!finding.skillIds.length&&!sectionWithoutProfessionalMethod(task))||new Set(finding.skillIds).size!==finding.skillIds.length||finding.skillIds.some(id=>!task.skillIds.includes(id)))fail('研究卡须列出本节实际使用的专业方法，且应在冻结的允许范围内')
  if(finding.status==='insufficient'&&!finding.gaps.length)fail('资料不足必须说明具体研究缺口')
  if(finding.status!=='insufficient'&&!finding.conclusions.some(c=>c.kind!=='internal_note'))fail('研究判断必须保留结论')
  if(task.depth==='blocked'&&finding.status!=='insufficient')fail('暂缓研究任务不得返回已支持结论')
  validateRequiredResults(task,finding,upstreamFindings??findings)
  validateReferencedConclusions(task,finding,upstreamFindings??findings)
  for(const c of finding.conclusions){
   if(c.kind==='internal_note'){
    if(c.evidenceIndexes.length||c.assumptions.length||!finding.gaps.includes(c.text))fail('内部核查项须绑定原备注，不得充作有据结论')
    continue
   }
   if(new Set(c.evidenceIndexes).size!==c.evidenceIndexes.length||c.evidenceIndexes.some(i=>!verifiedResearchSource(evidence[i])))fail('研究结论只能引用已读取的内容或已核对的项目登记原话')
   if(c.kind==='fact'&&!c.evidenceIndexes.length)fail('事实结论缺少内容依据')
   if(c.kind==='fact'&&c.assumptions.length)fail('带假设的结论不能标为事实')
   if(!c.evidenceIndexes.length&&!c.assumptions.length)fail('研究推断或建议缺少依据及明确假设')
  }
  // Assumptions in non-factual conclusions determine the reliable status.
  if(finding.status==='supported'&&finding.conclusions.some(c=>c.assumptions.length))finding.status='conditional'
 }
 return plan.tasks.map(t=>byId.get(t.id))
}
export function verifiedResearchSource(source){
 if(['content','official_policy','official_public'].includes(source?.kind))return true
 return source?.kind==='project_record'&&source.sourceKind==='metadata'&&/^metadata:[\da-f-]{36}$/iu.test(source.sourceId??'')&&
  !!source.recordId&&!!source.quote&&/^[a-f0-9]{64}$/u.test(source.contentHash??'')&&/^[a-f0-9]{64}$/u.test(source.dossierHash??'')&&
  Number.isSafeInteger(source.startLine)&&source.startLine>0&&Number.isSafeInteger(source.endLine)&&source.endLine>=source.startLine&&
  ['user_statement','user_requirement','user_preference','user_decision'].includes(source.informationClass)
}
export function researchPrompt(plan){return `${skill}\n按每个确认任务的 skillIds 选择本节实际使用的专业方法。sectionBinding.roles 登记主责、协同、既有成果引用、审核和下游制作分工。引用仅能使用已有成果。只有无专业主责或协同的登记节允许 skillIds 为空，缺少所需成果时写清缺口。资料服务、工具和审核的执行以各自收执为准。${plan.professionalMethodsVersion===professionalMethodsVersion?'\n'+professionalMethodInstruction:''}\n本轮研究编排（程序冻结，非业务验收结果）：${JSON.stringify(plan)}\n请先形成每个任务的 researchFindings，再据此写正文；只返回一次总JSON，不另行执行提交。`}
