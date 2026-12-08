import test from 'node:test'
import a from 'node:assert/strict'
import {decisionRoadmap,decisionRoadmapMarkup} from '../src/layout-library/decision-roadmap.mjs'
const columns=['阶段','核心动作','启动前提','暂缓/转向条件']
const rows=[['场地核查','复核入口条件','取得现场记录','线位不清则按现状保留'],['试运行','开放预约导览','管理单位同意','不同意则不开启'],['有条件扩展','增加周末场次','交通和安全核验通过','条件不足维持前一阶段']]
const table={columns,rows}
test('renders every cell once in given order with explicit gates, but adds no schedule dates',()=>{
 const data=decisionRoadmap(table)
 a.deepEqual(data,{columns,rows});const html=decisionRoadmapMarkup(table)
 a.match(html,/data-decision-roadmap="conditional-not-calendar"/)
 for(const row of rows)for(const cell of row)a.equal(html.split(cell).length,2)
 a.ok(html.indexOf('场地核查')<html.indexOf('试运行')&&html.indexOf('试运行')<html.indexOf('有条件扩展'))
 a.doesNotMatch(html,/20\d{2}年/)
})
test('rejects plain inventory, missing gate, duplicate phases and merges; escapes every cell',()=>{
 for(const t of [{columns:['年份','事件','数据','来源'],rows},{columns,rows:rows.map(r=>r.slice(0,3))},
  {columns,rows:[rows[0],rows[0],rows[1]]},{columns,rows,merges:[{}]}])a.equal(decisionRoadmap(t),null)
 const t={columns,rows:structuredClone(rows)};t.rows[0][1]='<未核>&待试'
 a.match(decisionRoadmapMarkup(t),/&lt;未核&gt;&amp;待试/)
})

import {chronologyPreview,chronologyOnly} from '../src/chronology-preview.mjs'
test('explicit roadmap mode changes one bound renderer marker, never report data or neighboring page',()=>{
 const id='page-two',item={table,pageIntent:{relationship:'sequence'}};
 const page={id,item,nativeLayout:{platformStructuredDefault:true}},prior={id:'page-one',item:{title:'不改'}};
 const binding={revision:0,draftId:null},draft={id:'draft'},source={id:'preview',draftId:draft.id,reviewPreview:true,layoutBindingRevision:0,pages:[prior,page]}
 const digest=JSON.stringify,opts={sourceVisualId:source.id,pageId:id,bindingRevision:0,expectedItemDigest:digest(item)}
 a.equal(chronologyPreview(source,draft,binding,opts,digest),null)
 const pages=chronologyPreview(source,draft,binding,{...opts,kind:'decision-roadmap'},digest)
 a.ok(chronologyOnly(source.pages,pages,id,digest));a.equal(pages[1].chronologySequenceVersion,2);a.deepEqual(pages[1].item,item);a.equal(pages[0],prior)
 a.equal(chronologyOnly(source.pages,[{...prior,changed:true},pages[1]],id,digest),false)
 a.equal(chronologyPreview(source,draft,binding,{...opts,expectedItemDigest:'changed',kind:'decision-roadmap'},digest),null)
})
