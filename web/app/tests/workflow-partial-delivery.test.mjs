import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {workflowDeliveryResult,workflowResearchScope} from '../src/workflow-research-delivery.mjs'
import {workflowRecord,workflowPreviewMarkup,workflowStatusLabel,mountWorkflowStatus} from '../src/workflow-ui.js'
import {reportOpeningPages,renderVisualDeck} from '../src/workflow-visual-view.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {clientReportHtml} from '../src/client-report.mjs'

const deferred={taskId:'outline-03-2',title:'服务承载规模',reason:'missing_input',gaps:['缺少可核对的岸线开放范围。'],dependsOn:[]}
const research={researchContinuationVersion:1,completion:'partial',reviewStatus:'approved',findings:[{taskId:'outline-03-1'}],deferredTasks:[deferred],sourceVersions:[{taskId:'outline-03-1',candidateHash:'a'.repeat(64)}]}
const item={id:'outline-03-1-item-1',title:'慢行联系组织公共服务',paragraphs:['拟以慢行联系组织公共服务。'],points:[],evidenceIndexes:[],presentation:{layout:'focus',note:'说明服务方向'},pageIntent:{relationship:'explanation',visualPriority:'text'}}
const draft={id:'draft',version:1,formatVersion:2,outlineVersion:1,createdAt:'2026-12-07T00:00:00Z',projectName:'沿河公共服务',flow:['03'],chapters:[{id:'03',title:'项目发展方向'}],research,
 clientReport:{title:'沿河公共服务方向'},evidence:[],limitations:[],blocks:[{id:'outline-03-1',chapterId:'03',title:'慢行联系',items:[item],internalNotes:[]},
 {id:'outline-03-2',chapterId:'03',title:deferred.title,publication:'notes-only',items:[],body:'',missingData:deferred.gaps,internalNotes:deferred.gaps}]}
const makeDeck=()=>{
 const page={id:'visual-page-'+item.id,itemId:item.id,blockId:'outline-03-1',chapterId:'03',number:1,chapterTitle:'项目发展方向',sectionTitle:'慢行联系',item}
 page.nativeLayout=resolvePage({page})
 return {id:'visual',version:1,draftId:draft.id,projectName:draft.projectName,pages:[page],evidence:[],researchScope:workflowResearchScope(research)}
}

test('finishing writing or layout retains partial research status; legacy completed behavior remains',()=>{
 for(const options of [{},{visualVersion:3,pageCount:2}]){
  const result=workflowDeliveryResult(draft,options)
  assert.equal(result.status,'partial');assert.equal(result.approvedTaskCount,1);assert.equal(result.deferredTaskCount,1)
  assert.match(result.response,/阶段成果.*已审 1 项、暂缓 1 项/)
  assert.doesNotMatch(result.response,/整套.*已生成/)
 }
 const old={...draft,research:{findings:research.findings}}
 assert.equal(workflowDeliveryResult(old).status,'completed')
 assert.equal(workflowResearchScope(old.research),null)
 assert.equal(workflowDeliveryResult({...draft,research:{...research,completion:'completed',deferredTasks:[]}}).status,'completed')
})

test('all public partial export paths show scope without exposing deferred material or execution details',()=>{
 const deck=makeDeck()
 assert.equal(reportOpeningPages(deck).length,1,'a partial deck without editorial still needs its scope cover')
 const native=new JSDOM(renderVisualDeck(deck)),legacy=new JSDOM(renderVisualDeck({...deck,pages:deck.pages.map(({nativeLayout,...page})=>page)})),client=new JSDOM(clientReportHtml(draft))
 try{
  for(const dom of [native,legacy,client]){
   assert.match(dom.window.document.body.textContent,/阶段成果 · 1 项专题成果，1 项待深化/)
   assert.doesNotMatch(dom.window.document.body.textContent,/缺少可核对|candidateHash|missing_input/)
  }
  assert.match(native.window.document.title,/阶段成果/)
  assert.match(legacy.window.document.title,/阶段成果/)
 }finally{for(const dom of [native,legacy,client])dom.window.close()}
})

test('workspace shows reviewed/deferred counts and does not treat a deferred task as approved research',t=>{
 const project={id:'project',outline:{version:1,status:'confirmed'},workflow:{current:draft,visuals:{current:makeDeck()}},jobs:[]}
 const record=workflowRecord(project,draft.blocks[1])
 assert.equal(workflowStatusLabel(record),'本轮暂缓')
 assert.equal(record.independentlyReviewed,false)
 const preview=new JSDOM(workflowPreviewMarkup(record,{name:deferred.title}))
 t.after(()=>preview.window.close())
 assert.match(preview.window.document.body.textContent,/本轮暂缓.*缺少可核对/s)
 assert.equal(preview.window.document.querySelector('[data-workflow-use-assumptions]'),null,'writing-only edits cannot promote deferred research')
 const dom=new JSDOM('<aside><div id="history"></div></aside>'),previous=globalThis.document
 globalThis.document=dom.window.document
 const status=mountWorkflowStatus(document.querySelector('#history'),{})
 t.after(()=>{status.destroy();globalThis.document=previous;dom.window.close()})
 status.update({project})
 assert.match(document.querySelector('[data-workflow-state]').textContent,/阶段成果/)
 assert.match(document.querySelector('[data-workflow-summary]').textContent,/已审 1 项 · 暂缓 1 项/)
 assert.doesNotMatch(document.querySelector('[data-workflow-summary]').textContent,/整套成果/)
})

test('qualitative table cache checks every actual page while unrelated archived presentations keep their cached output',()=>{
 const base=makeDeck(),qualitative={...item,researchRefs:[{taskId:'outline-03-1',conclusionIndexes:[0,1],findingHash:'a'.repeat(64)}],
  table:{columns:['拟议方向与条件判断','成立前提'],rows:[['拟集中服务节点。','以服务团队驻场为前提。'],['拟保持开放活动。','以日常通行相容为前提。']]},
  presentation:{layout:'table',note:'方向及条件对照',qualitativeBasis:{version:1,kind:'comparison'}}}
 const pages=[1,2].map(index=>{const page={...base.pages[0],id:'qualitative-cache-'+index,item:{...qualitative,id:'qualitative-item-'+index}};page.nativeLayout=resolvePage({page});return page})
 const deck={...base,pages},html=renderVisualDeck(deck)
 assert.equal((html.match(/<table\b[^>]*data-qualitative-table-version="1"/g)??[]).length,2)
 const stale=html.replace(/<table\b[\s\S]*?<\/table>/,'<div class="ln-reading-groups">STALE_QUALITATIVE_CARD</div>')
 const regenerated=renderVisualDeck({...deck,renderedHtml:stale})
 assert.equal(regenerated,html,'a current table in another page cannot validate the stale page')
 assert.equal(renderVisualDeck({...deck,renderedHtml:html}),html)
 const old=renderVisualDeck(base).replace('</main>','<!-- preserved legacy cache --></main>')
 assert.equal(renderVisualDeck({...base,renderedHtml:old}),old)
})
