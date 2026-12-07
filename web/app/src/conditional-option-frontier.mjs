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
