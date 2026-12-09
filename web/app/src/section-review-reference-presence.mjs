const exactIndex=problem=>{
 if(typeof problem!=='string'||problem.length>1000||
  /口径|时点|主体不一致|不支持|数字不符|同时还|另外|此外|如果|假如|倘若|似乎|可能|疑似|不是/u.test(problem))return null
 const matches=[...problem.matchAll(/(?:不存在的|未提供的)(?:证据|引用)?(?:编号|索引)\s*[#「“【\[]?\s*(0|[1-9]\d{0,3})(?!\d)|(?:证据|引用)?(?:编号|索引)\s*[#「“【\[]?\s*(0|[1-9]\d{0,3})\s*[」”】\]]?\s*(?:不存在|未提供|未列出)/gu)]
 if(matches.length!==1||/^(?:\s*[、,，/或及和与]\s*\d)/u.test(problem.slice(matches[0].index+matches[0][0].length)))return null
 return Number(matches[0][1]??matches[0][2])
}
const unique=(value,part)=>typeof value==='string'&&typeof part==='string'&&part.length>0&&value.includes(part)&&value.indexOf(part)===value.lastIndexOf(part)

// Treat a contradictory absence allegation as an unusable technical review.
// This does not decide whether the existing quote supports the conclusion.
export function presentReferenceReviewConflict(candidate,verdict,reviewEvidence,sent){
 if(verdict?.decision!=='revise'||verdict.modelDecision!=='revise'||verdict.platformGate||
  !Array.isArray(verdict.issueDetails)||!verdict.issueDetails.length||
  verdict.issueDetails.length!==verdict.issues?.length||verdict.issues.length!==verdict.modelIssues?.length||
  verdict.issues.some((issue,i)=>issue!==verdict.modelIssues[i])||
  sent?.candidateHash!==candidate?.candidateHash||!/^[0-9a-f]{64}$/u.test(candidate?.candidateHash??'')||
  sent.task?.id!==candidate.finding?.taskId||!Array.isArray(sent.evidence)||!Array.isArray(reviewEvidence))return null
 const targets=[],indexes=[]
 for(const issue of verdict.issueDetails){
  const match=/^finding\.conclusions\[(0|[1-9]\d{0,2})\]$/u.exec(issue?.target??'')
  const absent=exactIndex(issue?.problem)
  if(!match||absent===null||targets.includes(issue.target))return null
  const i=Number(match[1]),actual=candidate.finding?.conclusions?.[i],visible=sent.finding?.conclusions?.[i]
  const refs=sent.evidence.filter(e=>e?.index===absent),source=reviewEvidence[absent],packet=refs[0]
  if(!unique(actual?.text,issue.original)||!unique(visible?.text,issue.original)||
   !actual.evidenceIndexes?.includes(absent)||!visible.evidenceIndexes?.includes(absent)||
   refs.length!==1||source?.kind!=='content'||packet.kind!=='content'||!source.materialId||
   source.materialId!==packet.materialId||!source.locator||source.locator!==packet.locator||
   typeof source.quote!=='string'||!source.quote.trim()||source.quote!==packet.quote||
   (source.contentHash??null)!==(packet.contentHash??null))return null
  targets.push(issue.target);indexes.push(absent)
 }
 return {code:'SECTION_REVIEW_REFERENCE_PRESENT',targets,indexes:[...new Set(indexes)]}
}
