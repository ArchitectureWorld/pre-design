const inlineMarker=/(?:新增)?引文[ \t]*[0-9]+(?:[ \t]*[、,，][ \t]*[0-9]+)*(?=[ \t]*[）),，；。;、:：]|$)/gu
const hashPattern=/^[0-9a-f]{64}$/u
const punctuation=/[,，]/u

// Compute a narrowly bounded editorial proposal; this never approves a finding.
// The caller must authenticate the stored reviewer, candidate, and numbered evidence.
export function prepareInlineCitationEditorial({candidate,review,reviewEvidence}){
 const answer=candidate?.finding?.answer
 if(typeof answer!=='string'||answer.length>25000||!hashPattern.test(candidate?.candidateHash??'')||
    review?.decision!=='revise'||review.modelDecision!=='revise'||review.platformGate||
    !Array.isArray(reviewEvidence)||!Array.isArray(review.issueDetails)||
    !review.issueDetails.length||review.issueDetails.length>30)return
 const spans=[]
 for(const issue of review.issueDetails){
  if(issue?.target!=='finding.answer'||typeof issue.original!=='string'||issue.original.length<4||
     typeof issue.problem!=='string'||!/索引|编号/u.test(issue.problem)||!/引文|引用/u.test(issue.problem)||
     !Array.isArray(issue.evidenceIndexes)||!issue.evidenceIndexes.length||
     issue.evidenceIndexes.length!==new Set(issue.evidenceIndexes).size||
     issue.evidenceIndexes.some(i=>!Number.isSafeInteger(i)||i<0||reviewEvidence[i]?.kind!=='content'||
       !reviewEvidence[i].materialId||!reviewEvidence[i].quote))return
  const start=answer.indexOf(issue.original)
  if(start<0||answer.indexOf(issue.original,start+1)>=0)return
  let end=start+issue.original.length
  spans.push({start,end,used:false})
 }
 spans.sort((a,b)=>a.start-b.start)
 if(spans.some((s,i)=>i>0&&s.start<spans[i-1].end))return
 const edits=[]
 for(const match of answer.matchAll(inlineMarker)){
  let start=match.index,end=start+match[0].length
  const span=spans.find(s=>s.start<=start&&s.end>=end)
  if(!span)return
  span.used=true
  const prev=answer[start-1],next=answer[end]
  const opening=prev==='（'||prev==='('
  if((prev==='（'&&next==='）')||(prev==='('&&next===')')){start--;end++}
  else if(punctuation.test(prev??''))start--
  else if(opening&&punctuation.test(next??''))end++
  if(start<span.start||end>span.end||edits.at(-1)?.end>start)return
  edits.push({start,end})
 }
 if(!edits.length||edits.length>100||spans.some(s=>!s.used))return
 let out='',cursor=0
 for(const {start,end} of edits){out+=answer.slice(cursor,start);cursor=end}
 out+=answer.slice(cursor)
 if(!out.trim()||out===answer)return
 return {candidateHash:candidate.candidateHash,answer:out,edits}
}

