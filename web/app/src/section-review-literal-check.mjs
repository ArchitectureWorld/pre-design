const once=(s,text)=>s.indexOf(text)>=0&&s.indexOf(text)===s.lastIndexOf(text)
const short=(text,limit=90)=>typeof text==='string'&&text.length>0&&text.length<=limit
const foldSpace=s=>s.replace(/\p{White_Space}+/gu,'')
const quoted=s=>Array.from(s.matchAll(/「([^」]{1,90})」|“([^”]{1,90})”/gu),m=>m[1]??m[2])
const negativeWithExactlyOne=(decision,indexName)=>{
 if(!decision||decision.decision!=='revise'||decision.modelDecision!=='revise'||decision.platformGate||
   decision.issues?.length!==1||decision.modelIssues?.length!==1||decision.issues[0]!==decision.modelIssues[0]||
   decision.issueDetails?.length!==1)return null
 const issue=decision.issueDetails[0],m=new RegExp('^finding\\.'+indexName+'\\[(0|[1-9][0-9]{0,2})\\]$','u').exec(issue.target??'')
 if(!m||!short(issue.original)||!short(issue.problem,800))return null
 return {issue,index:Number(m[1])}
}

// Make a false transcription allegation a technical review conflict, never a
// pass. This detector is opt-in at live save and does not change old replays.
export function literalWhitespaceReviewConflict(candidate,decision,reviewEvidence){
 const located=negativeWithExactlyOne(decision,'conclusions')
 if(!located)return null
 const {issue,index}=located,source=candidate?.finding?.conclusions?.[index],references=issue.evidenceIndexes
 if(source?.kind!=='fact'||typeof source.text!=='string'||source.text.includes(issue.original)||
    !/空格|分隔|粘连|连写|空白/u.test(issue.problem)||
    !Array.isArray(references)||references.length!==1||!Number.isSafeInteger(references[0])||references[0]<0||
    !source.evidenceIndexes?.includes(references[0]))return null
 const evidence=reviewEvidence?.[references[0]]
 if(evidence?.kind!=='content'||typeof evidence.quote!=='string')return null
 const alternatives=[...new Set(quoted(issue.problem).filter(value=>value!==issue.original&&
   foldSpace(value)===foldSpace(issue.original)&&once(source.text,value)&&evidence.quote.includes(value)))]
 if(alternatives.length!==1)return null
 return {code:'SECTION_REVIEW_LITERAL_CONFLICT',target:issue.target,evidenceIndex:references[0]}
}

// Draft a minimal wording change only when the administrative directory is
// already named and the reviewer explicitly cites the desired subject and scope.
export function clarifyDirectoryGap(candidate,decision){
 const located=negativeWithExactlyOne(decision,'gaps')
 if(!located)return null
 const {issue,index}=located,old=candidate?.finding?.gaps?.[index]
 if(typeof old!=='string'||issue.evidenceIndexes?.length||!once(old,issue.original)||
   candidate.finding.gaps.filter(gap=>typeof gap==='string'&&gap.includes(issue.original)).length!==1||
   !/不指定具体图件|去掉未证图件|删除该未证图件/u.test(issue.problem))return null
 const possible=/^实际对应关系及(行政村名录|行政区划名录)未核实$/u.exec(issue.original)
 const at=old.indexOf(issue.original),prefix=old.slice(0,at),tail=old.slice(at+issue.original.length)
 const owner=/(\d{1,3}(?:村|社区)名称)的$/u.exec(prefix)?.[1]
 if(!possible||!owner||!/^[，；。]/u.test(tail)||!quoted(issue.problem).includes(owner+'与'+possible[1]+'的对应关系未取得可核对依据'))return null
 const text=prefix.slice(0,-1)+'与'+possible[1]+'的对应关系未取得可核对依据'+tail
 return {kind:'directory-gap-wording-v1',index,before:old,after:text}
}
