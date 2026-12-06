import test from 'node:test'
import assert from 'node:assert/strict'
import {pageVisualIssue,bindExistingVisualAnchors} from '../src/presentation-page-policy.mjs'
import {publicCopyIssue} from '../src/workflow-public-copy.mjs'

// Synthetic values exercise the publishing contract; they are not project evidence.
const comparison=()=>({
 title:'三个方案的建设成本比较',paragraphs:['甲方案的建设成本最低。'],points:[],
 chart:{type:'bar',title:'建设成本',unit:'万元',categories:['甲方案','乙方案','丙方案'],series:[{name:'建设成本',values:[10,15,20]}]},
 presentation:{layout:'table',note:'以同一数值轴展示三项成本。',visualAnchor:'建设成本'},
})

test('a grounded single-series comparison chart can be the page visual without a decorative image',()=>{
 assert.equal(pageVisualIssue(comparison()),null)
 const line=comparison();line.chart={type:'line',title:'客流变化',categories:['首月','次月'],series:[{name:'客流',values:[0,0]}]}
 line.title='客流变化';line.paragraphs=['两期客流均为零。'];line.presentation.visualAnchor='客流'
 assert.equal(pageVisualIssue(line),null)
})

test('counting a chart as visual still requires renderable values and a matching subject',()=>{
 for(const chart of [
  {...comparison().chart,categories:['甲方案']},
  {...comparison().chart,series:[]},
  {...comparison().chart,series:[{name:'建设成本',values:[10,15]}]},
  {...comparison().chart,series:[{name:'建设成本',values:[10,NaN,20]}]},
  {...comparison().chart,type:'unrenderable'},
 ])assert.match(pageVisualIssue({...comparison(),chart}),/配图/)
 const unrelated=comparison();unrelated.presentation.visualAnchor='南侧入口';unrelated.paragraphs.push('南侧入口保持现状。')
 assert.match(pageVisualIssue(unrelated),/相关/)
})

test('existing chart subjects participate in anchor repair without changing any chart data',()=>{
 const item=comparison();delete item.presentation.visualAnchor
 const repaired=bindExistingVisualAnchors(item)
 assert.equal(pageVisualIssue(repaired),null)
 assert.deepEqual(repaired.chart,item.chart)
 assert.deepEqual(repaired.paragraphs,item.paragraphs)
 assert.equal(item.presentation.visualAnchor,undefined)
})

test('project explanations and substantive uncertainty remain valid public prose',()=>{
 for(const text of [
  '地形高差解释了南北入口的步行可达性差异。',
  '东侧地块权属尚待确认，首期建设范围限于已确权地块。',
  '既有建筑的结构承载能力尚未核实，新增荷载须以检测结果为依据。',
  '北侧入口的开放时间仍待确认，暂不计入全天可达路径。',
  '项目红线尚待确定，停车容量暂按两个已核实地块分别测算。',
  '实施边界仍待明确，首期建设限于已确权用地。',
 ])assert.equal(publicCopyIssue(text),null,text)
})

test('producer instructions and input-role labels remain blocked after contextual wording fixes',()=>{
 for(const text of [
  '请在本页插入建设成本图表。',
  '制作说明：解释这张图的配色。',
  '请用户确认地块权属。',
  '下一步需要核实地块权属资料。',
  '待确认：东侧地块权属。',
  '研究范围待确定，下一轮继续收集材料。',
  '现状航拍',
 ])assert.ok(publicCopyIssue(text),text)
})

test('explicit text-led pages can publish substantive prose without decorative media',()=>{
 const item={title:'首期开放范围',paragraphs:['首期开放范围限于已确权地块。'],points:[],pageIntent:{relationship:'explanation',visualPriority:'text'},presentation:{layout:'focus',note:'连续说明适用范围。'}}
 assert.equal(pageVisualIssue(item),null)
 const legacy=structuredClone(item);delete legacy.pageIntent
 assert.match(pageVisualIssue(legacy),/配图/,'archived content without a page intent retains its existing contract')
 assert.match(pageVisualIssue({...item,paragraphs:[]}),/配图/,'a title alone is not substantive body content')
 assert.match(pageVisualIssue({...item,paragraphs:['  ']}),/配图/)
 assert.match(pageVisualIssue({...item,pageRole:'transition'}),/配图/)
})

test('text priority cannot bypass the visual requirements of declared charts or relationship graphics',()=>{
 const item={...comparison(),pageIntent:{visualPriority:'text'}}
 item.presentation.visualAnchor='无关主题';item.paragraphs.push('无关主题只在正文出现。')
 assert.match(pageVisualIssue(item),/相关/)
 const diagram={title:'交通路线',nodes:[{id:'east',label:'东侧入口'},{id:'west',label:'西侧出口'}],edges:[{from:'east',to:'west'}]}
 assert.match(pageVisualIssue({...item,chart:undefined,diagram}),/相关/)
 assert.match(pageVisualIssue({...item,chart:undefined,figure:{materialId:'fixture',caption:'北侧场地'}}),/相关/)
})
