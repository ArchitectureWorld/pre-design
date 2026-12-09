import test from 'node:test'
import assert from 'node:assert/strict'
import * as scope from '../src/workflow-table-archive-scope.mjs'
const id='same-source', doc={id:'draft',sourceOnlyResearchJobId:id,research:{jobId:id,reviewStatus:'approved'}}
const writer={id:'writer',kind:'workflow',status:'completed',payload:{projectSourceOnly:true,approvedSourceJobId:id,policyResearch:false},result:{workflowDraftId:doc.id}}
const previous={id:doc.id,job_id:writer.id,document:doc}
const request={blockId:'outline-03-2',baseDraftId:doc.id,archivedCarry:{mode:'table-rows-envelope',responseHash:'a'.repeat(64)}}
test('a frozen successful source-only writer retains context across its archived section draft only',()=>{
 assert.equal(scope.tableRestoreInheritsSourceMode(previous,writer,request,[]),true)
 for(const [w,r,web] of [[{...writer,status:'failed'},request,[]],[{...writer,payload:{...writer.payload,publicResearch:true}},request,[]],
 [{...writer,payload:{...writer.payload,approvedSourceJobId:'other'}},request,[]],[{...writer,result:{workflowDraftId:'other'}},request,[]],
 [writer,{...request,archivedCarry:{mode:'formal-focus'}},[]],[writer,{...request,baseDraftId:'stale'},[]],[writer,request,[{url:'https://example.test'}]]])
  assert.equal(scope.tableRestoreInheritsSourceMode(previous,w,r,web),false)
})
test('one prior closed legacy-classification rejection can retry, not any other failure or duplicate',()=>{
 const {responseHash}=request.archivedCarry
 const previousTry={status:'failed',error:scope.archiveCaseClassificationFailure,responseHash,hasDraft:false}
 assert.ok(scope.canRecoverTableAfterScopeFix([],responseHash))
 assert.ok(scope.canRecoverTableAfterScopeFix([previousTry],responseHash))
 for(const list of [[{...previousTry,error:'network'}],[{...previousTry,status:'running'}],[{...previousTry,hasDraft:true}],[{...previousTry,responseHash:'b'.repeat(64)}],[previousTry,previousTry]])
  assert.equal(scope.canRecoverTableAfterScopeFix(list,responseHash),false)
})
