import {test} from 'node:test'
import assert from 'node:assert/strict'
import {formalDecisionPairSlots as slots,FORMAL_DECISION_PAIR,renderFormalDecisionParagraph} from '../src/layout-library/formal-decision-pair.mjs'
const theme={background:'#fbfaf7',ink:'#172a3d',bodySize:28}; const p={layout:'focus',archetypeId:FORMAL_DECISION_PAIR};
const page={presentation:p,paragraphs:[
 '新旧溪岸公共空间的衔接应优先走已掌握的村落活动界面，拟议组织按街巷既有功能选择停留点，不判断当前完整路径或既有开放状态。',
 '坝侧空间作为有条件的补充，实际投入使用以权限核定、管理范围和可安全进入为前提。通行证据不足时先保留备选。'
 ],points:[],evidenceIndexes:[0,2]}
test('aligns the two indexed claims and does not change a single source sentence',()=>{
 const before=structuredClone(page);const x=slots(page,theme,{top:172});
 assert.deepEqual(page,before);assert.deepEqual(x.map(i=>i.index),[0,1]);assert.deepEqual(x.map(i=>i.role),['claim','claim']);
 assert.equal(x[0].rect.y,x[1].rect.y);assert.equal(x[0].rect.h,x[1].rect.h);
 assert.ok(x[0].rect.x+x[0].rect.w<x[1].rect.x);assert.ok(x[1].rect.y+x[1].rect.h<=804/900);assert.ok(x[0].style.fontSize>=27);
})
for(const [name,patch,t] of [
 ['no explicit direction metadata',{presentation:{layout:'focus'}},theme],
 ['unverified evidence',{evidenceIndexes:[]},theme],
 ['graphic carries another claim',{diagram:{nodes:[]}},theme],
 ['multiple layout modes',{points:['重复标签']},theme],
 ['custom deck palette',{}, {...theme,background:'#eeeeee'}],
 ['overflow fallback',{paragraphs:['很长的郑重其事的判断。'.repeat(200),page.paragraphs[1]]},theme],
 ['shallow abstract copy',{paragraphs:['方向一','方向二']},theme]
])test('falls back before changing '+name,()=>assert.equal(slots({...page,...patch},t,{top:172}),null))

test('preview emphasis preserves the full source including the colon and escapes markup',()=>{
 const s='优先串联下游村域：保留现有街巷与邻里活动空间，权限与水质须独立复核。<b>'
 const esc=x=>x.replaceAll('<','&lt;').replaceAll('>','&gt;')
 const html=renderFormalDecisionParagraph(s,esc)
 assert.match(html,/^<strong>优先串联下游村域：<\/strong>/u)
 assert.equal(html.replaceAll(/<\/?strong>/g,''),esc(s))
})
test('no safe lead clause means no emphasis',()=>{
 for(const s of ['建议短句：内容太少','标题之外。主要策略：这是完整的陈述但不能模糊地被强调与单独拆分。','该段是没有前置冒号的段落。'])assert.equal(renderFormalDecisionParagraph(s,x=>x),s)
})
test('both paragraphs start at the same top edge',()=>{
 assert.deepEqual(slots(page,theme,{top:172}).map(x=>x.style.verticalAlign),['top','top'])
})
