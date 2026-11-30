import assert from 'node:assert/strict'
import test from 'node:test'
import {composeReportPage,reportTheme} from '../src/layout-library/report-layout.mjs'
test('图表与照片并存的密集页可重排，表格保持整栏高度且照片与文字均有独立位置',()=>{
 const item={title:'场地条件与方案应对',paragraphs:['项目条件。'.repeat(15),'方案内容。'.repeat(14)],points:['边界条件','建筑条件','实施条件','管护职责'],
 table:{columns:['载体','需要','行动'],rows:Array.from({length:7},()=>['载体','建设和安全条件','实施内容'])}}
 const plan=composeReportPage(item,reportTheme,1,{forceStacked:true})
 assert.ok(plan);assert.deepEqual(new Set(plan.slots.map(s=>s.role)),new Set(['title','claim','body','table','image','source']))
 const table=plan.slots.find(s=>s.role==='table').rect,photo=plan.slots.find(s=>s.role==='image').rect
 assert.ok(table.h>.6&&photo.x+photo.w<=table.x)
})
