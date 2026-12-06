export const ARCHIVED_IDENTITY_REVISION='archived-identity-revision-v1'
/** Turn unchanged signed review issues into a narrow edit scope. Existing evidence and the independent review still apply. */
export function bindArchivedReviewIssues(candidate,review){
 const finding=candidate?.finding, details=review?.issueDetails;
 if(!finding||review?.decision!=='revise'||review.modelDecision!=='revise'||review.platformGate||
    !Array.isArray(details)||details.length<1||details.length>12||review.issues?.length!==details.length||
    JSON.stringify(review.issues)!==JSON.stringify(review.modelIssues)||candidate.calculations?.length)return;
 const conclusions=new Set(),gaps=new Set(),answerLines=new Set(),placements=new Set();
 for(const item of details){
  const target=item?.target,q=typeof item?.original==='string'?item.original.trim():'';
  if(typeof target!=='string'||q.length<8||q.length>2400||typeof item.problem!=='string'||!item.problem.trim())return;
  const field=target.match(/^finding\.(conclusions|gaps)\[(0|[1-9][0-9]{0,3})\]$/u);
  let text, index;
  if(target==='finding.answer')text=finding.answer;
  else if(field){
   index=Number(field[2]);text=field[1]==='gaps'?finding.gaps?.[index]:finding.conclusions?.[index]?.text;
  }else return;
  if(typeof text!=='string')return;
  const at=text.indexOf(q);
  const key=JSON.stringify([target,at,q.length]);
  if(at<0||text.indexOf(q,at+1)>=0||placements.has(key))return;
  placements.add(key);
  if(field?.[1]==='conclusions')conclusions.add(index);
  else if(field?.[1]==='gaps'){
   if(finding.gaps.filter(g=>typeof g==='string'&&g.includes(q)).length!==1)return;
   gaps.add(index);
  }
  else {
   const first=text.slice(0,at).split('\n').length-1;
   const last=first+q.split('\n').length-1;
   if(last-first>2)return;
   for(let i=first;i<=last;i++)answerLines.add(i);
  }
 }
 const byIndex=(a,b)=>a-b, lines=[...answerLines].sort(byIndex);
 if(lines.length>4)return;
 return {targets:[...conclusions].sort(byIndex),allowAnswer:lines.length>0,
  ...(lines.length===1?{answerLine:lines[0]}:lines.length?{answerLines:lines}:{}),
  ...(gaps.size?{gapTargets:[...gaps].sort(byIndex)}:{})};
}

// Scope alone says we may edit a field; require a genuine change at each referenced position.
export function unchangedArchivedReviewPositions(prior,candidate,review){
 const scope=bindArchivedReviewIssues(prior,review),old=prior?.finding,next=candidate?.finding;
 if(!scope||!old||!next||!Array.isArray(next.conclusions)||!Array.isArray(next.gaps))return null;
 const unchanged=[], normal=s=>typeof s==='string'?s.normalize('NFC').replace(/\s+/gu,' ').trim():null;
 const test=(field,before,after)=>{
  const a=normal(before),b=normal(after);
  if(a===null||b===null)throw new Error('missing review field');
  if(a===b)unchanged.push(field);
 };
 try{
  const a=old.answer.split('\n'),b=next.answer.split('\n');
  for(const i of scope.answerLines??(scope.answerLine===undefined?[]:[scope.answerLine]))test('finding.answer:'+i,a[i],b[i]);
  for(const i of scope.targets)test('finding.conclusions['+i+']',old.conclusions[i]?.text,next.conclusions[i]?.text);
  for(const i of scope.gapTargets??[])test('finding.gaps['+i+']',old.gaps[i],next.gaps[i]);
 }catch{return null}
 return unchanged;
}

