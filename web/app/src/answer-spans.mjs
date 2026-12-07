// Pure scoping helper. Caller must already authenticate the stored independent
// review, frozen candidate, original evidence and project/run identity.
export function bindReviewedAnswerSpans(candidate,review){
 const answer=candidate?.finding?.answer, evidence=candidate?.evidence
 const issues=review?.issueDetails
 if(typeof answer!=='string'||!Array.isArray(evidence)||review?.decision!=='revise'||
    !Array.isArray(issues)||issues.length<1||issues.length>3)return null
 const spans=[]
 const cited=new Set()
 for(const issue of issues){
  const original=issue?.original?.trim?.(), indexes=issue?.evidenceIndexes??[]
  if(issue?.target!=='finding.answer'||typeof original!=='string'||Array.from(original).length<8||
     typeof issue.problem!=='string'||!issue.problem.trim()||!Array.isArray(indexes)||
     new Set(indexes).size!==indexes.length)return null
  const start=answer.indexOf(original)
  if(start<0||answer.indexOf(original,start+1)>=0)return null
  for(const idx of indexes){
   const ev=evidence[idx]
   if(!Number.isSafeInteger(idx)||idx<0||idx>=evidence.length||ev?.kind!=='content'||
      typeof ev.materialId!=='string'||!ev.materialId||typeof ev.quote!=='string'||!ev.quote.trim())return null
   cited.add(idx)
  }
  spans.push({start,end:start+original.length,original})
 }
 spans.sort((a,b)=>a.start-b.start)
 if(!cited.size||spans.some((s,i)=>i&&s.start<spans[i-1].end))return null
 return {spans,evidenceIndexes:[...cited].sort((a,b)=>a-b)}
}

export function applyReviewedAnswerSpans(answer,spans,edits){
 if(typeof answer!=='string'||!Array.isArray(spans)||!spans.length||!Array.isArray(edits)||edits.length!==spans.length)return null
 const byIndex=new Map()
 for(const edit of edits){
  if(!edit||Object.keys(edit).sort().join(',')!=='index,text'||!Number.isInteger(edit.index)||edit.index<0||
     edit.index>=spans.length||byIndex.has(edit.index)||typeof edit.text!=='string'||!edit.text.trim()||
     edit.text.length>1800||edit.text===spans[edit.index]?.original)return null
  byIndex.set(edit.index,edit.text)
 }
 let end=0,output=''
 for(let i=0;i<spans.length;i++){
  const span=spans[i]
  if(!span||!Number.isInteger(span.start)||!Number.isInteger(span.end)||span.start<end||span.end<=span.start||
     span.end>answer.length||typeof span.original!=='string'||answer.slice(span.start,span.end)!==span.original)return null
  output+=answer.slice(end,span.start)+byIndex.get(i)
  end=span.end
 }
 return output+answer.slice(end)
}

// Closure over a whole sentence is needed when the signed phrase occurs in a list
// of alternatives. Delimiters and unrelated sentences are not editable.
export function bindReviewedAnswerSentences(candidate,review){
 const bound=bindReviewedAnswerSpans(candidate,review)
 if(!bound)return null
 const answer=candidate.finding.answer
 const edges=[...answer.matchAll(/[。！？!?\r\n]+|[.](?=\s|$)/gu)]
 const spans=bound.spans.map(anchor=>{
  const left=edges.findLast(m=>m.index+m[0].length<=anchor.start)
  const right=edges.find(m=>m.index>=anchor.start)
  if(right&&right.index<anchor.end&&right.index+right[0].length<anchor.end)return null
  let start=left?left.index+left[0].length:0
  const end=right?.index??answer.length
  while(start<end&&/\s/u.test(answer[start]))start++
  if(end<=start||end-start>640||anchor.start<start||
     anchor.end>end+(right?.[0]?.length??0))return null
  const original=answer.slice(start,end)
  // Don't turn a sentence touching multiple boundaries into a paragraph grant.
  if(anchor.end>end&&!/[。！？!?.]$/u.test(anchor.original))return null
  return {start,end,original,anchor:anchor.original}
 })
 if(spans.some((s,i)=>!s||i>0&&s.start<spans[i-1].end))return null
 return {...bound,spans}
}

const allowedEdits=new Set(['taskId','candidateHash','edits'])
export function decodeBoundAnswerPatch(packet,taskId,candidateHash,answer,scope){
 if(!packet||Object.keys(packet).length!==allowedEdits.size||Object.keys(packet).some(k=>!allowedEdits.has(k))||
    packet.taskId!==taskId||packet.candidateHash!==candidateHash||!scope||!Array.isArray(packet.edits))return null
 // No new structure or headings in an answer slot. Each replacement is a sentence
 // body (a semicolon may join tightly related ideas).
 if(packet.edits.some(e=>typeof e?.text!=='string'||/[\r\n。！？!?]|[.](?=\s|$)/u.test(e.text)||e.text.length>640))return null
 return applyReviewedAnswerSpans(answer,scope.spans,packet.edits)
}
