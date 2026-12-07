import test from 'node:test'
import a from 'node:assert/strict'
import {inventoryReframePlan as plan,applyInventoryReframe as apply} from '../src/stage-batched-editorial/inventory-reframe.mjs'
const issue={target:'outline-02-1-item-1',field:'表格内容',category:'汇报用语',statement:'原件'}
const original=()=>({blocks:[{id:'outline-02-1',internalNotes:['草稿限定'],items:[{
 title:'本轮可核的原件内容',paragraphs:['2021年建立的管理范围属历史口径。'],points:[],
 evidenceIndexes:[5],researchRefs:[{taskId:'outline-02-1',conclusionIndexes:[0]}],presentation:{layout:'table',note:'保留限制'},pageIntent:{visualPriority:'balanced'},
 table:{columns:['原件','本轮可核内容','使用限定'],rows:[['地区管理说明汇总台账','管理面积超过200米长的岸段','2021年记录，不作为项目边界'],['周边用地信息对照清单','四周岸线','坐标待核']]},
 },{title:'邻页应完全保留'}]}]})
const lookup=()=>[{kind:'fact',text:'2021年记载岸段长逾200米，未验证当前项目范围。'}]
const good={title:'岸段条件与项目范围',paragraphs:['2021年记载的管理岸段长度超过200米。','管理范围与项目用地范围是不同概念，项目边界尚未确定。']}
test('preserves archive, evidence, other pages and exact historic values while replacing an internal inventory',()=>{
 const doc=original(),out=apply(plan(doc,issue,lookup),good),b=out.blocks[0],page=b.items[0]
 a.ok(!page.table);a.deepEqual(page.evidenceIndexes,[5]);a.deepEqual(page.researchRefs,doc.blocks[0].items[0].researchRefs)
 a.deepEqual(b.items[1],doc.blocks[0].items[1]);a.deepEqual(JSON.parse(b.internalNotes[1].split('：').slice(1).join('：')).table,doc.blocks[0].items[0].table)
 a.deepEqual(page.paragraphs,good.paragraphs)
})
test('rejects headers only, new/absent numeric facts, unauthorized scope and real photos',()=>{
 for(const bad of [{...good,paragraphs:['2021年岸段尚待核实。','项目边界待定。']},{...good,title:'资料清单'}, {...good,paragraphs:['2021年有300米岸段。','项目边界待定。']}, {...good,table:{}}])
  a.throws(()=>apply(plan(original(),issue,lookup),bad),{code:'SOURCE_ONLY_EDITORIAL'})
 const d=original();d.blocks[0].items[0].figure={materialId:'real-photo'}
 a.throws(()=>plan(d,issue,lookup),{code:'SOURCE_ONLY_EDITORIAL'})
})
