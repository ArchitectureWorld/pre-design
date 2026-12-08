import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {approvedQualificationScope} from '../src/historical-qualification-scope.mjs'
import {qualifyWriterPlan,applyQualifiedFields,splitOneRejectedField,recoverQualifiedArchive} from '../src/repair-writer.mjs'
import {proveQualifiedRefresh,qualifiedRefreshPages,preservesQualifiedPages} from '../src/qualified-refresh.mjs'
import {openQualifiedWriter} from '../src/qualified-inputs.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function caseStudy(){
 const project={id:'p',owner_id:'owner'}
 const evidence=[{kind:'content',materialId:'m',locator:'物理6页',pages:[6],quote:'基准年为2021年。'},
  {kind:'content',materialId:'m',locator:'物理8页',pages:[8],quote:'两处当时未接入。'}]
 const item={id:'item',paragraphs:['仍有2处未接入。'],table:{rows:[['问题','2处未接入']]},evidenceIndexes:[1]}
 const b={id:'b',sectionText:'2处未接入。',body:'2处未接入。',sectionEvidenceIndexes:[1],evidenceIndexes:[1],items:[item]}
 const original={id:'draft-1',version:1,inputHash:'frozen',outlineVersion:2,sourceOnlyResearchJobId:'upstream',research:{reviewStatus:'approved'},clientReport:{title:'报告'},evidence,blocks:[b,{id:'untouched',items:[]}]}
 const bare={finding:{taskId:'b',conclusions:[{kind:'fact',text:'以2021年基准，两处未接入。',assumptions:[],evidenceIndexes:[0,1]}]},evidence}
 const target={draftId:original.id,reviewJobId:'audit',visualId:'v',pageId:'page-1',blockId:'b',itemId:'item',candidateHash:digest(bare),targets:[['sectionText',b.sectionText],['paragraphs.0',item.paragraphs[0]],['table.rows.0.1',item.table.rows[0][1]]].map(([path,previous])=>({path,previous,conclusions:[0],requiredPeriod:'2021年'}))}
 const visual={id:'v',draftId:original.id,reviewPreview:true,evidence,layoutBindingRevision:7,pages:[{id:'page-1',blockId:'b',itemId:'item',nativeLayout:{},item},{id:'page-2',itemId:'untouched-item',nativeLayout:{}}]}
 const row={task_id:'b',job_status:'completed',state:'approved',selection:{draftId:original.id,blockIds:['b']},project_source_only:true,input_hash:'frozen',outline_version:2,candidate:{...bare,candidateHash:digest(bare)},independent:{modelDecision:'pass',decision:'pass',issues:[]}}
 const choice={...target,projectId:'p',ownerId:'owner'},proof={projectId:'p',ownerId:'owner',draftId:original.id,taskId:'b',completed:true,approved:true,reviewPass:true,candidate:row.candidate}
 const scope=approvedQualificationScope({draft:{...original,projectId:'p',ownerId:'owner'},proof,choice})
 const plan=qualifyWriterPlan({draft:original,scope,evidence,targets:target.targets})
 const response={changes:target.targets.map(t=>({path:t.path,text:'2021年基准记载2处未接入，现状待核。'}))}
 const revised={...applyQualifiedFields(original,plan,JSON.stringify(response)),id:'draft-2',version:2,sourceDraftId:original.id}
 const getQuery=finished=>async (sql,args)=>{
  if(sql.includes('FROM workflow_drafts')) {const doc=finished&&!args[1]?revised:original; return [{id:doc.id,job_id:'write',document:doc}]}
  if(sql.includes('FROM workflow_visuals'))return [{id:visual.id,draft_id:visual.draftId,document:visual}]
  return [row]
 }
 return {project,original,visual,row,plan,target,response,revised,getQuery}
}
test('audit-bound qualification retains the entire signed draft except exactly three selected fields and their original basis',async()=>{
 const x=caseStudy()
 const accepted=await openQualifiedWriter({query:x.getQuery(false),project:x.project,target:x.target,digest})
 assert.deepEqual(accepted.plan,x.plan)
 const after=await openQualifiedWriter({query:x.getQuery(true),project:x.project,target:x.target,digest,completedDraftId:x.revised.id})
 assert.deepEqual(after.plan,x.plan)
 const proof=proveQualifiedRefresh({current:x.revised,original:x.original,plan:x.plan,target:x.target,originalSource:'upstream'})
 const request={sourceVisualId:'v',pageId:'page-1',bindingRevision:7,expectedItemDigest:digest(x.visual.pages[0].item)}
 const pages=qualifiedRefreshPages(x.visual,x.revised,{revision:7,draftId:null},request,proof,digest)
 assert.equal(pages[1],x.visual.pages[1])
 assert.equal(pages[0].item.table.rows[0][1],'2021年基准记载2处未接入，现状待核。')
 assert.ok(preservesQualifiedPages(x.visual,pages,proof))
 assert.equal(qualifiedRefreshPages(x.visual,x.revised,{revision:8,draftId:null},request,proof,digest),null)
 pages[1]={...pages[1],nativeLayout:{different:true}};assert.equal(preservesQualifiedPages(x.visual,pages,proof),false)
})
test('research substitution, caption loss, different date and new quantity are declined',()=>{
 const x=caseStudy()
 for(const changed of [{...x.revised,research:{...x.revised.research,rewritten:true}},structuredClone(x.revised)]){
   if(changed.research===x.revised.research||!changed.research.rewritten)changed.blocks[0].items[0].table.rows.push(['new'])
   assert.equal(proveQualifiedRefresh({current:changed,original:x.original,plan:x.plan,target:x.target,originalSource:'upstream'}),null)
 }
 for(const text of ['2023年基准记载2处未接入。','2021年基准记载2户未接入。','2021年2处未接入。']){
  const response=structuredClone(x.response);response.changes[2].text=text
  assert.throws(()=>applyQualifiedFields(x.original,x.plan,JSON.stringify(response)),/不保存/u)
 }
})
test('candidate tampering and stale/current-head substitution cannot open a write',async()=>{
 const x=caseStudy();x.row.candidate.finding.conclusions[0].text+='未核实内容。'
 assert.equal(await openQualifiedWriter({query:x.getQuery(false),project:x.project,target:x.target,digest}),null)
 assert.equal(await openQualifiedWriter({query:x.getQuery(true),project:x.project,target:x.target,digest}),null)
})

test('reuses only the two valid archived fields and can limit a follow-up to one rejected field',()=>{
 const x=caseStudy(),response=structuredClone(x.response)
 for(const c of response.changes)c.text=c.text.replace('2021年基准','2021年现状基准年')
 response.changes[0].text+='2处又重复了一次。'
 const scope=splitOneRejectedField(x.original,x.plan,JSON.stringify(response))
 assert.equal(scope.rejected.path,'sectionText')
 assert.deepEqual(scope.admitted.map(a=>a.path),['paragraphs.0','table.rows.0.1'])
 response.changes[1].text+='3户无来源。'
 assert.equal(splitOneRejectedField(x.original,x.plan,JSON.stringify(response)),null)
})

test('replays both signed replies with no model and preserves the attested current uncertainty',()=>{
 const x=caseStudy(),first=structuredClone(x.response)
 first.changes[0].text+='又重复2处。'
 const isolated={changes:[{path:'sectionText',text:'2021年记载、现状待核的2处未接入，等待实测。'}]}
 const next=recoverQualifiedArchive(x.original,x.plan,JSON.stringify(first),JSON.stringify(isolated))
 assert.equal(next.blocks[0].sectionText,isolated.changes[0].text)
 assert.equal(next.blocks[0].items[0].table.rows[0][1],first.changes[2].text)
 isolated.changes[0].text='2021年记载、目前仍有2处未接入。'
 assert.equal(recoverQualifiedArchive(x.original,x.plan,JSON.stringify(first),JSON.stringify(isolated)),null)
})


test('normalizes only the source-description wrapper for the certified period and retains uncertainty',()=>{
 const x=caseStudy(),first=structuredClone(x.response)
 first.changes[0].text+='重复2处。'
 first.changes[1].text='2处未接入为2021年现状基准年资料记载的现实问题（设施是否建成待核）。'
 const second=JSON.stringify({changes:[{path:'sectionText',text:'2021年记载、现状待核的2处未接入。'}]})
 const next=recoverQualifiedArchive(x.original,x.plan,JSON.stringify(first),second)
 assert.equal(next.blocks[0].items[0].paragraphs[0],'2处未接入为2021年基准记录的问题（设施是否建成待核）。')
})
