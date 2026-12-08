import test from 'node:test'
import assert from 'node:assert/strict'
import {fitQualifiedTableOverflow} from '../src/qualified-refresh.mjs'
function fixture(){
 const oldItem={id:'it',table:{rows:[['旧记录']]},points:[]},newItem={...oldItem,table:{rows:[['历史基准时期记录，现状待核']]}};
 const roles=['title','claim','body','table','source'],ys=[.04,.16,.38,.52,.97],hs=[.10,.20,.13,.43,.026]
 const page={id:'edited',itemId:'it',item:oldItem,nativeLayout:{renderer:'pre-design-native-html-v1.0',canvas:{width:1600,height:900},layout:{kind:'table',slots:roles.map((role,i)=>({role,rect:{x:.05,y:ys[i],w:.9,h:hs[i]},style:{same:true}}))}}}
 const source={pages:[page,{id:'untouched',item:{id:'unrelated'}}]},pages=[{...page,item:newItem},source.pages[1]],proof={pageId:page.id,oldItem,newItem}
 const error={code:'LAYOUT_PAGE_UNFIT',pageIssues:[{pageId:page.id,slot:'claim',code:'overflow',scrollHeight:210,clientHeight:180,scrollWidth:1440,clientWidth:1440},{pageId:page.id,slot:'table',code:'overflow',scrollHeight:410,clientHeight:387,scrollWidth:1440,clientWidth:1440}]}
 return {source,pages,proof,error}
}
test('fit allocates both measured overflows from empty row and preserves titles, source, text and non-target pages',()=>{
 const {source,pages,proof,error}=fixture()
 const fit=fitQualifiedTableOverflow(source,pages,proof,error),a=fit[0].nativeLayout.layout.slots,b=pages[0].nativeLayout.layout.slots
 assert.deepEqual(a[0],b[0]);assert.deepEqual(a[4],b[4]);assert.equal(fit[0].item,proof.newItem);assert.equal(fit[1],source.pages[1])
 assert.ok(a[1].rect.h>b[1].rect.h&&a[3].rect.h>b[3].rect.h&&a[2].rect.h<b[2].rect.h)
 assert.ok(Math.abs(a[3].rect.y+a[3].rect.h-b[3].rect.y-b[3].rect.h)<1e-8)
})
for(const [label,change] of [
 ['points are real content',x=>x.proof.newItem.points.push('仍需可见')],
 ['different page overflow',x=>x.error.pageIssues[1].pageId='untouched'],
 ['horizontal clipping',x=>x.error.pageIssues[1].scrollWidth=1441],
 ['insufficient empty space',x=>x.error.pageIssues[1].scrollHeight=555],
 ['stale browser slot',x=>x.error.pageIssues[0].clientHeight=130],
 ['unrelated role',x=>x.error.pageIssues[0].slot='title'],
 ['not an exact carry',x=>x.pages[1]={id:'other'}]
])test('fit refuses '+label,()=>{const x=fixture();change(x);assert.equal(fitQualifiedTableOverflow(x.source,x.pages,x.proof,x.error),null)})
