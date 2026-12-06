import assert from 'node:assert/strict'
import test from 'node:test'
import { compositionSamplePages } from '../src/layout-library/composition-samples.mjs'
import { renderVisualDeck } from '../src/workflow-visual-view.mjs'
import { nativePackageFixture } from './fixtures/native-design-v3-fixture.mjs'

test('已冻结成果中只有 V3 装饰 SVG 时保留已确认页面', async () => {
  const pkg = await nativePackageFixture()
  const [page] = compositionSamplePages(pkg)
  // A published page contains verified real image bytes; palette placeholders are preview-only.
  const sharp=(await import('sharp')).default
  const pixels=await sharp({create:{width:4,height:4,channels:3,background:'#64808e'}}).png().toBuffer()
  page.nativeAssets={images:page.item.figures.map(f=>({materialId:f.materialId,dataUrl:'data:image/png;base64,'+pixels.toString('base64')}))}
  const paragraph = page.item.paragraphs[0]
  const deck = { projectName: '版式范围测试', version: 1, pages: [page] }
  const rendered = renderVisualDeck(deck)
  assert.match(rendered, /class="ln-native-prototype"[^>]+src="data:image\/svg\+xml/)
  assert.ok(rendered.includes('<p>' + paragraph + '</p>'))

  const frozen = rendered.replace('</body>', '<!-- frozen-delivery --></body>')
  assert.ok(renderVisualDeck({ ...deck, renderedHtml: frozen }) === frozen, '纯版式 SVG 不应使已冻结的成果失效')

  const oldBodyArt = rendered.replace(paragraph, '<svg><path/></svg>' + paragraph)
  assert.equal(renderVisualDeck({ ...deck, renderedHtml: oldBodyArt }), rendered)
  const oldBodySvgImage = rendered.replace(paragraph, '<img src="data:image/svg+xml,%3Csvg%3E">' + paragraph)
  assert.equal(renderVisualDeck({ ...deck, renderedHtml: oldBodySvgImage }), rendered)
})
