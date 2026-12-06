import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {assertProjectSourceMedia} from './baseline/media-gate.mjs';
import {scopedEditorialPlan,applyScopedEditorial} from './baseline/source-only-editorial.mjs';
import {planSourceOnlyMediaCheck} from './source-only-media-preflight.mjs';
const candidate=fs.readFileSync(new URL('./candidate/server.mjs',import.meta.url),'utf8');
test('exact stock scoped merge keeps inherited chronology until verified zero-model recovery',()=>{
 const before={reportTitle:'示例',blocks:[{id:'c1',items:[{title:'事件',paragraphs:['假设'],points:['仅用于测试'],evidenceIndexes:[1,2],
   presentation:{layout:'focus'},timeline:{events:[{label:'1990',description:'初期'},{label:'2000',description:'后续'}]}}]},
   {id:'c2',items:[{title:'修改前'}]}]};
 const frame=scopedEditorialPlan(JSON.stringify(before),[{target:'c2-item-1',field:'正文',category:'资料解释'}]);
 const merged=JSON.parse(applyScopedEditorial(frame,JSON.stringify({blocks:[{id:'c2',items:[{title:'修改后'}]}]})));
 const args={draft:merged,photoIds:new Set(),validatePage:assertProjectSourceMedia,originForBlock:id=>id==='c1'?'original':'patch'};
 assert.equal(planSourceOnlyMediaCheck(args).findings[0].origin,'original');
 const repair=planSourceOnlyMediaCheck({...args,convertChronology:true});
 assert.equal(repair.findings.length,0);
 assert.deepEqual(repair.draft.blocks[0].items[0].evidenceIndexes,[1,2]);
 assert.equal(repair.draft.blocks[1],merged.blocks[1]);
 assertProjectSourceMedia(repair.draft.blocks.flatMap(b=>b.items.map(item=>({item}))),args.photoIds);
});
test('closed admin route, no reservation, no call path, same-source full saving guards',()=>{
 const start=candidate.indexOf("app.post('/api/projects/:id/workflow/source-only-media-recovery'");
 const end=candidate.indexOf("app.post('/api/projects/:id/workflow/source-only-draft'",start);
 assert.match(candidate.slice(start,end),/requireAdmin\(req\)[\s\S]*\.strict\(\)[\s\S]*\.size!==4/);
 assert.match(candidate,/const paid = .*&&!nevermatch|const paid = kind !== 'confirm' && !body\.restoreEditorialMediaJobId/);
 const a=candidate.indexOf('if(job.payload.restoreEditorialMediaJobId){'),b=candidate.indexOf('}else if(!feedback?.length)',a);
 assert.doesNotMatch(candidate.slice(a,b),/runText\(|\.runResearch\(|\.runReport\(/);
 assert.match(candidate.slice(a,b),/replayWorkflow[\s\S]*after\.findings\.length[\s\S]*await check\(response\)[\s\S]*modelCalls:0/);
 assert.match(candidate,/z\.inputFingerprint!==body\.inputFingerprint[\s\S]*?!isDeepStrictEqual\(last\.policy_snapshot,policy\)[\s\S]*?assertLayoutSourceCurrent\(current,body\.restoreEditorialMediaJobId,conn\)/);
});
