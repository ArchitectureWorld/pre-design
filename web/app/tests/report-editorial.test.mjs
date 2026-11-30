import assert from 'node:assert/strict'
import test from 'node:test'
import {caseStudyIssues,editorialIssues} from '../src/report-editorial.mjs'
import {planPresentationRepair,applyPresentationRepair} from '../src/presentation-repair.mjs'

const firstPhoto={materialId:'7a54ca5f-a63a-4c21-a4e9-8aec53279f7d',caption:'公园入口'}
const secondPhoto={materialId:'539a3b36-0024-423c-91c2-9415460cf02d',caption:'广场活动'}
const page=(index,aspect,photo)=>({
 id:'outline-05-1-item-'+index,caseStudy:{name:'滨河公园',aspect},evidenceIndexes:[0],figures:photo?[photo]:[],
})
const benchmark=[{kind:'official_public',topic:'benchmark'}]
const chapter=items=>[{id:'outline-05-1',chapterId:'05',items}]
test('每个实名案例必须有至少两个有独立意义的页面及不同真实配图',()=>{
 assert.deepEqual(caseStudyIssues(chapter([page(1,'context',firstPhoto),page(2,'experience',secondPhoto)]),benchmark),[])
 assert(caseStudyIssues(chapter([page(1,'context',firstPhoto)]),benchmark).some(x=>x.instruction.includes('至少两页')))
 assert(caseStudyIssues(chapter([page(1,'context',firstPhoto),page(2,'context',secondPhoto)]),benchmark).some(x=>x.instruction.includes('至少两页')))
 assert(caseStudyIssues(chapter([page(1,'context',firstPhoto),page(2,'experience',firstPhoto)]),benchmark).some(x=>x.instruction.includes('两张独立')))
 assert(caseStudyIssues(chapter([page(1,'context',firstPhoto),{...page(2,'experience'),illustrations:[{id:'scene'}]}]),benchmark).some(x=>x.instruction.includes('真实图片')))
 assert(caseStudyIssues(chapter([page(1,'context',firstPhoto),page(2,'experience',secondPhoto)]),[{kind:'inventory'}]).some(x=>x.instruction.includes('实际读取')))
 assert.deepEqual(caseStudyIssues([{chapterId:'05',publication:'notes-only',items:[]}],[]),[])
})

test('目录顺序和实际核对一致，章首结论落在可查看的正文',()=>{
 const lead='主街入口与水岸步道形成接续。',flow=['03','05']
 const editorial={subtitle:'步行与活动组织',chapters:[
  {id:'03',heading:'沿主街进入河岸',lead},{id:'05',heading:'滨水案例的可借鉴条件',lead},
 ]}
 const blocks=flow.map(id=>({chapterId:id,items:[{id:'outline-'+id+'-1-item-1',paragraphs:[lead]}]}))
 assert.deepEqual(editorialIssues(editorial,flow,blocks),[])
 assert.equal(editorialIssues(editorial,flow.toReversed(),blocks)[0].target,'标题')
 const proseHeading={...editorial,chapters:editorial.chapters.map(chapter=>({...chapter,heading:lead}))}
 assert(editorialIssues(proseHeading,flow,blocks).some(issue=>issue.instruction.includes('章节主题短语')))
 const source={blocks:[{id:'outline-03-1'}],reportTitle:'滨河公共空间'}
 const plan=planPresentationRepair(JSON.stringify(source),editorialIssues(undefined,flow,blocks))
 assert(plan.editorial)
 assert.deepEqual(JSON.parse(applyPresentationRepair(plan,JSON.stringify({blocks:[],editorial}))),{...source,editorial})
})

test('案例达到两页后仍须展开有实际依据的运营与成效，薄资料不按固定页数填充',()=>{
 const existing=[page(1,'context',firstPhoto),page(2,'experience',secondPhoto)]
 const dimensions=['context','experience','operations','outcomes'].map(aspect=>({aspect,evidenceIndexes:[0]}))
 const editorial={caseCoverage:[{name:'滨河公园',dimensions}]}
 const missing=caseStudyIssues(chapter(existing),benchmark,editorial)
 assert.equal(missing.length,2)
 assert.match(missing[0].instruction,/operations/)
 assert.match(missing[1].instruction,/outcomes/)
 assert.deepEqual(caseStudyIssues(chapter([...existing,page(3,'operations'),page(4,'outcomes')]),benchmark,editorial),[])
 assert.deepEqual(caseStudyIssues(chapter(existing),benchmark,{caseCoverage:[{name:'滨河公园',dimensions:dimensions.slice(0,2)}]}),[])
 const missingIdentity=caseStudyIssues(chapter(existing.map(item=>({...item,caseStudy:undefined}))),benchmark,editorial)
 assert.equal(missingIdentity.length,1)
 assert.match(missingIdentity[0].instruction,/给案例「滨河公园」已有的专页补齐 caseStudy 字段/)
 assert.match(missingIdentity[0].instruction,/context、experience、operations、outcomes/)
 assert(caseStudyIssues(chapter(existing),benchmark,{caseCoverage:[{name:'新案例',dimensions}]}).length>0)
})
