import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptPageLayouts,buildPageLayouts,decodePageLayouts } from '../src/layout-library/reference-page-layouts.mjs'

const sha='a'.repeat(64)
const sources=[1,2].map(pageNumber=>({fileSha256:sha,pageNumber,extractedFacts:[{property:'canvas',value:{width:1600,height:900}}]}))
const page=(imageIndex,size)=>({imageIndex,background:'#ffffff',ink:'#181818',photoColor:'#606b74',elements:[
 {kind:'panel',rect:[0,0,.42,1],color:'#202020'},
 {kind:'title',rect:[.03,.12,.36,.28],size,color:'#ffffff',backdrop:'#202020'},
 {kind:'caption',rect:[.04,.7,.34,.07],size:20,color:'#ffffff',backdrop:'#202020'},
 {kind:'image',rect:[.42,0,.58,1]},
]})
test('each source page receives a separate editable composition and retains its own title proportion',()=>{
 const plans=acceptPageLayouts({pages:[page(2,65),page(1,150)]},sources)
 const inventory={files:[{sha256:sha,pages:sources.map(s=>({...s,hasImage:true}))}]}
 const built=buildPageLayouts({name:'test',plans,inventory})
 assert.deepEqual(built.coverageMap.pages.map(p=>p.pageNumber),[1,2])
 const [a,b]=built.prototypes.map(p=>p.slots.find(x=>x.role==='title'))
 assert(a.style.fontSize>2*b.style.fontSize)
 assert.equal(built.prototypes[0].slots.find(s=>s.role==='image').rect.x,.42)
 assert.doesNotMatch(built.prototypes[0].prototypeSvg,/<image|<text/)
})
test('duplicate or missing page indices never produce a reduced deck',()=>{
 assert.throws(()=>acceptPageLayouts({pages:[page(1,75),page(1,75)]},sources),{code:'REFERENCE_OBSERVATION_INVALID'})
 assert.throws(()=>acceptPageLayouts({pages:[page(1,75)]},sources),{code:'REFERENCE_OBSERVATION_INVALID'})
})

test('a complete pages array can survive an omitted envelope brace, but partial content cannot',()=>{
 const text=JSON.stringify({pages:[page(1,75),page(2,55)]})
 assert.equal(decodePageLayouts(text.slice(0,-1),JSON.parse).pages.length,2)
 assert.throws(()=>decodePageLayouts(text.slice(0,-3),JSON.parse))
})

test('a twenty-two-page reference keeps even repeating page designs as separate layouts',()=>{
 const fullSources=Array.from({length:22},(_,i)=>({...sources[0],pageNumber:i+1}))
 const repeated=fullSources.flatMap((_,i)=>acceptPageLayouts({pages:[page(1,i===0?140:52)]},[fullSources[i]]))
 const built=buildPageLayouts({name:'test full deck',plans:repeated,inventory:{files:[{sha256:sha,pages:fullSources.map(s=>({...s,hasImage:true}))}]}})
 assert.equal(built.package.layouts.length,22)
 assert.deepEqual(built.coverageMap.pages.map(p=>p.pageNumber),fullSources.map(s=>s.pageNumber))
})

test('native fidelity scaling preserves fine labels instead of enlarging them on the displayed page',()=>{
 const raw=page(1,100);raw.elements.find(e=>e.kind==='caption').size=14
 const plans=acceptPageLayouts({pages:[raw]},[sources[0]])
 const result=buildPageLayouts({name:'type-fidelity',plans,inventory:{files:[{sha256:sha,pages:[{...sources[0],hasImage:true}]}]},preserveTypography:true})
 const label=result.prototypes[0].slots.find(s=>s.role==='text')
 assert(result.package.canvas.height>900)
 assert(label.style.fontSize>=22)
 assert(Math.abs(label.style.fontSize/result.package.canvas.height*1000-14)<.1)
})
