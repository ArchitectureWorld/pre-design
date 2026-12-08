import test from 'node:test'
import assert from 'node:assert/strict'
import * as edit from './source-only-editorial.mjs'
const issue=(target,statement='成果范围',field='表格内容')=>({target,field,statement,category:'汇报说明'})
const a='outline-01-1',b='outline-03-2'
const paper={blocks:[
 {id:a,items:[{points:['成果范围'],table:{columns:['属性','边界'],rows:[['有效范围','概念性'],['成果范围','不作测绘']]}}]},
 {id:b,items:[{table:{columns:['成果范围','限制'],rows:[['空间利用','待核']]}}]}
]}
test('逐页区分表头与行列位置，保持原审核问题和数据不变',()=>{
 const input=[issue(a+'-item-1'),issue(b+'-item-1')]
 const plan=edit.scopedEditorialPlan(JSON.stringify(paper),input)
 const annotated=edit.tableRepairIssues(plan)
 assert.deepEqual(annotated,[
  {...input[0],tableCell:{area:'body',row:2,column:1}},
  {...input[1],tableCell:{area:'header',column:1}},
 ])
 assert.deepEqual(plan.issues,input)
 assert.deepEqual(plan.source,paper)
})
test('同一页重复、找不到、越界或非表格内容均不猜位置',()=>{
 const p=structuredClone(paper);p.blocks[0].items[0].table.rows.push(['成果范围','待核'])
 const issues=[issue(a+'-item-1'),issue(b+'-item-3'),issue(b+'-item-1','未出现'),issue(b+'-item-1','成果范围','页标题')]
 assert.deepEqual(edit.tableRepairIssues(edit.scopedEditorialPlan(JSON.stringify(p),issues)),issues)
})
test('规范化反馈边缘空白，但不跨单元格拼接，也不把外层文案当目标',()=>{
 const p=structuredClone(paper);p.blocks[1].items[0].table.columns[0]='  成果范围  '
 const issues=[issue(b+'-item-1'),issue(b+'-item-1','空间利用待核')]
 const actual=edit.tableRepairIssues(edit.scopedEditorialPlan(JSON.stringify(p),issues))
 assert.deepEqual(actual.map(x=>x.tableCell),[{area:'header',column:1},undefined])
})
