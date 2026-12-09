import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compileFieldPatch,applyFieldPatch} from './field-patch.mjs'

const source={editorial:{title:'unchanged'},blocks:[
{id:'outline-01-4',sectionText:'old',sectionEvidenceIndexes:[1],items:[{title:'original',table:{columns:['field','setting'],rows:[['a','old']]}}]},
{id:'outline-03-2',sectionText:'already reviewed',items:[{title:'option',evidenceIndexes:[8]}]}
]}
const plan={source,headerKeys:[],ids:['outline-01-4'],issues:[
{target:'outline-01-4',field:'节正文',category:'汇报用语'},
{target:'outline-01-4-item-1',field:'表格内容',category:'调研安排',statement:'old',tableCell:{area:'body',row:1,column:2}}
]}
test('patch alters only the addressed section text and exact table cell',()=>{
 const p=compileFieldPatch(plan),out=applyFieldPatch(p,JSON.stringify({edits:[{slot:'s1',value:'clear body'},{slot:'s2',value:'clear cell'}]}))
 const expected=structuredClone(source)
 expected.blocks[0].sectionText='clear body'
 expected.blocks[0].items[0].table.rows[0][1]='clear cell'
 assert.deepEqual(JSON.parse(out),expected)
 assert.equal(source.blocks[0].sectionText,'old')
})
test('reject extra sections, slot duplication, omission, empty strings, and unauthorized publication mode',()=>{
 const p=compileFieldPatch(plan),s={slot:'s1',value:'clear body'},t={slot:'s2',value:'clear cell'}
 for(const x of [{edits:[s,t],blocks:[]},{edits:[s,s]},{edits:[s]},{edits:[s,{...t,value:'  '}]},{edits:[s,t,{slot:'s3',value:'wrong'}]},{edits:[s,{...t,publication:'notes-only'}]}])
   assert.throws(()=>applyFieldPatch(p,JSON.stringify(x)))
})
test('reject unresolved targets and stale original cell reference',()=>{
 assert.throws(()=>compileFieldPatch({...plan,issues:[{...plan.issues[1],statement:'wrong'}]}))
 assert.throws(()=>compileFieldPatch({...plan,issues:[{...plan.issues[1],target:'outline-03-2-item-1'}]}))
 assert.throws(()=>compileFieldPatch({...plan,issues:[{...plan.issues[1],tableCell:undefined}]}))
})

test('retry authorization binds a single exact prior shape failure to current scope',async()=>{
 const {authorizeFieldRetry}=await import('./field-patch.mjs')
 const policy={revision:162},body={ownerId:'owner',repairSourceDraftJobId:'writer',approvedSourceJobId:'research',baseRevision:0,baseDraftId:'draft',inputFingerprint:'input',outlineVersion:4,outlineInputHash:'outline'}
 const job={id:'repair',owner_id:'owner',saved:false,status:'failed',error:'局部汇报修订超出已退回位置，已停止且未改动原稿。',policy_snapshot:policy,payload:{...body,allowStageDraft:true,projectSourceOnly:true,researchContinuationVersion:1}}
 assert.equal(authorizeFieldRetry([job],{...body,stageFieldRetryOf:'repair'},policy),true)
 for(const j of [{...job,status:'completed'},{...job,policy_snapshot:{revision:163}},{...job,payload:{...job.payload,baseDraftId:'another'}},{...job,payload:{...job.payload,stageFieldRetryOf:'other'}}])
  assert.equal(authorizeFieldRetry([j],{...body,stageFieldRetryOf:'repair'},policy),false)
 assert.equal(authorizeFieldRetry([job,{...job,id:'duplicated'}],{...body,stageFieldRetryOf:'repair'},policy),false)
})

test('protected quantities cannot change units, magnitude or disappear',()=>{
 const rooted=structuredClone(plan)
 rooted.source.blocks[0].sectionText='治理预算为10万元；面积为12.5 m²，记载时点为2020年。'
 const p=compileFieldPatch(rooted)
 const attempt=value=>JSON.stringify({edits:[{slot:'s1',value},{slot:'s2',value:'clear cell'}]})
 assert.doesNotThrow(()=>applyFieldPatch(p,attempt('2020年记载面积12.5 m²，治理预算10万元。')))
 for(const x of ['2020年记载面积12.5 m²，治理预算10亿元。','2020年记载面积12.5 km²，治理预算10万元。','2020年记载面积12.5 m²。','2021年记载面积12.5 m²，治理预算10万元。'])
   assert.throws(()=>applyFieldPatch(p,attempt(x)))
})
