import assert from 'node:assert/strict'
import test from 'node:test'
import {planPresentationRepair,applyPresentationRepair,planPresentationAnchorRepair,applyPresentationAnchorRepair} from '../src/presentation-repair.mjs'
import {pageVisualIssue,visualAnchorIssues} from '../src/presentation-page-policy.mjs'

test('只准返修校验退回的小范围，原有来源与其余页保留',()=>{
 const body={reportTitle:'场地与服务',researchFindings:[{taskId:'outline-01-1',conclusions:[{evidenceIndexes:[0]}]},{taskId:'outline-02-1',conclusions:[{evidenceIndexes:[2]}]}],blocks:[
  {id:'outline-01-1',heading:'周边道路',items:[{title:'主要衔接方向'}]},
  {id:'outline-02-1',heading:'滨水服务',items:[{title:'亲水界面'}]},
 ]}
 const returned=[{target:'outline-02-1-item-1',category:'page-visual',instruction:'配图主题须对应正文'}]
 const plan=planPresentationRepair(JSON.stringify(body),returned)
 assert.deepEqual(plan.blockIds,['outline-02-1'])
 assert.equal(plan.title,false)
 assert.deepEqual(plan.researchFindings,[body.researchFindings[1]])
 const result=JSON.parse(applyPresentationRepair(plan,JSON.stringify({blocks:[{id:'outline-02-1',heading:'滨水活动'}]})))
 assert.deepEqual(result.blocks[0],body.blocks[0])
 assert.deepEqual(result.researchFindings,body.researchFindings)
 assert.equal(result.blocks[1].heading,'滨水活动')
 assert.throws(()=>applyPresentationRepair(plan,JSON.stringify({blocks:[body.blocks[0]]})),/返修范围/)
 assert.throws(()=>applyPresentationRepair(plan,JSON.stringify({blocks:[],researchFindings:[]})),/返修范围/)
})

test('图文关联返修只接受指定的字段，保留图注、正文、原证据及其它页面',()=>{
 const id='outline-01-1-item-1'
 const page={title:'粮仓与共巷',paragraphs:['粮仓运货经过共巷。'],points:['原有仓储用途保留'],evidenceIndexes:[1],
  illustrations:[{id:'lane',caption:'粮仓与共巷',textAnchor:'粮仓与共巷',prompt:'共巷内的粮仓入口'}],
  presentation:{visualAnchor:'粮仓与共巷',note:'依据现场原件'}
 }
 const report={externalSources:[{url:'https://publication.example/'}],blocks:[{id:'outline-01-1',items:[page]},{id:'outline-01-2',items:[]}]}
 const feedback=[{target:id,category:'page-visual',instruction:pageVisualIssue(page)}]
 assert.equal(feedback[0].instruction,visualAnchorIssues.figureBody)
 const plan=()=>planPresentationAnchorRepair(JSON.stringify(report),feedback)
 assert.equal(plan().entries[0].data.textAnchors[0].caption,'粮仓与共巷')
 const link={id,visualAnchor:'粮仓',textAnchors:['粮仓']}
 for(const invalid of [{...link,paragraphs:['改正文']},{...link,id:'outline-01-2-item-1'},{...link,textAnchors:[]}]){
  assert.throws(()=>applyPresentationAnchorRepair(plan(),JSON.stringify({pages:[invalid]})),/只能改动/)
 }
 const updated=JSON.parse(applyPresentationAnchorRepair(plan(),JSON.stringify({pages:[link]})))
 const fixed=updated.blocks[0].items[0]
 assert.equal(pageVisualIssue(fixed),null)
 assert.deepEqual(updated.externalSources,report.externalSources)
 assert.deepEqual(updated.blocks[1],report.blocks[1])
 assert.deepEqual(fixed,{...page,presentation:{...page.presentation,visualAnchor:'粮仓'},
  illustrations:[{...page.illustrations[0],textAnchor:'粮仓'}]})
})

test('补写政策衍生节只交接对应已审研究卡',()=>{
 const id='outline-01-3'
 const plan=planPresentationRepair(JSON.stringify({blocks:[{id,items:[]}]}),[{target:id,field:'正文'}],{
  reviewed:{findings:[{taskId:'outline-01-1',answer:'政策边界'},{taskId:'outline-02-1',answer:'区位'}],targets:[{id,sourceTaskId:'outline-01-1'}]}})
 assert.deepEqual(plan.researchFindings.map(row=>row.answer),['政策边界'])
})
test('长稿优先修尚未处理的节，每个退回节都有自己的返修机会',()=>{
 const blocks=Array.from({length:15},(_,i)=>({id:'section-'+i,items:[]})),feedback=blocks.map(b=>({target:b.id,field:'正文'}))
 const attempts=new Map()
 for(let offset=0;offset<blocks.length;offset+=3){
  const plan=planPresentationRepair(JSON.stringify({blocks}),feedback,{allowPartial:true,attempts})
  assert.deepEqual(plan.blockIds,blocks.slice(offset,offset+3).map(b=>b.id))
  for(const id of plan.blockIds)attempts.set(id,1)
 }
})
test('案例专项返修可同步调整覆盖维度，保留其他章节与整稿标题',async()=>{
 const {planCaseCoverageRepair,applyCaseCoverageRepair}=await import('../src/presentation-repair.mjs')
 const a={id:'outline-05-1',items:[{title:'竞品比较'}]},b={id:'outline-05-2',items:[{title:'案例分析'}]},other={id:'outline-01-1',items:[]}
 const source={reportTitle:'原报告',editorial:{subtitle:'原副标题',caseCoverage:[]},blocks:[other,a,b]}
 const plan=planCaseCoverageRepair(JSON.stringify(source),[{field:'案例展开',target:'outline-05-1-item-1'}])
 const caseCoverage=[{name:'湖区案例',dimensions:[{aspect:'context',evidenceIndexes:[1]}]}]
 const repaired=JSON.parse(applyCaseCoverageRepair(plan,JSON.stringify({caseCoverage,blocks:[a,b]})))
 assert.deepEqual(repaired.editorial,{...source.editorial,caseCoverage})
 assert.deepEqual(repaired.blocks[0],other)
 assert.throws(()=>applyCaseCoverageRepair(plan,JSON.stringify({blocks:[a,b,other],caseCoverage})))
})
test('案例页选取核对过的原图与章首原句，保留其它正文及页',async()=>{
 const {applyCaseMediaChoices}=await import('../src/presentation-repair.mjs')
 const original={blocks:[{id:'outline-05-1',items:[{title:'茶园空间',paragraphs:['茶园步道通向村口。'],points:['茶园步道'],presentation:{layout:'points'}},{title:'下一页'}]}]}
 const source={index:1,publicationUrl:'https://example.gov.cn/case',imageUrl:'https://example.gov.cn/a.jpg',evidenceExcerpt:'已核验的案例原文。'}
 const plan={source:original,entries:[{id:'outline-05-1-item-1',blockId:'outline-05-1',position:0,lead:'茶园步道串联村口。',needsMedia:true}],options:[source]}
 const result=JSON.parse(applyCaseMediaChoices(plan,JSON.stringify({pages:[{id:plan.entries[0].id,visualAnchor:'茶园步道',photos:[{option:0,textAnchor:'茶园步道',caption:'茶园步道沿坡展开'}]}]})))
 assert.deepEqual(result.blocks[0].items[0].paragraphs,[plan.entries[0].lead,...original.blocks[0].items[0].paragraphs])
 assert.equal(result.blocks[0].items[0].figures[0].evidenceExcerpt,source.evidenceExcerpt);assert.deepEqual(result.blocks[0].items[1],original.blocks[0].items[1])
 assert.throws(()=>applyCaseMediaChoices(plan,JSON.stringify({pages:[{id:plan.entries[0].id,photos:[{option:9,caption:'虚构',textAnchor:'茶园步道'}]}]})))
})
