import test from 'node:test'
import assert from 'node:assert/strict'
import {preparePhotoOnlyPreview,applyPhotoOnlyPreview,photoOnlyRenderPreservesContent} from '../src/source-only-photo-preview-proof.mjs'
import {resolveSourcePhotoReview,runSourcePhotoReview} from '../src/source-only-photo-preview-job.mjs'
import {sourcePhotoPinnedInputs} from '../src/source-only-photo-preview-inputs.mjs'
const id=n=>'e8221326-e03b-4b7e-8a69-2fcd2321692'+n
const hash='a'.repeat(64),task='outline-01-1',targetPageId='visual-page-outline-01-1-item-2'
const item={title:'入口界面',paragraphs:['现有入口与步行街相接。'],points:['现有入口保留。'],evidenceIndexes:[1],
  pageIntent:{relationship:'overview',purpose:'说明已核实的位置关系',visualPriority:'text'},presentation:{layout:'focus',note:'仅反映可见实物。'}}
function fixture(){
 const draft={id:id(1),formatVersion:2,sourceOnlyResearchJobId:id(2),inputHash:hash,blocks:[{id:task,items:[{title:'上一页'},structuredClone(item)]}]}
 const visual={id:id(3),draftId:id(1),reviewPreview:true,layoutBindingRevision:0,pages:[
   {id:'other',item:{title:'上一页'}},{id:targetPageId,itemId:task+'-item-2',blockId:task,finalVisual:true,item:structuredClone(item)}]}
 const input={projectId:id(4),draft,visual,binding:{revision:0,draftId:null},targetPageId,asset:{projectId:id(4),materialId:id(5),
    contentStatus:'metadata-only',sha256:hash,bytes:32,width:4,height:8},approvedTaskIds:new Set([task])}
 const prepare=()=>preparePhotoOnlyPreview(input)
 const plan=prepare()
 const receipt={id:id(6),kind:'source-photo-review',status:'completed',projectId:id(4),scopeHash:plan.scopeHash,
    inputAsset:plan.bindingProof.exactAsset,response:JSON.stringify({outcome:'depicts-page-object',
      pageKey:plan.plan.pages[0].pageKey,materialId:id(5),assetHash:hash,anchor:'现有入口',observed:'照片显示现有入口与路面。'})}
 return {input,plan,prepare,receipt}
}
test('pins one exact, nonfirst, approved page without touching any saved page or copy',()=>{
 const {input,plan,receipt}=fixture(), original=structuredClone(input.visual), result=applyPhotoOnlyPreview(plan,receipt)
 assert.equal(result.targetPageId,targetPageId)
 assert.equal(result.item.figure.caption,'现有入口')
 for(const key of ['title','paragraphs','points','evidenceIndexes'])assert.deepEqual(result.item[key],item[key])
 assert.deepEqual(input.visual,original)
})
test('stable over DB JSON object key reordering, but page order drives the proof',()=>{
 const {input,plan,prepare}=fixture()
 input.visual.pages[1].item=Object.fromEntries(Object.entries(input.visual.pages[1].item).reverse())
 assert.equal(prepare().scopeHash,plan.scopeHash)
 input.visual.pages.reverse()
 assert.notEqual(prepare().scopeHash,plan.scopeHash)
})
test('no pairing for stale, unapproved, customized, foreign-asset or later localized inputs',()=>{
 for(const mutate of [x=>x.visual.stale=true,x=>x.approvedTaskIds.clear(),x=>x.binding.local={abc:'def'},
   x=>x.asset.projectId=id(9),x=>x.visual.pages[1].item.paragraphs=['已经改稿。'],x=>x.draft.formatVersion=1,
   x=>x.visual.pages[0].item.figure={materialId:id(5)},x=>x.asset.bytes=0,x=>x.visual.pages.push(x.visual.pages[1])]){
   const f=fixture();mutate(f.input);assert.equal(f.prepare(),null)
 }
})
test('cannot reuse completed review after a different visual, original extent, or evidence version',()=>{
 for(const mutate of [x=>x.visual.id=id(7),x=>x.asset.bytes=33,x=>x.asset.width+=1,x=>{x.draft.blocks[0].items[1].evidenceIndexes=[2];x.visual.pages[1].item.evidenceIndexes=[2]}]){
   const f=fixture();mutate(f.input);assert.equal(applyPhotoOnlyPreview(f.prepare(),f.receipt),null)
 }
})
test('nonterminal and malformed worker outcomes do not create a renderable patch',()=>{
 const {plan,receipt}=fixture()
 for(const delta of [{status:'running'},{kind:'layout-reference'},{inputAsset:{id:id(5)}},
   {projectId:id(9)},{response:'invalid'},{response:'{"outcome":"not-relevant"}'}]){
   assert.equal(applyPhotoOnlyPreview(plan,{...receipt,...delta}),null)
 }
})
test('before persistence, only the selected page may differ and its asset must retain exact project provenance',()=>{
 const {input,plan,receipt}=fixture()
 const change=applyPhotoOnlyPreview(plan,receipt)
 const previousPages=input.visual.pages, nextPages=structuredClone(previousPages)
 const next=nextPages[1]
 next.item=change.item
 next.nativeLayout={archetypeId:'scene-half'}
 next.nativeAssets={images:[{source:'project',materialId:id(5),sourceHash:hash,
   provenance:{source:'project',materialId:id(5),sourceHash:hash}}]}
 const validates=()=>photoOnlyRenderPreservesContent({previousPages,nextPages,change,bindingProof:plan.bindingProof})
 assert.equal(validates(),true)
 nextPages[0].item.title='意外改动'
 assert.equal(validates(),false)
 nextPages[0]=structuredClone(previousPages[0])
 next.hierarchyNumber='错误编号'
 assert.equal(validates(),false)
 delete next.hierarchyNumber
 next.nativeAssets.images[0].provenance.materialId=id(9)
 assert.equal(validates(),false)
})
async function jobFixture(){
 const f=fixture()
 f.input.draft.research={jobId:id(2),reviewStatus:'approved'}
 const target={projectId:id(4),draftId:id(1),visualId:id(3),pageId:targetPageId,materialId:id(5)}
 const readPinnedInputs=async()=>f.input
 const resolved=await resolveSourcePhotoReview(target,readPinnedInputs)
 const job={id:id(6),kind:'source-photo-review',status:'running',projectId:id(4),requestId:resolved.requestId,policySnapshot:{revision:162},
  payload:{target,scopeHash:resolved.scopeHash,contractVersion:1}}
 let claimed=false, calls=0, receipt=null
 const deps={readPinnedInputs,readVerifiedImage:async()=>({image:'fixture only'}),claimAttempt:async()=>{
   if(claimed)return false;claimed=true;return true
 },runVision:async input=>{
   calls++
   assert.equal(input.modelRole,'vision')
   assert.equal(input.images.length,1)
   assert.deepEqual(input.policy,job.policySnapshot)
   return {response:f.receipt.response}
 },finishAttempt:async data=>{receipt=data.receipt;return true}}
 return {...f,job,deps,calls:()=>calls,receipt:()=>receipt}
}
test('one stable reservation grants one vision call under concurrent duplicate execution',async()=>{
 const f=await jobFixture(), pair=await Promise.allSettled([runSourcePhotoReview(f.job,f.deps),runSourcePhotoReview(f.job,f.deps)])
 assert.equal(pair.filter(x=>x.status==='fulfilled').length,1)
 assert.equal(pair.find(x=>x.status==='rejected').reason.code,'PHOTO_ATTEMPT_ALREADY_CLAIMED')
 assert.equal(f.calls(),1)
 assert.equal(f.receipt().scopeHash,f.job.payload.scopeHash)
 assert.equal(pair.find(x=>x.status==='fulfilled').value.status,'matched')
})
test('changed scope after source IO never invokes native DSH',async()=>{
 const f=await jobFixture()
 f.deps.readVerifiedImage=async()=>{f.input.asset.sha256='b'.repeat(64);return {}}
 await assert.rejects(runSourcePhotoReview(f.job,f.deps),{code:'PHOTO_SCOPE_CHANGED'})
 assert.equal(f.calls(),0)
 assert.equal(f.receipt(),null)
})
test('indeterminate worker outcome consumes the attempt and never replays paid calls',async()=>{
 const f=await jobFixture(), existing=f.deps.runVision
 f.deps.runVision=async input=>{await existing(input);throw Error('worker connection lost')}
 await assert.rejects(runSourcePhotoReview(f.job,f.deps),/worker connection lost/)
 await assert.rejects(runSourcePhotoReview(f.job,f.deps),{code:'PHOTO_ATTEMPT_ALREADY_CLAIMED'})
 assert.equal(f.calls(),1)
 assert.equal(f.receipt(),null)
})
test('changed draft during review cannot be saved, nor may a saved but unapproved draft reach the worker',async()=>{
 const f=await jobFixture(), base=f.deps.runVision
 f.deps.runVision=async args=>{const result=await base(args);f.input.draft.stale=true;return result}
 await assert.rejects(runSourcePhotoReview(f.job,f.deps),{code:'PHOTO_SCOPE_CHANGED'})
 assert.equal(f.receipt(),null)
 f.input.draft.stale=false
 f.input.draft.research.reviewStatus='unreviewed'
 const result=await resolveSourcePhotoReview(f.job.payload.target,async()=>f.input)
 assert.equal(result,null)
})
test('input adapter requires server-approved chapter, current dossier and same-project image metadata',async()=>{
 const f=await jobFixture(), target=f.job.payload.target
 f.input.draft.research={jobId:id(2),reviewStatus:'approved',researchContinuationVersion:1,
  findings:[{taskId:task,conclusions:[{evidenceIndexes:[1]}]}]}
 f.input.draft.jobId=id(8)
 f.input.draft.outlineVersion=2
 let reviewed=true,filesPresent=true,dossierCurrent=true,checks=[]
 const db={query:async(sql,args)=>{
  if(sql.startsWith('SELECT task.task_id')){
   assert.deepEqual(args,[id(2),id(4),'owner',2,task])
   return {rows:reviewed?[{task_id:task}]:[]}
  }
  assert.deepEqual(args,[id(4),id(5)])
  return {rows:filesPresent?[{id:id(5),sha256:hash,bytes:'32',image:{format:'jpeg',width:4,height:8}}]:[]}
 }}
 const read=sourcePhotoPinnedInputs({p:{id:id(4),owner_id:'owner'},db,
   workflows:{current:async()=>({current:f.input.draft,visuals:{current:f.input.visual}})},
   layoutLibrary:{bindings:async()=>f.input.binding},
   dossierStore:{assertLayoutSourceCurrent:async(_,id)=>{checks.push(id);if(!dossierCurrent)throw Error('dossier changed')}}})
 const valid=await read(target)
 assert.deepEqual(checks,[id(2),id(8)])
 assert.equal(valid.asset.bytes,32)
 assert.equal(valid.approvedTaskIds.has(task),true)
 assert.equal(await read({...target,projectId:id(9)}),null)
 reviewed=false;assert.equal(await read(target),null);reviewed=true
 filesPresent=false;assert.equal(await read(target),null);filesPresent=true
 dossierCurrent=false;await assert.rejects(read(target),/dossier changed/)
})
