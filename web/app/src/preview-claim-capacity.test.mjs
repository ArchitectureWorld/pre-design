import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fitNativeTableClaimCapacity as fit} from './preview-claim-capacity.mjs'
const slot=(role,y,h)=>({role,rect:{x:.05,y,w:.90,h},style:{fontSize:role==='claim'?30:24}})
const v1=()=>({id:'sample',item:{paragraphs:['可检验的判断','约束及备选'],table:{columns:['方向','判断'],rows:[['甲','主选'],['乙','备选']]}},nativeLayout:{renderer:'pre-design-native-html-v1.0',canvas:{height:900,width:1600},layout:{kind:'table',slots:[slot('title',.045,.10),slot('claim',.158,.10),slot('body',.269,.136),slot('table',.413,.54),slot('source',.961,.037)]},theme:{bodySize:30},resourceRefs:[],manual:{}}})
const v2=()=>{const p=v1();p.nativeLayout.renderer='pre-design-native-html-v2.0';p.nativeLayout.platformStructuredDefault=true;p.nativeLayout.layout={kind:'composition',slots:[slot('title',.045,.10),slot('claim',.161,.229),slot('table',.401,.493),slot('source',.917,.063)]};return p}
const problem=(clientHeight,scrollHeight)=>({pageId:'sample',code:'overflow',slot:'claim',clientHeight,scrollHeight,clientWidth:1440,scrollWidth:1440})
test('resize legacy five-line claim without changing payload, source or font',()=>{
 const p=v1(),r=fit(p,problem(90,225),{})
 assert.ok(r)
 const a=r.nativeLayout.layout.slots
 assert.ok(a[1].rect.h*900>=231)
 assert.ok(a[3].rect.h>=.30)
 assert.deepEqual(a[4],p.nativeLayout.layout.slots[4])
 assert.deepEqual(a.map(q=>q.style),p.nativeLayout.layout.slots.map(q=>q.style))
 assert.strictEqual(r.item,p.item)
})
test('grow built-in structured claim without reducing readability',()=>{
 const p=v2(),r=fit(p,problem(206,238),{})
 assert.ok(r)
 assert.ok(r.nativeLayout.layout.slots[1].rect.h>.26)
 assert.deepEqual(p.nativeLayout.theme,r.nativeLayout.theme)
})
test('refuse protected, nonnative, non-measured, horizontal or over-capacity requests',()=>{
 const p=v1()
 for(const [q,i,c] of [[{...p,protectedLayout:true},problem(90,225),{}],[p,problem(90,225),{local:{sample:{}}}],[p,problem(85,225),{}],[p,{...problem(90,225),scrollWidth:1450},{}],[p,problem(90,320),{}],[{...p,item:{...p.item,chart:{}}},problem(90,225),{}],[{...v2(),nativeLayout:{...v2().nativeLayout,platformStructuredDefault:false}},problem(206,238),{}]])
  assert.equal(fit(q,i,c),null)
})
