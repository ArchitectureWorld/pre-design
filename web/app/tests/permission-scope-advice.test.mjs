import test from 'node:test'
import assert from 'node:assert/strict'
import {evidenceBoundaryHints} from '../src/evidence-boundary.mjs'
const material=quote=>({kind:'content',quote})
const permit='不依赖旅游许可'
const source=[material('按治理目标加强跨区监测，治理经费由有关部门组织。'),material('施工活动需依法开展方案审查。')]
const candidate=t=>({answer:t,conclusions:[{kind:'proposal',text:t,evidenceIndexes:[1,0]}]})
const scan=(t,s=source)=>evidenceBoundaryHints(candidate(t),s).filter(x=>x.reason==='activity-scope-is-not-permission')
test('call out exact permission assertion in both visible answer and proposal, with local citations',()=>{
 const hits=scan('治理类方向与保护目标同向、受约束最小、不依赖旅游许可，建议优先核实。')
 assert.deepEqual(hits.map(x=>[x.target,x.original,x.evidenceIndexes]),[['finding.conclusions[0]',permit,[1,0]],['finding.answer',permit,[1,0]]])
 assert.match(hits[0].reviewQuestion,/主体.*时点/)
})
test('activity definition, checking a permission or a pure proposed condition need no alert',()=>{
 for(const t of ['治理方案不以开展旅游经营为前提，主管部门与适用手续待核。','目前不能认定无需办理旅游经营许可。','仅在主管部门书面认定可免办相关审批时，才按该口径深化。','不用占地也不对外开展旅游活动。','如果今后允许建设，游客容量需另行核实。'])
  assert.deepEqual(scan(t),[],t)
})
test('advice is not an automatic denial, even if an excerpt contains same permit wording or has different subject/date',()=>{
 for(const q of ['2019年注：临时展览无需办理旅游经营许可。','主管机关确认筹备协调项目免于该项审批。本条仅对2025年村集体有效。']){
  const hits=scan('本区未来的常设经营项目无需办理旅游经营许可。',[material(q),...source])
  assert.ok(hits.length)
  assert.match(hits[0].reviewQuestion,/一致.*通过/)
 }
})

test('answer uses a unique matching conclusion, not unrelated early citations',()=>{
 const x=candidate('治理方案不依赖旅游许可。')
 x.conclusions.unshift({kind:'fact',text:'已有历史资料。',evidenceIndexes:[2]})
 const h=evidenceBoundaryHints(x,[...source,material('无关历史记录')]).filter(r=>r.reason==='activity-scope-is-not-permission')
 assert.deepEqual(h.map(r=>r.evidenceIndexes),[[1,0],[1,0]])
 x.conclusions.push({...x.conclusions[1],evidenceIndexes:[2]})
 const y=evidenceBoundaryHints(x,[...source,material('不同前提的记录')]).find(r=>r.target==='finding.answer'&&r.reason==='activity-scope-is-not-permission')
 assert.deepEqual(y.evidenceIndexes,[])
})
