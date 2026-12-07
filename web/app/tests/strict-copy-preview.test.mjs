import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {deriveStrictCopyPreview as derive,rebindStrictCopyPages as rebind,preservesStrictCopyPreview as exactly} from '../src/strict-copy-preview.mjs'
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
const scope='f'.repeat(64),p=uuid(1),old=uuid(2),next=uuid(3),root=uuid(4),writer=uuid(5),baseWriter=uuid(6),visual=uuid(7)
const oldItem={id:'b-item-1',title:'Before',paragraphs:['Before'],points:['Confirmed'],table:{columns:['A','B'],rows:[['5','Unknown']]},presentation:{layout:'table'},evidenceIndexes:[0]}
const newItem={...oldItem,title:'After',paragraphs:['Updated wording']}
const row={projectId:p,jobKind:'workflow',jobStatus:'completed'}
const basic={formatVersion:2,outlineVersion:3,inputHash:scope,evidence:[{type:'original'}]}
const prior={...row,id:old,version:2,jobId:baseWriter,document:{...basic,id:old,version:2,jobId:baseWriter,sourceOnlyResearchJobId:root,research:{jobId:root,reviewStatus:'approved',findings:[{f:'F'}]},blocks:[{id:'b',items:[oldItem]},{id:'c',items:[]} ]}}
const current={...row,id:next,version:3,jobId:writer,payload:{baseDraftId:old,copyOnlyRevision:true,blockId:'b',itemId:oldItem.id,outlineInputHash:scope,outlineVersion:3},result:{workflowDraftId:next},document:{...basic,id:next,version:3,jobId:writer,sourceDraftId:old,changedBlockId:'b',changedItemId:oldItem.id,research:{...prior.document.research,writingOnlyRevision:true},blocks:[{id:'b',items:[newItem]},{id:'c',items:[]} ]}}
const research={id:root,projectId:p,kind:'workflow',status:'completed',payload:{sectionResearchOnly:true,projectSourceOnly:true}}
const frozen={projectId:p,taskInstructionSourceId:'job:'+writer,snapshotHash:scope,inputHash:scope}
const seed={projectId:p,prior,current,research,frozen}
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const page={id:'v1',item:oldItem,itemId:oldItem.id,blockId:'b',nativeLayout:{schemaVersion:'test'},nativeAssets:{images:[{sha:'fixture'}]}}
const second={...page,id:'v2',itemId:'b-item-2'}
const source={id:visual,draftId:old,reviewPreview:true,layoutBindingRevision:0,evidence:basic.evidence,pages:[page,second]}
const options={sourceVisualId:visual,pageId:page.id,bindingRevision:0,expectedItemDigest:digest(page.item)}
test('source-only provenance is carried in a read-only grant; only two copy fields change',()=>{
 const proof=derive(seed)
 assert.equal(proof.researchJobId,root)
 const pages=rebind({source,draft:current.document,proof:proof.copyOnlyProof,options,digest})
 assert.ok(exactly(source,pages,proof.copyOnlyProof,options))
 assert.equal(pages[1],second);assert.equal(pages[0].nativeAssets,page.nativeAssets)
})
for(const [name,change] of [
 ['different source project',s=>s.research.projectId=uuid(9)],
 ['substituted source-only research',s=>s.current.document.sourceOnlyResearchJobId=uuid(9)],
 ['missing original source-only research',s=>{delete s.prior.document.sourceOnlyResearchJobId}],
 ['wrong frozen job',s=>s.frozen.taskInstructionSourceId='job:'+uuid(9)],
 ['external research',s=>s.research.payload.publicResearch=true],
 ['new assertion of approval',s=>s.current.document.blocks[0].items[0].paragraphs=['Planning permission is approved.']],
 ['changed evidence',s=>s.current.document.evidence.push({new:'value'})],
 ['one altered table cell',s=>s.current.document.blocks[0].items[0].table.rows[0][0]=0],
 ['one unrelated block',s=>s.current.document.blocks[1].title='Changed'],
 ['added internal notes',s=>s.current.document.blocks[0].internalNotes=['Changed']],
 ['stale or alternate job',s=>s.current.result.workflowDraftId=uuid(8)],
 ['unapproved research',s=>s.current.document.research.reviewStatus='pending']
])test('fails closed for '+name,()=>{const x=JSON.parse(JSON.stringify(seed));change(x);assert.equal(derive(x),null)})
test('fails on stale render, selection or binding and ambiguous multipage target',()=>{
 const proof=derive(seed).copyOnlyProof
 const invoke=(s,o)=>rebind({source:s,draft:current.document,proof,options:o,digest})
 assert.equal(invoke({...source,reviewPreview:false},options),null)
 assert.equal(invoke({...source,layoutBindingRevision:2},options),null)
 assert.equal(invoke(source,{...options,expectedItemDigest:scope}),null)
 assert.equal(invoke({...source,pages:[page,{...page,id:'continued'}]},options),null)
})
test('new layout or collateral page changes are disallowed',()=>{
 const proof=derive(seed).copyOnlyProof
 const pages=rebind({source,draft:current.document,proof,options,digest})
 assert.equal(exactly(source,[{...pages[0],layout:'unset'},pages[1]],proof,options),false)
 assert.equal(exactly(source,[pages[0],{...pages[1],number:42}],proof,options),false)
})

test('verified partial copy refresh retains the same two scope sets, source and partial status',()=>{
 const s=structuredClone(seed)
 Object.assign(s.research,{status:'partial'});s.research.payload.researchContinuationVersion=1
 const continued={researchContinuationVersion:1,completion:'partial',deferredTasks:[{taskId:'pending'}],sourceVersions:[{taskId:'known',candidateHash:scope}]}
 for(const r of [s.current,s.prior]){r.jobStatus='partial';Object.assign(r.document.research,continued)}
 const grant=derive(s)
 assert.equal(grant?.researchJobId,root)
 const updated=rebind({source,draft:s.current.document,proof:grant.copyOnlyProof,options,digest})
 assert.ok(exactly(source,updated,grant.copyOnlyProof,options))
 assert.equal(updated[1],second)
 for(const mutate of [
  x=>{x.current.jobStatus='completed'},x=>{x.current.document.research.completion='completed'},
  x=>{x.current.document.research.deferredTasks=[]},x=>{x.prior.document.research.sourceVersions=[{taskId:'different'}]},
  x=>{delete x.research.payload.researchContinuationVersion},
 ]){const x=structuredClone(s);mutate(x);assert.equal(derive(x),null)}
})
