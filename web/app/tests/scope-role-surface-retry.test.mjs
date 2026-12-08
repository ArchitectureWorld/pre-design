import test from 'node:test'
import assert from 'node:assert/strict'
import {isSpatialArchiveSurfaceFailure} from '../src/scope-handoff-pin.mjs'
import {publicCopyIssue} from '../src/workflow-public-copy.mjs'
test('preserves the historical qualifier without production copy',()=>{
 assert.equal(publicCopyIssue('资料记载，现状待核：范围涉及4村。')?.category,'资料解释');
 assert.equal(publicCopyIssue('历史口径（现状待核）：范围涉及4村。'),null);
});
test('surface retry never admits meaningful errors or provider activity',()=>{
 const row={status:'failed',error:'图文交付检查退回 3 处。资料解释。资料解释。资料解释。',
 execution_metadata:{usage:null,parent:{status:'not_recorded',requests:[]},executions:[],images:[],search:[]}};
 assert.ok(isSpatialArchiveSurfaceFailure(row));
 for(const edit of [x=>x.error+='汇报用语',x=>x.error='失败',x=>x.execution_metadata.parent.requests.push({}),x=>x.status='running']){
  const candidate=structuredClone(row);edit(candidate);assert.equal(isSpatialArchiveSurfaceFailure(candidate),false);
 }
});
