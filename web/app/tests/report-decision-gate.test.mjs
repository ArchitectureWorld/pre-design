import test from 'node:test'
import assert from 'node:assert/strict'
import { decisionIssues } from '../src/report-decision-gate.mjs'
const block=(id,paragraphs,points=[],extra={})=>({id,chapterId:id.split('-')[1],items:[{id:id+'-item-1',paragraphs,points,evidenceIndexes:[0]}],...extra})
const implementation=block('outline-10-1',['建议一期接待中心与1号码头、二期攀岩与旧场研学。'])
const conclusion=block('outline-11-1',['陆上试点可先独立运行，水上与过夜方向条件保留。'])
const permits=block('outline-11-2',['水上方向以岸线使用与通航核定、水库调度接口为启动前提，前提具备前维持保留。'])
const ref=(b,step,phase,when)=>({pageId:b.items[0].id,step,phase,when})
const ledger=(...claims)=>[{object:'1号码头',condition:'通航核定和水库调度接口得到确认',claims}]
test('冻结反例：分期页不能把结论页的待定水上节点直接排进启动清单',()=>{
 const detailed=block('outline-11-2',['1号码头在具备岸线使用和通航核定前暂缓启动。'])
 const issues=decisionIssues(ledger(ref(implementation,'build','一期','proposed'),ref(detailed,'build',null,'deferred')),[implementation,conclusion,detailed])
 assert.deepEqual(issues.map(i=>i.target),[implementation.items[0].id,detailed.items[0].id])
 assert.ok(issues.every(i=>i.category==='report-structure'))
})
test('预留与运营是不同动作：一期只预留不拦',()=>{
 const corrected=block('outline-10-1',['一期仅预留1号码头，不纳入一期建设与运营；核定后另行启动。'])
 const specific=block('outline-11-2',['1号码头以通航核定与水库调度确认作为运营前提，前提具备前维持保留。'])
 assert.deepEqual(decisionIssues(ledger(ref(corrected,'reserve','一期','proposed'),ref(specific,'operate',null,'conditional')),[corrected,conclusion,specific]),[])
})
test('经核定才在一期条件启动不等于无条件一期',()=>{
 const corrected=block('outline-10-1',['一期接待中心先行；如通航及调度核定通过后，一期再启动1号码头。'])
 assert.deepEqual(decisionIssues(ledger(ref(corrected,'operate','一期','conditional')),[corrected,permits]),[])
})
test('结构化决策抓住跨章同一对象同一动作的不同分期',()=>{
 const a=block('outline-07-1',['首期改造旧厂房。'])
 const b=block('outline-10-1',['二期改造旧厂房。'])
 const rows=[{object:'旧厂房',claims:[ref(a,'build','一期','proposed'),ref(b,'build','二期','proposed')]}]
 assert.deepEqual(decisionIssues(rows,[a,b]).map(i=>i.target),[a.items[0].id,b.items[0].id])
})
test('带条件必须写明条件，不可伪造页编号',()=>{
 const rows=[{object:'1号码头',claims:[ref(implementation,'build',null,'conditional'),{pageId:'不存在页',step:'operate',phase:null,when:'conditional'}]}]
 const issues=decisionIssues(rows,[implementation])
 assert.ok(issues.some(i=>i.target===implementation.items[0].id&&i.instruction.includes('条件')))
 assert.ok(issues.some(i=>i.target==='标题'&&i.instruction.includes('不存在页')))
})
test('备选情景、假设及内部页不作为推荐分期事实',()=>{
 const draft=block('outline-10-1',['备选方案：一期建设1号码头。'],[],{illustrative:true})
 const hidden=block('outline-10-2',['一期建设1号码头。'],[],{publication:'notes-only'})
 const story=block('outline-10-3',['历史一期建设1号码头。'])
 assert.deepEqual(decisionIssues(undefined,[draft,hidden,story,permits]),[])
})

for(const [name,object,step] of [['市政排水','东侧泵站','build'],['学校扩建','新教学楼','trial'],['商业改造','下沉商业区','operate']]){
 test(name+'：同一对象的同一动作不能同时排定与保留',()=>{
  const a=block('outline-09-1',[object+'先安排。'])
  const b=block('outline-10-1',[object+'仍待决定。'])
  const rows=[{object,claims:[ref(a,step,'一期','proposed'),ref(b,step,null,'deferred')]}]
  assert.equal(decisionIssues(rows,[a,b]).length,2)
  rows[0].claims[1]={...ref(b,step,'第1期','proposed')}
  assert.deepEqual(decisionIssues(rows,[a,b]),[])
 })
}
test('同一个工程名的不同动作可分期，同一个动作不可改变前置条件',()=>{
 const a=block('outline-09-1',['北侧教学楼试运行须取得消防验收。'])
 const b=block('outline-11-1',['北侧教学楼试运行须通过人员疏散演练。'])
 const rows=[{object:'北侧教学楼',claims:[
  {...ref(a,'trial','一期','conditional'),condition:'取得消防验收'},
  {...ref(b,'trial','一期','conditional'),condition:'通过人员疏散演练'}
 ]}]
 assert.equal(decisionIssues(rows,[a,b]).length,2)
 rows[0].claims[1].step='operate'
 assert.deepEqual(decisionIssues(rows,[a,b]),[])
})
test('只做合法性初筛，不虚构实施决策',()=>{
 const a=block('outline-11-1',['用地边界与权属暂未核定。'])
 assert.deepEqual(decisionIssues([],[a]),[])
})
