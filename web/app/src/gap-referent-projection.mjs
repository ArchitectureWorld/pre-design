import {isDeepStrictEqual} from 'node:util'

export const GAP_REFERENT_MODE='source-only-audited-gap-referent-v1'
const referent=/^与((?:《[\p{L}]{2,35}》|[\p{L}]{2,35}))[（(]物理页\s*([1-9]\d{0,3})[）)](?:标注|所列|标示)([\p{L}]{2,22})的对应关系$/u
const safety=/法定|法条|依法|强制|红线|权属|产权|水源保护|基准年|不得|未经|不等同|不得作为|有效期|\d/u
const normalize=s=>s.normalize('NFKC').replace(/[\s《》]/gu,'')
const once=(s,q)=>s.indexOf(q)>=0&&s.indexOf(q)===s.lastIndexOf(q)

// Candidate-only. The caller must bind the candidate and review to the same
// genuine frozen native attempts, then obtain a new independent review.
// No publication, new references, or change to any factual conclusion.
export function omitUnboundGapReferent(candidate,review,suppliedEvidenceLabels){
 const f=candidate?.finding,details=review?.issueDetails
 if(!f||!Array.isArray(f.gaps)||f.gaps.some(g=>typeof g!=='string')||
    typeof f.answer!=='string'||!Array.isArray(f.conclusions)||candidate.calculations?.length||
    review?.platformGate||review?.decision!=='revise'||review.modelDecision!=='revise'||
    !Array.isArray(review.issues)||review.issues.length!==1||!isDeepStrictEqual(review.issues,review.modelIssues)||
    !Array.isArray(details)||details.length!==1||!Array.isArray(suppliedEvidenceLabels)||
    suppliedEvidenceLabels.some(l=>typeof l!=='string'))return null
 const detail=details[0],q=detail?.original,problem=detail?.problem
 const i=/^finding\.gaps\[(\d{1,2})\]$/u.exec(detail?.target??'')
 const match=typeof q==='string'&&referent.exec(q)
 if(!i||!match||typeof problem!=='string'||detail.evidenceIndexes?.length||
    !problem.includes(match[1].replace(/^[《]|[》]$/gu,''))||
    !/(?:未在本次证据中出现|缺少直接证据|未获原文支持)/u.test(problem)||
    !/(?:应删除|删除该未证|去掉未证|改为不指定具体)/u.test(problem))return null
 const index=Number(i[1]),old=f.gaps[index]
 if(typeof old!=='string'||!once(old,q)||f.gaps.filter(x=>x.includes(q)).length!==1||
    safety.test(match[1])||safety.test(match[3])||
    suppliedEvidenceLabels.some(l=>normalize(l).includes(normalize(match[1])))||
    [f.answer,...f.conclusions.map(c=>c?.text??'')].some(t=>typeof t!=='string'||normalize(t).includes(normalize(match[1]))))return null
 const at=old.indexOf(q),pre=old.slice(0,at),tail=old.slice(at+q.length)
 // Keep the unknown and its decision consequence as written. Do not use
 // this repair for facts, scope, title/headings, cross-field contradictions,
 // a sentence-level deletion, or any positive finding.
 if(!/[\p{L}]{2,20}$/u.test(pre)||!/^(?:(?:及|和|、)[^，。；]{2,35})?(?:尚未核实|未核实|尚不能确认|待核实)[，。；]/u.test(tail))return null
 const gaps=f.gaps.map((g,j)=>j===index?pre+'的实际对应关系'+tail:g)
 return {finding:{...f,gaps},receipt:{kind:GAP_REFERENT_MODE,index,original:q,originalGap:old}}
}
