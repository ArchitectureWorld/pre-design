import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
const source=readFileSync(new URL('../src/workflow-contract.mjs',import.meta.url),'utf8')
const rule=source.split('\n').find(line=>line.includes('清单承接：'))??''
test('only full approved drafts are asked to reconcile lists and their acknowledged subsets',()=>{
 assert.match(rule,/approvedConclusions&&sectionPages&&!revision&&targets\.length>1/u)
 assert.match(rule,/只在.{0,35}承诺逐项对应或完整覆盖/u)
 assert.match(rule,/保留原对象.{0,24}合并映射/u)
 assert.match(rule,/缺少对应依据.{0,30}待核/u)
 assert.match(rule,/只展示子集.{0,30}范围.{0,45}完整清单/u)
 assert.match(rule,/不新增已审结论.{0,30}不把拟议动作写成已完成/u)
 assert.doesNotMatch(rule,/S03|C06|少潭河|自然环境|五类/u)
})

test('served writer prompt reconciles the approved multi-section draft, not an unreviewed or one-section draft',async()=>{
 const {workflowPrompt}=await import('../src/workflow-contract.mjs')
 const {draft}=await import('./fixtures/outline.mjs')
 const d=draft('e8221326-e03b-4b7e-8a69-2fcd23216924')
 const state={version:6,inputHash:'hash',confirmedAt:'2026-11-04T06:00:00Z',status:'confirmed',flow:['03','01'],draft:d,waivers:[],retainedWaivers:[]}
 const p={name:'通用样本',metadata:{}}
 const inheritedResearch={reviewStatus:'approved',findings:[],reportReferenceScopes:{}}
 const get=payload=>workflowPrompt(p,state,{payload})
 assert.match(get({sectionPages:true,inheritedResearch}),/清单承接：/u)
 assert.doesNotMatch(get({sectionPages:true}),/清单承接：/u)
 assert.doesNotMatch(get({sectionPages:true,inheritedResearch,blockId:'outline-03-1'}),/清单承接：/u)
}) 
