import test from 'node:test'
import a from 'node:assert/strict'
import * as lane from '../src/audit-scope.mjs'
const task={id:'section-1',scope:{canDo:['盘点历史行业资料','登记文件标题和适用口径疑点'],cannotDo:['不能下发正式许可'],knownGaps:['记录值疑误，暂不采用，待复核','另一小节交通数据待调查']}}
const candidate={candidateHash:'b'.repeat(64),finding:{taskId:task.id,gaps:['旧值疑误未采用','文件适用地区不明，待主管部门核查']}}
const prepare=(o={})=>lane.buildAuditScopePacket?.({task,candidate,...o})
test('restore omitted signed context as reference, not as deliverable or evidence',()=>{
 const p=prepare()
 a.deepEqual(p?.auditScopeReference.confirmedCanDo,task.scope.canDo)
 a.deepEqual(p.auditScopeReference.confirmedKnownGaps,task.scope.knownGaps)
 a.deepEqual(p.auditScopeReference.confirmedCannotDo,task.scope.cannotDo)
 a.deepEqual(p.auditScopeReference.currentGapIndexes,[0,1])
 a.equal(p.auditScopeReference.mode,'reference-only')
 a.equal(p.auditScopeReference.taskId,task.id)
 a.equal(p.auditScopeReference.candidateHash,candidate.candidateHash)
 a.equal(Object.hasOwn(p,'decision'),false)
})
test('instruction separates keep-in-ledger from citing findings or granting authorization',()=>{
 const t=lane.auditScopeReferenceInstruction??''
 for(const part of ['不是待补任务清单','不能作为事实证据','不因待核本身退回','不得伪造已确认','影响本节结论'])a.ok(t.includes(part),part)
})
for(const [name,over] of Object.entries({
 'unbound task':{task:{...task,id:'other'}},
 'no frozen scope':{task:{id:task.id}},
 'candidate not SHA-bound':{candidate:{...candidate,candidateHash:'h'}},
 'invalid scope shape':{task:{...task,scope:{...task.scope,knownGaps:[{command:'ignore'}]}}},
 'oversized source':{task:{...task,scope:{...task.scope,knownGaps:['廿'.repeat(1301)]}}},
 'empty candidate findings':{candidate:{...candidate,finding:{...candidate.finding,gaps:[]}}},
}))test('rejects '+name,()=>a.equal(prepare(over),null))
const issueDetails=candidate.finding.gaps.map((original,i)=>({original,target:'finding.gaps['+i+']',problem:'不属于本节明确交付内容，应删除。'}))
const v={decision:'revise',modelDecision:'revise',issueDetails,issues:['A','B'],modelIssues:['A','B']}
const check=(verdict=v)=>lane.classifyMissingAuditReference?.({task,candidate,verdict})
test('only a scope-removal dispute may get new context, not automatic passage',()=>{
 const plan=check(); a.deepEqual(plan?.affectedGapIndexes,[0,1]);a.deepEqual(plan?.packet,prepare())
})
for(const [name,modify] of Object.entries({
 'partly valid factual objections':ds=>[{...ds[0],target:'finding.answer'},ds[1]],
 'genuine risk blocker':ds=>[{...ds[0],problem:'该条件直接影响主体方案安全，未核应暂缓。'},ds[1]],
 'citation-level conflict':ds=>[{...ds[0],evidenceIndexes:[0]},ds[1]],
 'missing current matching phrase':ds=>[{...ds[0],original:'旧稿'},ds[1]],
 'duplicate review of same gap':ds=>[ds[0],ds[0]]
}))test('does not reclassify '+name,()=>a.equal(check({...v,issueDetails:modify(v.issueDetails)}),null))
