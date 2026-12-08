import a from 'node:assert/strict'
import test from 'node:test'
import {measureHtml} from '../src/layout-library/validation.mjs'
import {decisionRoadmapMarkup,decisionRoadmapCss} from '../src/layout-library/decision-roadmap.mjs'
const shape=decisionRoadmapMarkup({columns:['阶段','核心动作','启动前提','暂缓/转向条件'],
 rows:[['核查','保留入口','图纸齐全','缺资料不改变现状'],['试运行','开展导览','管理单位同意','不具备条件不开始'],['条件扩大','增加场次','复核安全','条件不符则不扩大']]})
const html=(s)=>'<html><head><style>'+decisionRoadmapCss+'</style></head><body><article data-native-page="p"><div class="ln-table">'+s+'</div></article></body></html>'
const checks=html=>measureHtml(html,{requiredVisualPageIds:['p']})
test('rendered gated roadmap is recognized; blank, missing or hidden conditions fail browser QA',async()=>{
 a.deepEqual((await checks(html(shape))).issues,[])
 for(const fake of [shape.replace('<dd>图纸齐全</dd>','<dd></dd>'),shape.replace('<dd>图纸齐全</dd>','<dd style="opacity:0">图纸齐全</dd>'),shape.replace('<h4>核查</h4>',''),shape.replace('conditional-not-calendar','anything')]){
  a.deepEqual((await checks(html(fake))).issues,[{pageId:'p',code:'page-visual-missing'}])
 }
})
