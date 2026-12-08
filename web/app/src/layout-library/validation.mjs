import {resolveBrowserExecutable} from '../../../../src/report/browser-executable.ts'
import {createPackage,validatePackage,resolvePage,packageDigest,RENDERER,fail} from './contract.mjs'
import {compositionSamplePages} from './composition-samples.mjs'
import {previewFigurePalette} from './media-style.mjs'
import {rendererForPackage} from './contract.mjs'
import {renderNativeDocument} from './render.mjs'
export const FIXTURES_VERSION='native-layout-fixtures-2'
export function samplePages(pkg){
 if(['pre-design.layout-package.v2','pre-design.layout-package.v3'].includes(pkg.schemaVersion))return compositionSamplePages(pkg)
 const pages=[]
 for(const l of pkg.layouts)for(const density of ['short','typical']){
  const item={title:density==='short'?'城市更新 · 参考页':'围绕居民服务组织片区更新与分期实施',paragraphs:['明确本页结论，图文和数据均使用公开的合成测试内容。'],points:density==='short'?['公共空间','服务设施']:['比较不同人群的使用需求和活动时间。','根据真实条件安排公共空间和服务设施。','建设内容与后续运营维护相互衔接。'],evidenceIndexes:[0]}
  if(l.kind==='table'){item.points=['以下数据仅用于版式试排，不是业务结论。'];item.table={columns:['比较项目','方案甲','方案乙'],rows:[['服务场景','日常活动','周末活动'],['组织方式','就近服务','集中共享'],['实施阶段','第一阶段','第二阶段']]}}
  if(l.kind==='image-left')item.figure={materialId:'00000000-0000-4000-8000-000000000001',caption:'版式试排占位图，不是项目现场'}
  const page={id:`sample-${l.id}-${density}`,number:pages.length+1,chapterTitle:'合成试排内容',sectionTitle:l.label,item}
  page.nativeLayout=resolvePage({page,globalPackage:pkg,local:{overrides:{layoutId:l.id}}})
  if(item.figure)page.previewFigureColors=previewFigurePalette(page.nativeLayout,1)
  pages.push(page)
 }
 return pages
}
const QA_SCRIPT=`<script>(async()=>{await document.fonts.ready;await Promise.all(Array.from(document.images).map(i=>i.decode().catch(()=>{})));const issues=[];const pages=Array.from(document.querySelectorAll('[data-native-page]'));for(const page of pages){const pageId=page.dataset.nativePage;for(const el of page.querySelectorAll('[data-layout-slot]')){if(el.scrollHeight>el.clientHeight+2||el.scrollWidth>el.clientWidth+2)issues.push({pageId,slot:el.dataset.layoutSlot,slotId:el.dataset.slotId??null,binding:el.querySelector('[data-text-block]')?.dataset.textBlock??null,code:'overflow',scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth});if(el.querySelector('.ln-missing'))issues.push({pageId,slot:el.dataset.layoutSlot,slotId:el.dataset.slotId??null,code:'missing'});}for(const img of page.querySelectorAll('img'))if(!img.complete||!img.naturalWidth)issues.push({pageId,code:'image-unavailable'});}const r=document.createElement('pre');r.id='native-layout-qa';r.textContent=JSON.stringify({pages:pages.length,issues});document.body.append(r)})()</script>`
export async function measureHtml(html,{signal,contentSelectors,requiredVisualPageIds}={}){
 const {chromium}=await import('playwright-core')
 const browser=await chromium.launch({executablePath:resolveBrowserExecutable(),headless:true,
  chromiumSandbox:process.env.PRE_LAYOUT_TEST_NO_SANDBOX!=='1',
  args:['--disable-background-networking','--disable-extensions','--no-first-run'],timeout:20000})
 const abort=()=>{void browser.close()};signal?.addEventListener('abort',abort,{once:true})
 try{
  signal?.throwIfAborted()
  const context=await browser.newContext({viewport:{width:1680,height:1000},serviceWorkers:'block'})
  await context.route('**/*',route=>route.abort())
  const page=await context.newPage()
  await page.setContent(html.replace('</body>',QA_SCRIPT+'</body>'),{waitUntil:'load',timeout:20000})
  await page.waitForSelector('#native-layout-qa',{timeout:15000,state:'attached'})
  const result=JSON.parse(await page.locator('#native-layout-qa').textContent())
  if(contentSelectors){
   result.content=await page.evaluate(selectors=>Object.fromEntries(Object.entries(selectors).map(([role,selector])=>[role,
    [...document.querySelectorAll(selector)].map(node=>node.textContent)])),contentSelectors)
  }
  if(requiredVisualPageIds?.length){
   const missing=await page.evaluate(ids=>{
    const rendered=new Map([...document.querySelectorAll('[data-native-page]')].map(el=>[el.dataset.nativePage,el]))
    const hasVisual=container=>[...(container?.querySelectorAll('.ln-image img,.ln-diagram img,.ln-timeline img,.ln-timeline [data-structured-timeline],.ln-chart-content[data-chart-type],.ln-table .ln-event-figure > ol[data-event-sequence="ordered-not-to-scale"],.ln-table .ln-gate-roadmap > ol[data-decision-roadmap="conditional-not-calendar"]')??[])].some(el=>{
     const bounds=el.getBoundingClientRect(),style=getComputedStyle(el)
     const chronology=el.hasAttribute('data-event-sequence')
     const nodes=[...el.children]
     const orderedChronology=!chronology||nodes.length>=3&&nodes.length<=6&&
       nodes.every((node,i)=>node.tagName==='LI'&&node.dataset.orderedEvent===String(i)&&
        !!node.querySelector('b')?.textContent?.trim()&&!!node.querySelector('span')?.textContent?.trim()&&
        node.getBoundingClientRect().width>1&&node.getBoundingClientRect().height>1&&
        node.scrollWidth<=node.clientWidth+2&&node.scrollHeight<=node.clientHeight+2)&&
       !!el.parentElement?.querySelector('figcaption')?.textContent?.trim()
     const visibleCell=(node,measureText=true)=>{
      if(!node?.textContent?.trim())return false
      const box=node.getBoundingClientRect(),own=getComputedStyle(node)
      return box.width>1&&box.height>1&&own.visibility!=='hidden'&&Number(own.opacity)>0&&
        (!measureText||node.scrollWidth<=node.clientWidth+2&&node.scrollHeight<=node.clientHeight+2)
     }
     const roadmap=!el.hasAttribute('data-decision-roadmap')||nodes.length>=2&&nodes.length<=4&&nodes.every(node=>{
      if(node.tagName!=='LI'||!visibleCell(node,false)||!visibleCell(node.querySelector(':scope > h4')))return false
      const fields=[...node.querySelectorAll(':scope > dl > div')]
      return fields.length===3&&fields.every(field=>visibleCell(field.querySelector(':scope > dt'))&&visibleCell(field.querySelector(':scope > dd')))
     })
     return orderedChronology&&roadmap&&bounds.width>1&&bounds.height>1&&style.visibility!=='hidden'&&Number(style.opacity)>0
      &&(el.tagName!=='IMG'||(el.complete&&el.naturalWidth>0))
      &&(!el.hasAttribute('data-structured-timeline')||(el.children.length>=3&&[...el.children].every(li=>li.scrollHeight<=li.clientHeight+2&&li.scrollWidth<=li.clientWidth+2)))
    })
    return ids.filter(id=>!hasVisual(rendered.get(id)))
   },requiredVisualPageIds)
   result.issues.push(...missing.map(pageId=>({pageId,code:'page-visual-missing'})))
  }
  signal?.throwIfAborted();return result
 }catch(e){if(signal?.aborted)throw signal.reason;throw fail('浏览器页面检查未完成：'+e.message,503,'LAYOUT_QA_UNAVAILABLE')}
 finally{signal?.removeEventListener('abort',abort);await browser.close()}
}

export async function validatePublication(value,{measure=measureHtml,signal}={}){
 const pkg=validatePackage(value),pages=samplePages(pkg),html=renderNativeDocument(pages,{title:'版式入库试排'})
 const actual=await measure(html,{signal})
 if(actual.pages!==pages.length)throw fail('实际试排页面数量不一致，未验证。',503)
 const overflow=structuredClone(samplePages(createPackage())[0]);overflow.item.title='超出容量检查'.repeat(600)
 const negative=await measure(renderNativeDocument([overflow]),{signal})
 const overflowGuard=negative.pages===1&&negative.issues.some(i=>i.code==='overflow'&&i.slot==='title')
 return {status:!actual.issues.length&&overflowGuard?'passed':'failed',packageHash:packageDigest(pkg),renderer:rendererForPackage(pkg),fixturesVersion:FIXTURES_VERSION,pageCount:pages.length,issues:actual.issues,overflowGuard,formats:['html'],testedAt:new Date().toISOString(),scope:'browser-geometry-and-assets; semantic-reference-match-requires-human-review'}
}
export async function verifyPages(pages,options){
 if(!pages.length)throw fail('没有可检查的页面。')
 // A long image-rich report can exceed the browser's load deadline in one document.
 // Measure each page in the identical canvas and retain findings from every batch.
 const required=options?.requiredVisualPageIds&&new Set(options.requiredVisualPageIds)
 const result={pages:0,issues:[]}
 for(let start=0;start<pages.length;start+=24){
  const batch=pages.slice(start,start+24)
  const measured=await measureHtml(renderNativeDocument(batch,{visualOutput:!!required}),{
   ...options,requiredVisualPageIds:required?batch.filter(p=>required.has(p.id)).map(p=>p.id):undefined,
  })
  result.pages+=measured.pages
  result.issues.push(...measured.issues)
 }
 if(result.pages!==pages.length||result.issues.length)throw Object.assign(
  fail('页面存在内容溢出或缺少素材，请调整分页、内容或版式；未生成新成果。'+JSON.stringify(result.issues.slice(0,6)),409,'LAYOUT_PAGE_UNFIT'),
  {pageIssues:result.issues})
 return {renderer:[...new Set(pages.map(p=>p.nativeLayout?.renderer))].join(','),pageCount:result.pages,checkedAt:new Date().toISOString(),formats:['html']}
}
