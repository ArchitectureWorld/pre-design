import test from 'node:test'
import a from 'node:assert/strict'
import {marketInventoryScope} from '../src/report-editorial.mjs'
const scope='依据前两章服务对象及候选定位，界定竞品与案例的三层检索范围（直接影响/客源重叠/同类参照）及筛选标准（相同或可替代需求，案例至少两个可核的共同点）'
const evidence='登记待采集竞品/案例清单与证据要求（规模、功能、价格、客群、运营、实际效果与失败教训），本轮不以外部结论替代'
const plan=(...titles)=>({tasks:titles.map((title,i)=>({id:'outline-05-'+(i+1),chapterId:'05',title,sectionBinding:{basis:'chapter_default'}}))})
const get=(titles,...opts)=>marketInventoryScope(plan(...titles),...opts)
test('source-only screening boundary and pending evidence, no false named-case requirement',()=>a.deepEqual([...get([scope,evidence],{sourceOnly:true})],['outline-05-1','outline-05-2']))
test('same titles do not broaden public research or a mixed case plan',()=>{
 a.equal(get([scope,evidence]),null);
 for(const title of ['逐案分析滨河公园运营及成效',scope+'；并判断真实案例适用性',evidence+'；输出案例分析',scope.replace('同类参照','逐案分析'),evidence.replace('待采集','已采集'),evidence.replace('不以外部结论替代','以外部结论替代')]){
  a.equal(get([scope,title],{sourceOnly:true}),null,title)
 }
})
import {caseStudyIssues} from '../src/report-editorial.mjs'
test('source-only chapter still requires traceable premises and refuses external or invented illustrations',()=>{
 const researchPlan=plan(scope,evidence),opts={researchPlan,sourceOnly:true}
 const sources=[{kind:'content',materialId:'material-1',quote:'服务对象与交通现状'}]
 const baseItem={id:'outline-05-1-item-1',evidenceIndexes:[0]}
 const blocks=item=>[{id:'outline-05-1',chapterId:'05',items:[item]}]
 a.deepEqual(caseStudyIssues(blocks(baseItem),sources,undefined,opts),[])
 a.equal(caseStudyIssues(blocks(baseItem),[],undefined,opts)[0].field,'设施盘点')
 a.equal(caseStudyIssues(blocks({...baseItem,illustrations:[{id:'fake'}]}),sources,undefined,opts)[0].field,'设施盘点')
 a.equal(caseStudyIssues(blocks({...baseItem,figures:[{source:'web'}]}),sources,undefined,opts)[0].field,'设施盘点')
 a.ok(caseStudyIssues(blocks({...baseItem,caseStudy:{name:'同类公园',aspect:'context'}}),sources,undefined,opts).some(i=>i.instruction.includes('两页')))
})
