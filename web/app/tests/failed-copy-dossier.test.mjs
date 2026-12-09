import {strict as a} from 'node:assert';
import test from 'node:test';
import {omitRejectedCopyInstruction} from '../src/dossier/failed-copy-dossier.mjs';
const j={kind:'workflow',status:'failed',archived:false,saved_draft:false,frozen:true,
 error:'正文校订改变了原有表格、图件、版式、来源、数值或备注；本轮不保存。',
 payload:{copyOnlyRevision:true,baseDraftId:'11111111-1111-4111-8111-111111111111',blockId:'outline-02-4',
  itemId:'outline-02-4-item-1',outlineVersion:4,inputFingerprint:'a'.repeat(64),reportSkillHash:'b'.repeat(64),text:'标题只改措辞'}};
test('omit only unadopted, rejected and already-audited copy instruction',()=>a.equal(omitRejectedCopyInstruction(j),true));
test('keep every approved, archived, unfinished, noncopy or uncertain source',()=>{
 for(const p of [{archived:true},{saved_draft:true},{frozen:false},{archived:undefined},{status:'partial'},
 {status:'running'},{status:'completed'},{error:'transport interrupted'},{kind:'outline'},
 {payload:{...j.payload,copyOnlyRevision:false}},{payload:{...j.payload,allowAssumptions:true}},
 {payload:{...j.payload,sectionAgents:true}},{payload:{...j.payload,publicResearch:true}},
 {payload:{...j.payload,noteTargets:[{}]}},{payload:{...j.payload,inputFingerprint:'a'}},
 {payload:{...j.payload,baseDraftId:'another'}},{payload:{...j.payload,itemId:null}}])a.equal(omitRejectedCopyInstruction({...j,...p}),false);
});
