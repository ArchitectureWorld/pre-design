import test from 'node:test'
import assert from 'node:assert/strict'
import {measuredPreviewTitleFit,fitMixedSourcePreview} from '../src/preview-measured-claims.mjs'
const slot=(role,y,h)=>({id:role,role,rect:{x:.04,y,w:.92,h}})
const config={global:null,globalOverrides:{},local:{},manual:{},contentMappings:{}}
const page={id:'table-title',item:{title:'保持原标题不变',paragraphs:['正文保持'],evidenceIndexes:[2],table:{rows:[['one'],['two']],columns:['列']}},
 nativeLayout:{renderer:'pre-design-native-html-v2.0',platformStructuredDefault:true,resourceRefs:[],manual:{theme:{}},canvas:{width:1600,height:900},
  theme:{titleSize:38,bodySize:26},layout:{kind:'composition',slots:[slot('title',.045,.10),slot('claim',.16,.27),slot('table',.443,.451),slot('source',.916,.063)]}}}
const issue={pageId:page.id,code:'overflow',slot:'title',clientHeight:90,scrollHeight:121,clientWidth:1472,scrollWidth:1472}
test('resize measured two-line native table title without rewriting or shrinking',()=>{
 const old=structuredClone(page),next=measuredPreviewTitleFit(page,issue,config),g=39/900
 assert.ok(next);assert.deepEqual(page,old);assert.strictEqual(next.item,page.item);assert.strictEqual(next.nativeLayout.theme,page.nativeLayout.theme)
 const [t,c,tab,src]=next.nativeLayout.layout.slots
 assert.equal(t.rect.h,.10+g);assert.equal(c.rect.y,.16+g)
 assert.equal(tab.rect.h,.451-g);assert.strictEqual(src,page.nativeLayout.layout.slots[3])
})
test('refuse bound, mixed media, horizontal overflow, infeasible or unreliable geometry',()=>{
 assert.equal(measuredPreviewTitleFit(page,{...issue,scrollWidth:1480},config),null)
 assert.equal(measuredPreviewTitleFit(page,{...issue,scrollHeight:260},config),null)
 assert.equal(measuredPreviewTitleFit(page,{...issue,clientHeight:70},config),null)
 assert.equal(measuredPreviewTitleFit(page,issue,{...config,manual:{[page.id]:{}}}),null)
 assert.equal(measuredPreviewTitleFit({...page,item:{...page.item,figure:{}}},issue,config),null)
})
test('mixed preview reruns full verification; no unmeasured page or stated evidence changes',async()=>{
 const still={id:'untouched'},baseError=Object.assign(new Error('layout'),{code:'LAYOUT_PAGE_UNFIT',pageIssues:[issue]})
 let checks=0
 const r=await fitMixedSourcePreview([page,still],baseError,config,()=>assert.fail('not compiled'),ps=>{
  checks++;assert.strictEqual(ps[1],still);assert.strictEqual(ps[0].item,page.item);return {pages:2}
 },()=>assert.fail('not split'))
 assert.equal(checks,1);assert.deepEqual(r.qa,{pages:2})
 await assert.rejects(fitMixedSourcePreview([page],baseError,config,()=>{},()=>Promise.reject(baseError),()=>{}),baseError)
})
