import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {applyReportRecovery,prepareReportRecovery} from '../src/report-recovery.mjs'
import {applyWebsiteFigureRepair,planWebsiteFigureRepair} from '../src/presentation-repair.mjs'
import {bindExistingVisualAnchors,pageVisualIssue} from '../src/presentation-page-policy.mjs'

test('从已完成的阶段稿定位资料、章首与图片问题，合并只修改这些字段的模型答复',()=>{
 const url='https://www.example.gov.cn/report',text='可核验的连续原文说明水库有既有管理范围。'
 const source={url,title:'公告',publisher:'水务部门',publishedDate:'2026-01-01',scope:'水库',quote:'模型误写的引文',summary:'公告内容',status:'在用',topic:'site'}
 const document={reportTitle:'水库前期策划',reportSubtitle:'空间策略',editorial:{subtitle:'空间策略',chapters:[{id:'01',heading:'场地',lead:'不一致的核心判断'}]},
  externalSources:[source],blocks:[{id:'outline-01-1',heading:'场地基础',sectionText:'现状水库',sectionEvidenceIndexes:[0],missingData:['具体边界'],
   internalNotes:['等实测'],items:[{paragraphs:['水库既有管理范围是本轮的保护条件'],points:['保留水库'],illustrations:[{caption:'水库沿岸空间',textAnchor:'过长的锚点'.repeat(20)}]}]}]}
 const receipts=[{url,text,contentHash:createHash('sha256').update(text).digest('hex')}]
 const plan=prepareReportRecovery(JSON.stringify(document),receipts)
 assert.equal(plan.sources.length,1)
 assert.equal(plan.sections.length,1)
 const model={sections:[{id:'outline-01-1',publication:'publishable'}],leads:[{id:'01',paragraphs:['水库既有管理范围是本轮的保护条件']}],
  anchors:[{id:'outline-01-1:0:0',anchor:'水库'}],sources:[{field:'externalSources',index:0,quote:text,summary:'水库有既有管理范围'}]}
 assert.throws(()=>applyReportRecovery(plan,JSON.stringify({...model,sections:[]})),/覆盖/)
 const repaired=JSON.parse(applyReportRecovery(plan,JSON.stringify(model)))
 assert.equal(repaired.reportSubtitle,undefined)
 assert.deepEqual(repaired.blocks[0].internalNotes,['等实测','具体边界'])
 assert.equal(repaired.blocks[0].items[0].illustrations[0].textAnchor,'水库')
 assert.equal(repaired.externalSources[0].quote,text)
 assert.equal(repaired.editorial.chapters[0].lead,repaired.blocks[0].items[0].paragraphs[0])
})
test('图片补救按页面编号定位，保留同节其他页面和文字',()=>{
 const figure={source:'web',publicationUrl:'https://example.gov.cn/case',imageUrl:'https://example.gov.cn/old.jpg',evidenceExcerpt:'图片来自实际项目的公开页面。',caption:'入口空间'}
 const document={blocks:[{id:'outline-05-1',items:[{title:'项目背景',figures:[figure]},{title:'实际使用',figures:[figure]}]}]}
 const id='outline-05-1-item-1',plan=planWebsiteFigureRepair(JSON.stringify(document),[{target:id,figureIndex:0}])
 assert.equal(plan.pages[0].title,'项目背景')
 const next={...figure,imageUrl:'https://example.gov.cn/new.jpg'}
 assert.throws(()=>applyWebsiteFigureRepair(plan,JSON.stringify({figures:[{id:'outline-05-1-item-2',index:0,figure:next}]})),/范围/)
 const updated=JSON.parse(applyWebsiteFigureRepair(plan,JSON.stringify({figures:[{id,index:0,figure:next}]})))
 assert.deepEqual(updated.blocks[0].items,[{title:'项目背景',figures:[next]},document.blocks[0].items[1]])
})
test('可从已有正文和图注绑定真实共用对象，正文和图像保持原样',()=>{
 const item={title:'村落慢行系统',paragraphs:['湖滨步道连接村落入口。'],points:[],
  illustrations:[{id:'walk',caption:'湖滨步道与村落',textAnchor:'村落入口',prompt:'湖滨步道连接村落入口，使用自然光。'}],
  presentation:{layout:'image-left'}}
 assert.ok(pageVisualIssue(item))
 const linked=bindExistingVisualAnchors(item)
 assert.equal(pageVisualIssue(linked),null)
 assert.equal(linked.illustrations[0].caption,item.illustrations[0].caption)
 assert.equal(linked.illustrations[0].prompt,item.illustrations[0].prompt)
 assert.deepEqual(linked.paragraphs,item.paragraphs)
 assert.equal(item.illustrations[0].textAnchor,'村落入口')
})
