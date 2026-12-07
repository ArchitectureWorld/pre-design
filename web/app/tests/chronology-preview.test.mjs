import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {chronologyPreview as preview,chronologyOnly as only} from '../src/chronology-preview.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const p={id:'p4',item:{title:'交付历程',table:{columns:['时间','事件'],rows:[['2019年','勘察'],['2021年1月','初设'],['2024年元月','建成']]}},
 nativeLayout:{platformStructuredDefault:true,resourceRefs:[],manual:{}}}
const neighbor={id:'p5',item:{title:'原图'},nativeAssets:{images:[{sourceHash:'a'.repeat(64)}]}}
const d={id:'draft'},b={revision:0,draftId:null},s={id:'visual',draftId:d.id,layoutBindingRevision:b.revision,reviewPreview:true,pages:[p,neighbor]}
const q={pageId:p.id,sourceVisualId:s.id,bindingRevision:b.revision,expectedItemDigest:digest(p.item)}
test('chronology locks the current evidence page without editing text, layout, assets or other pages',()=>{
 const pages=preview(s,d,b,q,digest)
 assert.equal(pages[0].chronologySequenceVersion,1)
 assert.equal(pages[0].item,p.item)
 assert.equal(pages[0].nativeLayout,p.nativeLayout)
 assert.equal(pages[1],neighbor)
 assert.equal(only(s.pages,pages,p.id,digest),true)
 assert.equal(only(s.pages,[pages[0],{...neighbor,nativeAssets:null}],p.id,digest),false)
 assert.equal(only(s.pages,[{...pages[0],item:{...p.item,title:'其他'}},neighbor],p.id,digest),false)
})
test('reject stale revisions, repeated opt-in, unrelated graphs, wrong digest, duplicate pages and custom resource layouts',()=>{
 assert.equal(preview({...s,stale:true},d,b,q,digest),null)
 assert.equal(preview(s,d,{...b,revision:2},q,digest),null)
 assert.equal(preview(s,d,b,{...q,sourceVisualId:'wrong'},digest),null)
 assert.equal(preview(s,d,b,{...q,expectedItemDigest:'b'.repeat(64)},digest),null)
 assert.equal(preview({...s,pages:[p,p]},d,b,q,digest),null)
 const [already]=preview(s,d,b,q,digest)
 assert.equal(preview({...s,pages:[already,neighbor]},d,b,q,digest),null)
 const custom={...p,nativeLayout:{...p.nativeLayout,resourceRefs:['design']}}
 assert.equal(preview({...s,pages:[custom,neighbor]},d,b,q,digest),null)
 const map={...p,item:{...p.item,figure:{caption:'real'}}}
 assert.equal(preview({...s,pages:[map,neighbor]},d,b,{...q,expectedItemDigest:digest(map.item)},digest),null)
})
