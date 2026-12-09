import test from 'node:test'
import a from 'node:assert/strict'
import {recognizeStageSuccessor} from '../src/dossier/stage-successor-scope.mjs'
function sample(){
 const publication={id:'vnew',version:10,draft_id:'dnew',preview:'true',document:{id:'vnew',version:10,draftId:'dnew',
  sourceVisualId:'vold',reviewPreview:true,pageCount:40,renderedHtml:'verified html'.repeat(10),renderedHtmlHash:'a'.repeat(64),
  researchScope:{completion:'partial',approvedTaskCount:2,deferredTaskCount:1}}}
 const stage={id:'dnew',baseDraftId:'dold',approvedTaskCount:2,deferredTaskCount:1}
 const old={id:'vold',version:9,draft_id:'dold',preview:'true'}
 const receipt={id:'vnew',version:10,draftId:'dnew',status:'partial',reviewPreview:true,pageCount:40}
 return {publication,stage,old,receipt,checkedStage:true,htmlMatches:true}
}
test('exact first stage preview retains previous editorial scope',()=>a.equal(recognizeStageSuccessor(sample()),true))
for(const [name,mut] of Object.entries({
 'already has an intervening visual':x=>x.old.version--,
 'unrecognized digest':x=>x.htmlMatches=false,
 'new stages cannot hide deferred research':x=>x.publication.document.researchScope.deferredTaskCount=0,
 'missing official receipt':x=>x.receipt=undefined,
 'hard mismatch between HTML and approved stage':x=>x.stage.approvedTaskCount++,
 'cross-boundary draft':x=>x.stage.baseDraftId='foreign',
 'not verified at source':x=>x.checkedStage=false
}))test('reject '+name,()=>{const x=sample();mut(x);a.equal(recognizeStageSuccessor(x),false)})
