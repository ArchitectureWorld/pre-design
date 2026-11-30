import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {detectReferencePanels,compareReferencePanels} from '../src/layout-library/reference-signature-panels.mjs'

test('independent source pixels catch an absent light plate on top of an image',async()=>{
 const svg='<svg width="320" height="180" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="180" fill="#424e56"/><rect x="14" y="58" width="155" height="72" fill="#fefefe"/></svg>'
 const img=await sharp(Buffer.from(svg)).png().toBuffer()
 const evidence=await detectReferencePanels(img)
 assert(evidence.some(p=>p.color==='#fefefe'))
 const canvas={width:320,height:180},base='<svg width="320" height="180" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="320" height="180" fill="#424e56"/></svg>'
 const old=compareReferencePanels(evidence,{prototypeSvg:base},canvas)
 assert(old.missing.some(p=>p.color==='#fefefe'))
 const next=compareReferencePanels(evidence,{prototypeSvg:base,colorPanels:[{rect:{x:14/320,y:58/180,w:155/320,h:72/180},color:'#fefefe',layer:2}]},canvas)
 assert(!next.missing.some(p=>p.color==='#fefefe'))
})

test('a designed overlay survives native compilation and remains above the photo layer',async()=>{
 const {acceptPageLayouts,buildPageLayouts}=await import('../src/layout-library/reference-page-layouts.mjs')
 const {samplePages}=await import('../src/layout-library/validation.mjs')
 const {renderNativePage}=await import('../src/layout-library/render.mjs')
 const source={fileSha256:'a'.repeat(64),pageNumber:1,hasImage:true,extractedFacts:[{property:'canvas',value:{width:1600,height:900}}]}
 const plans=acceptPageLayouts({pages:[{imageIndex:1,background:'#777777',ink:'#252525',elements:[
  {kind:'image',rect:[0,0,1,1]},
  {kind:'panel',rect:[0,.32,.55,.48],color:'#ffffff',placement:'over-image'},
  {kind:'title',rect:[.1,.40,.32,.1],size:48,backdrop:'#ffffff'},
 ]}]},[source])
 const result=buildPageLayouts({name:'overlay',plans,inventory:{files:[{sha256:source.fileSha256,pages:[source]}]}})
 const layout=result.package.layouts[0],overlay=layout.colorPanels[0]
 assert(overlay.layer>layout.slots.find(s=>s.role==='image').layer)
 assert(overlay.layer<=layout.slots.find(s=>s.role==='title').layer)
 const html=renderNativePage(samplePages(result.package)[0])
 assert.match(html,/background:#ffffff;z-index:2/)
})

test('verified plates replace broad photo guesses and keep editable copy transparent',async()=>{
 const {retainMeasuredSurfaces}=await import('../src/layout-library/reference-signature-panels.mjs')
 const source={background:'#ffffff',elements:[{kind:'image',rect:[0,0,1,1]},
  {kind:'panel',rect:[0,0,.44,1],color:'#171818'},{kind:'title',rect:[.05,.20,.42,.25],size:62}]}
 const proposed={...source,elements:source.elements.map(el=>el.kind==='title'?{...el,rect:[.05,.20,.33,.25],size:43}:el)}
 const measured={rect:[0,.27,.54,.58],color:'#fefefe'}
 const result=retainMeasuredSurfaces(proposed,source,[measured])
 assert.deepEqual(result.elements.filter(el=>el.kind==='panel'),[{kind:'panel',...measured,placement:'over-image'}])
 assert.deepEqual(result.elements.find(el=>el.kind==='title'),source.elements.at(-1))
})

test('high contrast glyph separation and thin rules come from source pixels',async()=>{
 const {sourceTextOptics}=await import('../src/layout-library/reference-text-optics.mjs')
 const bars=Array.from({length:9},(_,i)=>`<rect x="${21+i*19}" y="20" width="15" height="19"/>`).join('')
 const fixture=await sharp(Buffer.from(`<svg width="330" height="210"><rect width="330" height="210" fill="#fff"/><g fill="#111">${bars}</g><rect x="80" y="90" width="1" height="96" fill="#777"/></svg>`)).png().toBuffer()
 const optics=await sourceTextOptics(fixture,{ink:'#111111',elements:[{kind:'title',rect:[.03,.055,.65,.19],size:120}]})
 assert(optics.text[1].tracking>0)
 assert.equal(optics.text[1].samples,8)
 assert(optics.rules.some(r=>Math.abs(r.rect[0]-80/330)<.003&&r.rect[3]>.4))
})
