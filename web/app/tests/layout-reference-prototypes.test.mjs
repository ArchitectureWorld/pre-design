import test from 'node:test'
import assert from 'node:assert/strict'
import {compositionPackage,compositionPage} from './fixtures/composition.mjs'
import {createPackage,resolvePage} from '../src/layout-library/contract.mjs'
import {samplePages} from '../src/layout-library/validation.mjs'
import {renderNativePage} from '../src/layout-library/render.mjs'

test('代表页保留多图和表格容量，试排图片用参考主辅色而非嵌入图像',()=>{
 const pkg=compositionPackage()
 pkg.designProfile.rules=[{id:'sample-palette',property:'media-palette',value:{dominant:'#544c47',supporting:'#83958d'},provenance:'user',evidenceIds:['evidence-1']}]
 const [short,page]=samplePages(pkg)
 assert.equal(page.item.figures.length,2);assert.equal(page.item.points.length,4)
 assert.equal(page.item.table.rows.length,3)
 assert.match(page.item.figures[0].caption,/合成/)
 assert(page.item.title.length>12)
 const html=renderNativePage(page)
 assert.equal((html.match(/data-image-placeholder/g)??[]).length,2)
 assert.match(html,/background-color:#544c47/)
 assert.match(html,/background-color:#83958d/)
 assert.doesNotMatch(html,/<img |data:image\/|<svg/)
 assert.deepEqual(short.previewFigureColors,page.previewFigureColors)
})

test('旧版试排沿用主题色块，实际成果仍使用项目图片',()=>{
 const sample=samplePages(createPackage()).find(p=>p.nativeLayout.layout.kind==='image-left')
 assert.match(renderNativePage(sample),/data-image-placeholder/)
 const page=compositionPage()
 page.nativeLayout=resolvePage({page,globalPackage:compositionPackage()})
 assert.equal((renderNativePage(page).match(/<img /g)??[]).length,2)
 assert.doesNotMatch(renderNativePage({...page,finalVisual:true,previewFigureColors:['#123456']}),/data-image-placeholder/)
})

test('palette placeholders contrast with the current page even when the set cover uses a dark theme',async()=>{
 const {previewFigurePalette}=await import('../src/layout-library/media-style.mjs')
 const theme={background:'#232323',accent:'#ffffff',muted:'#ffffff',ink:'#ffffff'}
 const layout={id:'ref-page-2',prototypeSvg:'<svg width="1600" height="900"><rect fill="#ffffff" height="900" width="1600" x="0" y="0"/></svg>'}
 const colors=previewFigurePalette({theme,layout,canvas:{width:1600,height:900}},4)
 assert.equal(colors.length,4)
 assert(colors.every(color=>color!=='#ffffff'))
})
