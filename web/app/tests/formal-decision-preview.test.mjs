import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {reflowFormalDecision as reflow,isFormalDecisionLayoutOnly as unchanged} from '../src/formal-decision-preview.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const layout={theme:{ink:'fixture'},canvas:{width:1600},platformStructuredDefault:true,platformReportLayout:'focus',resourceRefs:[],manual:{}}
const p={id:'page-one',item:{paragraphs:['One illustrative recommendation','A separate illustrative condition'],presentation:{layout:'focus'},evidenceIndexes:[0]},nativeLayout:layout}
const q={...p,id:'page-two'}
const source={id:'v1',draftId:'d1',layoutBindingRevision:0,reviewPreview:true,pages:[p,q]}
const draft={id:'d1'},binding={revision:0,draftId:null}
const opts={sourceVisualId:'v1',pageId:p.id,expectedItemDigest:digest(p.item),bindingRevision:0}
const resolve=({page})=>({...layout,platformReportLayout:page.item.presentation.archetypeId})
const run=(s=source,d=draft,b=binding,o=opts,resolveFn=resolve)=>reflow(s,d,b,o,{digest,resolve:resolveFn})
test('one native layout change and original item retained literally',()=>{
 const v=run()
 assert.equal(v[0].item,p.item);assert.equal(v[1],q)
 assert.ok(unchanged(source.pages,v,p.id,digest))
})
for(const [name,s,d,b,o] of [
 ['not a review preview',{...source,reviewPreview:false},draft,binding,opts],
 ['stale previous visual',{...source,stale:true},draft,binding,opts],
 ['wrong draft',source,{id:'d2'},binding,opts],
 ['different binding',source,draft,{revision:4,draftId:null},opts],
 ['wrong fingerprint',source,draft,binding,{...opts,expectedItemDigest:'0'.repeat(64)}],
 ['ambiguous target identity',{...source,pages:[p,p]},draft,binding,opts],
 ['designer theme override',{...source,pages:[{...p,nativeLayout:{...layout,manual:{theme:{ink:'other'}}}},q]},draft,binding,opts]
])test('declines '+name,()=>assert.equal(run(s,d,b,o),null))
test('rejects renderer fallback or geometry drift without persisting anything',()=>{
 assert.equal(run(source,draft,binding,opts,()=>layout),null)
 assert.equal(run(source,draft,binding,opts,()=>({...layout,canvas:{width:1700},platformReportLayout:'formal-decision-pair'})),null)
})
test('separate verifiable invariant detects collateral edits, copy changes and page order changes',()=>{
 const v=run()
 assert.equal(unchanged(source.pages,[v[0],{...q,item:{...q.item,caption:'unrelated edit'}}],p.id,digest),false)
 assert.equal(unchanged(source.pages,[{...v[0],item:{...p.item,title:'different wording'}},q],p.id,digest),false)
 assert.equal(unchanged(source.pages,[q,v[0]],p.id,digest),false)
})
