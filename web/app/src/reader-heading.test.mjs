import test from 'node:test'
import assert from 'node:assert/strict'
import {publicCopyIssue} from './workflow-public-copy.mjs'
const heading=value=>publicCopyIssue(value,{heading:true})
test('page headings expose neither a drafting agenda nor a test brief',()=>{
 for (const value of ['本次策划要回答的三个问题','本轮设计需解决的三项问题','本阶段汇报要回答的主要问题','合成测试委托的由来与业主要求','模拟测试任务背景及编制要求'])
  assert.equal(heading(value)?.category,'汇报说明',value)
})
test('keep real design risks, legitimate test results and transparent concept qualifiers',()=>{
 for (const value of ['山谷利用的三项关键条件','规划要解决的路网与承载问题','场地声学测试结果与设计要求','防洪演练：三个需要解决的现场问题','概念演示，非实测或规划意见','两种候选方向：成立条件与退出条件'])
  assert.equal(heading(value),null,value)
})
test('do not broaden body/archive patterns or disable a real transition question',()=>{
 assert.equal(publicCopyIssue('本次策划要回答的三个问题'),null)
 assert.equal(publicCopyIssue('合成测试委托的由来与业主要求'),null)
 assert.equal(publicCopyIssue('低扰动利用如何兼顾到达与承载？',{transition:true,heading:true}),null)
 assert.equal(heading('这段用了原件')?.category,'汇报用语')
})
