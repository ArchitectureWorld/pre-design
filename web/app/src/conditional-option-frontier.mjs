import {isDeepStrictEqual as eq} from 'node:util'

/** A verified project registry seed, not a project or outline ordinal. */
const optionRegistry=new Map([['S03.03',{owners:['C03.01'],optionalChapter:'02'}]])
const onlyTrustedBasis=new Set(['section_id','exact_title'])
const terminal=new Set(['review','retry_limit','uncertain','scope_conflict','research_failed','review_failed','dependency'])
const idList=v=>Array.isArray(v)&&v.every(x=>typeof x==='string'&&x.length>0)&&new Set(v).size===v.length
const pristine=(row,attempted)=>row?.state==='blocked'&&row.reason==='dependency'&&row.researchCount===0&&row.reviewCount===0&&
 row.revision===0&&row.candidateId===null&&row.reviewId===null&&Array.isArray(row.feedback)&&row.feedback.length===0&&
 row.hasRepairMarker===false&&!attempted.has(row.taskId)

// This computes a policy decision, not a job or approval. Inputs must come
// from the persisted confirmed outline, fresh dossier, and same lineage.
export function planConditionalOriginalOptions({rows,taskId,priorAttemptTaskIds,sourceOnly,verifiedCurrentOutline}){
 if(sourceOnly!==true||verifiedCurrentOutline!==true||!Array.isArray(rows)||rows.length>140||
   !idList(rows.map(r=>r?.taskId))||!idList(priorAttemptTaskIds))return null
 const index=new Map(rows.map(r=>[r.taskId,r])),row=index.get(taskId),t=row?.spec,bind=t?.sectionBinding
 const policy=optionRegistry.get(bind?.sectionId)
 if(!policy||!onlyTrustedBasis.has(bind.basis)||t.id!==taskId||t.depth!=='conditional'||
   !eq(bind.roles?.owner,policy.owners)||t.externalDependencies?.length||
   !Array.isArray(t.materialIds)||t.materialIds.length===0||!idList(row?.dependencies)||!eq(t.dependsOn,row.dependencies)||
   !pristine(row,new Set(priorAttemptTaskIds)))return null
 if(!Array.isArray(t.requiredResults)||t.requiredResults.some(r=>!idList(r?.taskIds)))return null
 const mandatory=new Set([...t.requiredResults.flatMap(r=>r.taskIds),...(t.referenceTaskIds??[])])
 if([...mandatory].some(id=>!row.dependencies.includes(id)))return null
 const hard=[],contextOnly=[],usable=[],unresolved=[]
 for(const id of row.dependencies){
  const d=index.get(id)
  if(!d?.spec||d.spec.id!==id||d.taskId===taskId)return null
  const signed=d.state==='approved'&&d.signedApproval===true&&/^[a-f0-9]{64}$/u.test(d.candidateHash??'')
  if(mandatory.has(id)||d.spec.chapterId!==policy.optionalChapter){
   if(!signed)return null
   hard.push(id)
  }else{
   contextOnly.push(id)
   if(signed)usable.push(id)
   else{
    if(d.state!=='blocked'||!terminal.has(d.reason))return null
    unresolved.push(id)
   }
  }
 }
 if(!hard.length||!usable.length||!unresolved.length)return null
 return {kind:'source-only-conditional-options-v1',taskId,hard,contextOnly,usable,unresolved,
    output:'conditional_options_without_selection',materialIds:[...t.materialIds]}
}

export const conditionalOptionsInstruction='只提出备选方向，不选定方案、不证明实施可行。未通过的背景章节只记为资料缺口，其卡片及措辞不用于推理。各备选至少说明适用人群、活动和空间、运作方式，以及成立前提、触发核验和不成立时的替代。区分原件记载与拟议判断；不得宣称客流、规模、投资、可达时长、法定边界、许可或实际建设条件已确认。未经清晰核证的行动只写为想法或待核，不使用精确量值。保持独立专业审核。'
// Keep the existing evidence table and its indexes immutable. The list only
// identifies admissible existing references for this specific contract.
export function conditionalOptionsResearchPrompt(prompt,baseEvidence,materialIds){
 const marker='\n任务数据：',at=typeof prompt==='string'?prompt.lastIndexOf(marker):-1
 if(at<0||!Array.isArray(baseEvidence)||!idList(materialIds)||!materialIds.length)
  throw new TypeError('Invalid conditional research prompt context')
 const selected=new Set(materialIds)
 const indexes=baseEvidence.flatMap((entry,index)=>entry?.kind==='content'&&selected.has(entry.materialId)?[index]:[])
 const rules=[
  conditionalOptionsInstruction,
  '以下为本节最终输出约束，覆盖前文对一般章节的事实、推断或统计条目的输出示例。',
  'finding.status 必须是 conditional；提交 2–12 个相互不同的备选，每条 conclusions[].kind 只用 proposal，assumptions 每条必须有具体前提。原件事实和推断只做推理输入，不作为单独结论。answer 汇总备选和差别，不另写未附依据的现状事实；待核事项写 gaps。',
  '已存在的证据表只可引用这些内容编号：'+(indexes.join('、')||'无')+'。其它编号即使显示在表中也不能引用，不能更改或重排编号。',
  '确需补读时，仅用本节受限工具读取获准材料；按原协议提交 materials 中经核对的新引文，并沿用表尾原编号规则。不要填公开网页、其它材料、元数据或计算；至少一个建议必须绑定获准原文。不能把假设当作结论。',
  '发送前自检每条都是 proposal、前提不为空、引用均在本节允许范围，且没有把任何备选写成定案。'
 ].join('\n')
 return prompt.slice(0,at)+'\n'+rules+prompt.slice(at)
}

export function conditionalOptionsCardIsScoped(candidate,taskId,originalMaterialIds){
 const {finding,evidence,calculations}=candidate??{}
 const selected=new Set(originalMaterialIds??[])
 if(finding?.taskId!==taskId||finding.status!=='conditional'||typeof finding.answer!=='string'||!finding.answer.trim()||
   !Array.isArray(finding.gaps)||!finding.gaps.some(g=>typeof g==='string'&&g.trim())||
   !Array.isArray(finding.conclusions)||finding.conclusions.length<2||finding.conclusions.length>12||
   !Array.isArray(evidence)||calculations?.length)return false
 const texts=finding.conclusions.map(c=>c?.text?.trim())
 if(!idList(texts)||!finding.conclusions.some(c=>c.evidenceIndexes?.length))return false
 return finding.conclusions.every(c=>c.kind==='proposal'&&Array.isArray(c.assumptions)&&c.assumptions.some(x=>typeof x==='string'&&x.trim())&&
  Array.isArray(c.evidenceIndexes)&&c.evidenceIndexes.every(x=>Number.isSafeInteger(x)&&x>=0&&evidence[x]?.kind==='content'&&selected.has(evidence[x].materialId)))
}
