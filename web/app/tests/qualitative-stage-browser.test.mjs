import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveQualitativeReportVisual} from '../src/report-research-refs.mjs'
import {pageVisualIssue,isQualitativePresentationTable} from '../src/presentation-page-policy.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {reportOpeningPages,renderVisualDeck} from '../src/workflow-visual-view.mjs'
import {inspectMarkup} from '../../../scripts/scenario-publication.mjs'

test('real Chromium renders the approved qualitative table and partial scope cover with complete readable conditions',{
 skip:process.env.PRE_LAYOUT_BROWSER_TESTS!=='1',
},async()=>{
 const [{verifyPages},{chromium},{resolveBrowserExecutable},{mkdir,writeFile},{join},{createHash}]=await Promise.all([
  import('../src/layout-library/validation.mjs'),import('playwright-core'),import('../../../src/report/browser-executable.ts'),
  import('node:fs/promises'),import('node:path'),import('node:crypto'),
 ])
 const findings=[
  {taskId:'outline-07-1',status:'conditional',answer:'入口服务拟采用驻点组织。',conclusions:[{kind:'proposal',text:'入口服务拟采用驻点组织。',evidenceIndexes:[],assumptions:['以运营团队能够持续驻场为前提。']}]},
  {taskId:'outline-07-2',status:'conditional',answer:'开放活动可作为轻量服务的候选方向。',conclusions:[{kind:'proposal',text:'开放活动可作为轻量服务的候选方向。',evidenceIndexes:[],assumptions:['以活动时段与日常通行相容为前提。']}]},
 ]
 const item=resolveQualitativeReportVisual({id:'qualitative-stage',title:'入口服务的组织选择',paragraphs:['入口服务可比较驻点组织与开放活动各自的成立条件。'],points:[],evidenceIndexes:[],
  researchRefs:findings.map(finding=>({taskId:finding.taskId,conclusionIndexes:[0]})),presentation:{layout:'table',note:'方向与成立前提对应呈现。',visualAnchor:'入口服务',qualitativeBasis:{version:1,kind:'comparison'}}},
 {findingsByTask:new Map(findings.map(finding=>[finding.taskId,finding])),reviewed:true,scopedResearch:{},evidence:[]})
 assert(isQualitativePresentationTable(item));assert.equal(pageVisualIssue(item),null)
 const page={id:'visual-page-qualitative-stage',itemId:item.id,blockId:'outline-07-1',chapterId:'07',number:1,chapterTitle:'服务组织',sectionTitle:'入口服务',item}
 page.nativeLayout=resolvePage({page})
 const receipt=await verifyPages([page],{requiredVisualPageIds:[]})
 const deck={version:1,projectName:'入口服务组织方案',researchScope:{completion:'partial',approvedTaskCount:2,deferredTaskCount:1},pages:[page],evidence:[]}
 const opening=reportOpeningPages(deck),html=renderVisualDeck(deck),inspection=inspectMarkup(Buffer.from(html),deck,[...opening.map(page=>page.id),page.id])
 assert.deepEqual(inspection.missingVisuals,[])
 assert.equal(inspection.pageEvidence[0].qualitativeTable,true)
 const omitted=html.replace(/<table\b[\s\S]*?<\/table>/g,'')
 assert.deepEqual(inspectMarkup(Buffer.from(omitted),deck,[...opening.map(page=>page.id),page.id]).missingVisuals,[page.id],'metadata alone cannot stand in for an actually rendered table')
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,chromiumSandbox:process.env.CI==='true'&&process.env.PRE_LAYOUT_TEST_NO_SANDBOX==='1'?false:true,args:['--disable-background-networking','--disable-extensions','--no-first-run']})
 const directory=process.env.PRE_LAYOUT_SCREENSHOTS??join(process.cwd(),'work/native-editorial-browser')
 await mkdir(directory,{recursive:true})
 try{
  const tab=await browser.newPage({viewport:{width:1680,height:1000}})
  await tab.route('**/*',route=>route.abort());await tab.setContent(html,{waitUntil:'load'});await tab.evaluate(async()=>document.fonts.ready)
  const table=tab.locator(`[data-native-page="${page.id}"] table`)
  assert.equal(await table.count(),1)
  const rows=await table.locator('tbody tr').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent)))
  assert.deepEqual(rows,findings.map(finding=>[finding.conclusions[0].text,finding.conclusions[0].assumptions[0]]))
  const metrics=[]
  for(const id of ['report-cover',page.id]){
   const root=tab.locator(`[data-visual-page="${id}"]`);await root.scrollIntoViewIfNeeded()
   const geometry=await root.evaluate(root=>{
    const frame=root.getBoundingClientRect()
    return [...root.querySelectorAll('h1,p,th,td')].map(node=>{
     const box=node.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
     return {tag:node.tagName,text:node.textContent,visible:box.width>0&&box.height>0&&hit&&node.contains(hit),
      width:node.clientWidth,scrollWidth:node.scrollWidth,height:node.clientHeight,scrollHeight:node.scrollHeight,
      outside:box.left<frame.left-2||box.top<frame.top-2||box.right>frame.right+2||box.bottom>frame.bottom+2,
      overflowing:node.scrollWidth>node.clientWidth+2||node.scrollHeight>node.clientHeight+2}
    })
   })
   assert(geometry.length>0)
   metrics.push({id,geometry});await root.screenshot({path:join(directory,id==='report-cover'?'stage-cover-diagnostic.png':'qualitative-table-diagnostic.png')})
  }
  await writeFile(join(directory,'qualitative-stage-diagnostics.json'),JSON.stringify({scope:'real-chromium-diagnostics-not-a-pass-receipt',metrics},null,2))
  assert.deepEqual(metrics.flatMap(({id,geometry})=>geometry.filter(row=>!row.visible||row.outside||row.overflowing).map(row=>({id,...row}))),[])
  assert.match(await tab.locator('[data-visual-page="report-cover"]').textContent(),/阶段成果 · 2 项专题成果，1 项待深化/)
  for(const {id} of metrics)await tab.locator(`[data-visual-page="${id}"]`).screenshot({path:join(directory,id==='report-cover'?'stage-cover.png':'qualitative-table.png')})
  await writeFile(join(directory,'qualitative-stage.html'),html)
  await writeFile(join(directory,'qualitative-stage-receipt.json'),JSON.stringify({scope:'real-chromium-approved-qualitative-table-and-partial-cover',model:'controlled-fixture',browserVersion:browser.version(),htmlSha256:createHash('sha256').update(html).digest('hex'),receipt,metrics},null,2))
 }finally{await browser.close()}
})
