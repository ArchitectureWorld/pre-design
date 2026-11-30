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
