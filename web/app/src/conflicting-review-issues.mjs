export const CONFLICTING_ISSUES_REVIEW='conflicting-issues-v1';
/** Recognize ambiguity only. Never choose, merge, replay or interpret a duplicated set of opinions. */
export function hasConflictingReviewIssues(raw,task,candidateHash){
 if(typeof raw!=='string'||raw.length>240000||typeof task!=='string'||!task||!/^[a-f0-9]{64}$/u.test(candidateHash))return false;
 const text=raw.trim();
 let parsed;try{parsed=JSON.parse(text)}catch{return false}
 if(!parsed||parsed.taskId!==task||parsed.candidateHash!==candidateHash||!['revise','pass','blocked','limited_pass'].includes(parsed.decision)||
  Object.keys(parsed).sort().join(',')!=='candidateHash,decision,issues,taskId')return false;
 const tokens=[...text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}:[\],]/gu)];
 let depth=0;
 const seen=new Set(), lists=[];
 for(let i=0;i<tokens.length;i++){
  const token=tokens[i][0];
  if(token==='{'||token==='['){depth++;continue;}
  if(token==='}'||token===']'){depth--;continue;}
  if(depth!==1||token[0]!=='"'||tokens[i+1]?.[0]!==':')continue;
  const key=JSON.parse(token);
  if(key!=='issues'){
   if(seen.has(key))return false;
   seen.add(key);
   continue;
  }
  if(tokens[i+2]?.[0]!=='['||lists.length>=16)return false;
  let end=i+2,balance=0;
  for(;end<tokens.length;end++){
   const t=tokens[end][0];
   if(t==='['||t==='{')balance++;
   if(t===']'||t==='}')balance--;
   if(!balance)break;
  }
  if(end>=tokens.length||tokens[end][0]!==']')return false;
  let list;try{list=JSON.parse(text.slice(tokens[i+2].index,tokens[end].index+1))}catch{return false}
  if(!Array.isArray(list)||list.length>64)return false;
  lists.push(JSON.stringify(list));
 }
 return seen.size===3&&lists.length>=2&&new Set(lists).size>=2;
}
