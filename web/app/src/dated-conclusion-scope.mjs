import {bindArchivedReviewIssues} from './archived-revise-positions.mjs'
const years=s=>[...new Set((s??'').match(/(?<!\d)(?:19|20)\d{2}(?!\d)/gu)??[])]
export function bindDatedConclusion(candidate,review){
 const scope=bindArchivedReviewIssues(candidate,review),issue=review?.issueDetails?.[0],q=issue?.original
 if(!scope||review.issueDetails.length!==1||scope.targets.length!==1||scope.allowAnswer||scope.gapTargets||
    candidate.finding.answer?.includes(q)||!/时点|年份|基准|时间/u.test(issue.problem)||
    !/均为|统一归为|皆为|全部/u.test(q))return null
 const old=candidate.finding.conclusions[scope.targets[0]],base=q.match(/((?:19|20)\d{2})\s*年\s*(?:度)?\s*基准/u)?.[1]
 if(!base||!['fact','inference'].includes(old?.kind)||!Array.isArray(issue.evidenceIndexes)||
    issue.evidenceIndexes.length<2||issue.evidenceIndexes.length>6||
    new Set(issue.evidenceIndexes).size!==issue.evidenceIndexes.length)return null
 const refs=issue.evidenceIndexes.map(i=>Number.isInteger(i)&&i>=0?candidate.evidence?.[i]:null)
 if(refs.some(e=>e?.kind!=='content'||typeof e.quote!=='string'||!e.materialId||e.materialId!==refs[0].materialId))return null
 const dates=refs.map(e=>years(e.quote))
 if(dates.some(list=>list.length!==1||list[0]===base)||new Set(dates.flat()).size<2)return null
 return scope
}
