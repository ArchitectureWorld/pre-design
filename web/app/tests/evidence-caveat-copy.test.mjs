import assert from 'node:assert/strict'
import test from 'node:test'
import {publicCopyIssue} from '../src/workflow-public-copy.mjs'

const caveats=[
 '现场条件未确认，也不能据此反推现场不存在任何地物或条件。',
 '不能据此确定现场不存在任何地物。',
 '不能由示意图推断地块面积。',
 '历史记录只覆盖上游，不可据此认定当前下游水质达标。',
 '不能从照片推定建筑已通过验收。',
]
for(const copy of caveats)test('permits a report to state a limit: '+copy,()=>assert.equal(publicCopyIssue(copy),null))

const process=[
 '下一步应收集权属资料并形成调研安排表。',
 '不能据此确定现场不存在任何地物，建议先核实现场范围。',
 '不能由示意图推断地块面积；下一步开展现场取证。',
 '下一步安排现场取证，不可据此认定已通过验收。',
 '需要在本页添加配图。',
]
for(const copy of process)test('still rejects actual production process: '+copy,()=>assert.ok(publicCopyIssue(copy)))
