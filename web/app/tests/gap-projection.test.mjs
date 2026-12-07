import test from 'node:test'
import assert from 'node:assert/strict'
import {projectReviewedGap as project} from '../src/gap-projection.mjs'
const original='服务范围适用口径不属于已经批准的运营状态，仍保留为待核问题。'
const concept='已知条件保持不变。'+original+'本节待核问题为：设施状态、班次衔接，见 gaps。'
const candidate={evidence:[{kind:'content',materialId:'original',quote:'历史记录。'}],finding:{taskId:'example',answer:concept,
  gaps:['设施状态未确认','班次衔接待核'],conclusions:[{text:'历史事实'}]}}
const issueDetails=[{original,target:'finding.answer',evidenceIndexes:[0],
  problem:'服务范围适用口径名列待核问题但与原状态不一致；请在 gaps 增列该待核项（缺少服务范围的确认依据 → 影响后续服务边界采用 → 取得正式服务范围的书面依据后可核），或删去矛盾字样。'}]
const review={decision:'revise',modelDecision:'revise',issues:['限定一致性'],modelIssues:['限定一致性'],issueDetails}
test('mirror one exact review-supported unresolved matter with no new claim or source',()=>{
 const patch=project(candidate,review)
 assert.equal(patch.subject,'服务范围适用口径')
 assert.equal(patch.finding.answer,concept.replace('班次衔接，','班次衔接、服务范围适用口径，'))
 assert.equal(patch.finding.gaps[2],'缺少服务范围的确认依据 → 影响后续服务边界采用 → 取得正式服务范围的书面依据后可核')
 assert.deepEqual(patch.finding.conclusions,candidate.finding.conclusions)
})
test('no guessed action or authority, extra issue, missing source, already-listed topic',()=>{
 for(const change of [{modelDecision:'pass'},{platformGate:{}},{issues:[]},{issueDetails:[...issueDetails,...issueDetails]},
  {issueDetails:[{...issueDetails[0],problem:'可以考虑补充。'}]},{issueDetails:[{...issueDetails[0],evidenceIndexes:[1]}]},
  {issueDetails:[{...issueDetails[0],problem:issueDetails[0].problem.repeat(2)}]}])assert.equal(project(candidate,{...review,...change}),null)
 assert.equal(project({...candidate,finding:{...candidate.finding,gaps:['服务范围适用口径待核']}},review),null)
 assert.equal(project({...candidate,finding:{...candidate.finding,answer:concept.replace('，见 gaps。','。')}},review),null)
})
