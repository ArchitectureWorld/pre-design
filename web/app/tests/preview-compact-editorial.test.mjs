import test from 'node:test'
import assert from 'node:assert/strict'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {fitMixedSourcePreview} from '../src/preview-measured-claims.mjs'

const config={global:null,globalOverrides:{},local:{},manual:{},contentMappings:{}}
const issue=id=>({pageId:id,slot:'claim',slotId:null,binding:null,code:'overflow',clientHeight:90,scrollHeight:270,clientWidth:1440,scrollWidth:1440})
const failed=(...pageIssues)=>Object.assign(Error('未通过测量'),{pageIssues,code:'LAYOUT_PAGE_UNFIT'})
function fixture(){return ['one','two'].map((id,number)=>{
 const item={id:'item-'+id,title:'条件说明',paragraphs:['核验要求与拟议方向需要区分。'.repeat(11),'原有第二段论证不得修改。'.repeat(6)],
  points:[],evidenceIndexes:[1],table:{columns:['条件','要求','对象','说明'],rows:[
  ['内容甲','保留一','项目甲','短文'],['内容乙','保留二','项目乙','短文'],['内容丙','保留三','项目丙','短文'],['内容丁','保留四','项目丁','短文']]},
  presentation:{layout:'table',note:'按分类逐行对照'},pageIntent:{relationship:'comparison',visualPriority:'data',purpose:'对照不同条件'}}
 const page={id,itemId:item.id,item,number:number+1}
 return {...page,nativeLayout:resolvePage({page})}
})}
test('measured overflow may use the existing compact structured layout with byte-identical authored content',async()=>{
 const pages=fixture()
 assert.equal(pages[0].nativeLayout.renderer,'pre-design-native-html-v1.0')
 let seen=0
 const r=await fitMixedSourcePreview(pages,failed(issue('one')),config,()=>{throw Error('Unexpected general recompile')},async next=>{
  seen++
  assert.strictEqual(next[1],pages[1])
  assert.strictEqual(next[0].item,pages[0].item)
  assert.equal(next[0].nativeLayout.renderer,'pre-design-native-html-v2.0')
  assert.equal(next[0].nativeLayout.theme.bodySize,pages[0].nativeLayout.theme.bodySize)
  assert.ok(next[0].nativeLayout.layout.slots.find(s=>s.role==='table'))
  return {checked:true}
 },()=>{throw Error('Unexpected table split')})
 assert.equal(seen,1);assert.equal(r.qa.checked,true)
})
test('measured fallback leaves user-bound pages untouched and will not accept unmeasured or persistently overflowing output',async()=>{
 const pages=fixture(),verify=async()=>{throw failed(issue('one'))}
 const compile=()=>{throw Error('Unexpected recompile')}
 await assert.rejects(fitMixedSourcePreview(pages,failed(issue('one')),{...config,manual:{one:{layoutId:'selected'}}},compile,verify,compile),{code:'LAYOUT_PAGE_UNFIT'})
 await assert.rejects(fitMixedSourcePreview(pages,failed({...issue('one'),scrollWidth:1600}),config,compile,verify,compile),{code:'LAYOUT_PAGE_UNFIT'})
 await assert.rejects(fitMixedSourcePreview(pages,failed(issue('one')),config,compile,verify,compile),{code:'LAYOUT_PAGE_UNFIT'})
})
test('a legacy claim and table overflow are remeasured together before a split',async()=>{
 const pages=fixture()
 const overflow=failed(issue('one'),{...issue('one'),slot:'table',clientHeight:486,scrollHeight:493})
 const refused=()=>{throw overflow}
 let calls=0
 const result=await fitMixedSourcePreview(pages,overflow,config,refused,async next=>{
  calls++
  assert.equal(next[0].nativeLayout.renderer,'pre-design-native-html-v2.0')
  assert.equal(next[0].nativeLayout.theme.bodySize,pages[0].nativeLayout.theme.bodySize)
  assert.strictEqual(next[0].item,pages[0].item)
  assert.strictEqual(next[1],pages[1])
  return {passed:true}
 },refused)
 assert.equal(calls,1)
 assert.equal(result.qa.passed,true)
 const userLayout={...config,manual:{one:{layoutId:'selected'}}}
 await assert.rejects(fitMixedSourcePreview(pages,overflow,userLayout,refused,refused,refused),{code:'LAYOUT_PAGE_UNFIT'})
})
