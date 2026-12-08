import test from 'node:test'
import assert from 'node:assert/strict'
import {publishedSectionResearch} from '../src/published-section-research.mjs'
import {draft as outlineFixture} from './fixtures/outline.mjs'
import {buildSectionTasks,sectionInputHash} from '../src/section-agents.mjs'
import {activityNode} from '../src/agent-activity-ui.js'
test('已发布同章两节分别定位与重新研究，旧卡不能代替新一轮调用',()=>{
 const outline={version:2,currentInputHash:'x',inputHash:'x',draft:outlineFixture('file'),flow:['01'],confirmedAt:'2026-01-01'}
 const blocks=['outline-01-1','outline-01-2'].map((id,i)=>({id,chapterId:'01',sourceTaskId:'outline-01-1',title:'节'+i,sectionText:'已发布陈述',sectionEvidenceIndexes:[i],items:[]}))
 const draft={id:'draft',inputHash:'x',outlineVersion:2,blocks,evidence:[{quote:'甲'},{quote:'乙'}],research:{reviewStatus:'approved',findings:[{taskId:'outline-01-1'}]}}
 const pick={draftId:'draft',blockIds:blocks.map(b=>b.id)},plan=round=>publishedSectionResearch(outline,draft,pick,round)
 const a=plan('one'),b=plan('two');assert.equal(a.researchPlan.tasks.length,2);assert.deepEqual(buildSectionTasks(a.researchPlan,outline).map(t=>t.dependsOn),[[],[]])
 const hash=p=>sectionInputHash({payload:p,policy_snapshot:{revision:1}})
 assert.notEqual(hash(a),hash(b));assert.deepEqual(a.publicEvidence,draft.evidence)
 const nodes=blocks.map(b=>({dataset:{activityBlock:b.id,activitySection:b.sourceTaskId,workflowDraftId:'draft',outlineVersion:'2'}}))
 assert.equal(activityNode({kind:'section',draftId:'draft',id:blocks[1].id,version:2},nodes),nodes[1])
 assert.equal(activityNode({kind:'section',draftId:'old',id:blocks[1].id,version:2},nodes),null)
 assert.throws(()=>publishedSectionResearch(outline,draft,{...pick,blockIds:['missing']},'one'))
})

function fixture(){
 const ids=['outline-01-1','outline-01-2'],p=(id)=>({id,chapterId:'01',title:id})
 const outline={version:2,currentInputHash:'x',inputHash:'x',draft:outlineFixture('file'),flow:['01'],confirmedAt:'2026-01-01'}
 const blocks=ids.map(id=>({...p(id),sourceTaskId:ids[0],sectionText:'设计灌区范围待核。',sectionEvidenceIndexes:[0],items:[{id:id+'-item-1',title:'治理选项',paragraphs:['基准时期项目区存在散排。'],table:{columns:['时点','状态'],rows:[['目前','仍有散排']]},figures:[{caption:'拟议工作点',materialId:'private-id',description:'核查范围说明'}],illustrations:[{caption:'拟议岸线',prompt:'DO NOT INCLUDE'}],evidenceIndexes:[1],internalNotes:['DO NOT INCLUDE'],presentation:{visualAnchor:'DO NOT INCLUDE'}}]}))
 const draft={id:'draft-a',outlineVersion:2,inputHash:'x',blocks,evidence:[{quote:'节依据'},{quote:'表依据'},{quote:'同项目但无关'}],research:{reviewStatus:'approved',findings:[{taskId:ids[0]}]}}
 return {outline,draft,ids}
}
test('the actual table and evidence IDs reach the audit, not internal instructions or neighboring pages',()=>{
 const {outline,draft,ids}=fixture()
 const r=publishedSectionResearch(outline,draft,{draftId:draft.id,blockIds:[ids[0]]},'round-1')
 const s=r.researchPlan.tasks[0].publishedSection
 assert.deepEqual(s.visiblePages,[{itemId:ids[0]+'-item-1',claims:[{path:'title',text:'治理选项'},{path:'paragraphs.0',text:'基准时期项目区存在散排。'},{path:'figures.0.caption',text:'拟议工作点'},{path:'figures.0.description',text:'核查范围说明'},{path:'illustrations.0.caption',text:'拟议岸线'},{path:'table.columns.0',text:'时点'},{path:'table.columns.1',text:'状态'},{path:'table.rows.0.0',text:'目前'},{path:'table.rows.0.1',text:'仍有散排'}],evidenceIndexes:[1]}])
 assert.deepEqual(r.publicEvidence,draft.evidence.slice(0,2))
 assert.doesNotMatch(JSON.stringify(s),/DO NOT INCLUDE|private-id|outline-01-2/u)
})
test('rejects an over-budget selection rather than silently dropping text',()=>{
 const {outline,draft,ids}=fixture()
 draft.blocks[0].items[0].table.rows=[['目前','文'.repeat(24000)]]
 assert.throws(()=>publishedSectionResearch(outline,draft,{draftId:draft.id,blockIds:[ids[0]]},'round'),/拆分复核/u)
})
test('normal task construction retains reviewed page fields and the selected base revision',()=>{
 const {outline,draft,ids}=fixture()
 const r=publishedSectionResearch(outline,draft,{draftId:draft.id,blockIds:[ids[0]]},'round-1')
 const [task]=buildSectionTasks(r.researchPlan,outline)
 assert.equal(task.publishedSection.draftId,draft.id)
 assert.equal(task.publishedSection.visiblePages[0].claims.find(x=>x.path==='table.rows.0.1')?.text,'仍有散排')
})
