
import test from 'node:test'
import a from 'node:assert/strict'
import {fitQualifiedTableOverflow} from '../src/qualified-refresh.mjs'
const h=900,w=1600,rect=(y,dy)=>({x:84/w,y:y/h,w:1432/w,h:dy/h});
const page={id:'focus',item:{points:[],paragraphs:['old'],table:{rows:[['item','value']]}},nativeLayout:{renderer:'pre-design-native-html-v2.0',canvas:{width:w,height:h},
 layout:{kind:'composition',slots:[['title',58,74],['claim',157,180],['table',369,435],['source',834,39]].map(([role,y,dy])=>({role,id:role,rect:rect(y,dy),style:{fontSize:28}}))}}};
function input(){const next={...structuredClone(page),item:{...page.item,paragraphs:['new']}},other={id:'other',item:{}},error={code:'LAYOUT_PAGE_UNFIT',pageIssues:[{pageId:'focus',code:'overflow',slot:'claim',scrollHeight:208,clientHeight:180,scrollWidth:1432,clientWidth:1432}]};
 return [{pages:[page,other]},[next,other],{pageId:'focus',newItem:next.item,oldItem:page.item},error]};
test('only claim geometry can grow into both adjacent gutters for a measured four-band table',()=>{
 const i=input(),out=fitQualifiedTableOverflow(...i);a.ok(out);
 a.equal(out[1],i[1][1]);const slots=out[0].nativeLayout.layout.slots,before=i[1][0].nativeLayout.layout.slots;
 const actual=slots[1].rect;a.equal(Math.round(actual.h*h),214);a.ok(actual.y*h>=140);a.ok((actual.y+actual.h)*h<=361);
 const restored=structuredClone(out);restored[0].nativeLayout.layout.slots[1].rect=before[1].rect;
 a.deepEqual(restored,i[1])
});
test('rejects stale measurement, horizontal overflow, wrong proof/page, overlap, and exhausted gutters',()=>{
 for(const mutate of [
   i=>i[3].pageIssues[0].clientHeight=170,i=>i[3].pageIssues[0].scrollWidth=1433,
   i=>i[3].pageIssues.push({pageId:'other',slot:'claim',code:'overflow'}),
   i=>i[3].pageIssues[0].slot='table',i=>i[3].pageIssues[0].scrollHeight=242,
   i=>i[1][0].item={...i[1][0].item,table:{rows:[['not','authorized']]}},
   i=>{i[0].pages[0].nativeLayout.layout.slots[2].rect.y=0.36;i[1][0].nativeLayout.layout.slots[2].rect.y=0.36},
 ]){
  const i=input();mutate(i);a.equal(fitQualifiedTableOverflow(...i),null);
 }
});
