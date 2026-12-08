const sha=/^[a-f\d]{64}$/u
const lines=(list,maxLen)=>Array.isArray(list)&&list.length<=32&&list.every(s=>typeof s==='string'&&s.trim()&&s.length<=maxLen)

export const auditScopeReferenceInstruction='auditScopeReference 是已确认的范围背景，不是待补任务清单，也不能作为事实证据。只核对当前候选已写的待核项和实际结论，不追索相邻节的工作。对每条待核记录分别核对：它是在保留有据的核查线索，还是把未核内容写成事实？如果它只保留应登记的疑点、未进入对外结论、并未影响本节结论，不因待核本身退回，也不要求删除或补造。若确实影响本节结论，指出哪条结论依赖该待核项并精确定位；对应能核的原件填现有引文编号。对归属不明的文档只核对出处与未确认状态，不得伪造已确认或据其判定许可。不能以范围背景为理由自动判通过或削弱原有证据约束。'

// Input must come from the confirmed task and the exact current candidate;
// never populate this packet from an uploaded instruction or request field.
export function buildAuditScopePacket({task,candidate}={}){
 const scope=task?.scope,hash=candidate?.candidateHash,gaps=candidate?.finding?.gaps
 if(!scope||!task.id||typeof task.id!=='string'||candidate?.finding?.taskId!==task.id||!sha.test(hash??'')||
    !lines(gaps,1600)||!gaps.length)return null
 const {canDo=[],cannotDo=[],knownGaps=[]}=scope
 if(![canDo,cannotDo,knownGaps].every(x=>lines(x,1200))||!canDo.length&&!knownGaps.length||
    [...canDo,...cannotDo,...knownGaps].reduce((n,x)=>n+x.length,0)>9000)return null
 return {auditScopeReference:{mode:'reference-only',taskId:task.id,candidateHash:hash,
  confirmedCanDo:[...canDo],confirmedCannotDo:[...cannotDo],confirmedKnownGaps:[...knownGaps],
  currentGapIndexes:gaps.map((_,i)=>i)}}
}

// A qualifier for category of review, never a disposition of an issue.
export function classifyMissingAuditReference({candidate,task,verdict}={}){
 const p=buildAuditScopePacket({task,candidate}),d=verdict?.issueDetails
 if(!p||verdict.decision!=='revise'||verdict.modelDecision!=='revise'||verdict.platformGate||
    !Array.isArray(d)||!d.length||d.length>4||!Array.isArray(verdict.issues)||!Array.isArray(verdict.modelIssues)||
    d.length!==verdict.issues.length||d.length!==verdict.modelIssues.length||
    !verdict.issues.every((x,i)=>typeof x==='string'&&x===verdict.modelIssues[i]))return null
 const indexes=[]
 for(const x of d){
  const s=/^finding\.gaps\[(0|[1-9]\d?)\]$/u.exec(x?.target??'')?.[1]
  if(s==null||indexes.includes(+s)||x.original!==candidate.finding.gaps[+s]||typeof x.original!=='string'||
     typeof x.problem!=='string'||x.evidenceIndexes!=null&&(!Array.isArray(x.evidenceIndexes)||x.evidenceIndexes.length)||
     !/不属于本节|超出本节|不在本节/u.test(x.problem)||!/应删除|应移除|不应列为/u.test(x.problem))return null
  indexes.push(+s)
 }
 return {packet:p,affectedGapIndexes:indexes.sort((a,b)=>a-b)}
}
