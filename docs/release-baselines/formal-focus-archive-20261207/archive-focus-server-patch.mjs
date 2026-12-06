import {createHash} from 'node:crypto';

export const expected='027d516267821ef069e524331b4ebca9f0ec93a0588339099f1554de1247ffd3';
export function patchArchivedFocus(s,{exact=true}={}){
 if(exact&&createHash('sha256').update(s).digest('hex')!==expected)throw Error('Server baseline changed');
 const a='  async function carriedArchiveSource(p,selector,c=db){';
 const b="    const block=old.base_draft.blocks.find(b=>b.id===old.payload.blockId)";
 const baseMode="          const scoped={baseDraftId:orig.baseDraftId,blockId:orig.blockId,text:orig.text,outlineVersion:orig.outlineVersion,carryConfirmedOutline:true}";
 const sourceQuery="       AND j.error='模型未返回有效的阶段稿结构；原稿保留，请重试。'\n       AND NOT EXISTS(SELECT 1 FROM workflow_drafts d WHERE d.project_id=j.project_id AND d.job_id=j.id)`,[p.id,selector.sourceJobId],c)";
 const bodyOrig="          body={...body,...prepared,blockId:orig.blockId,outlineVersion:orig.outlineVersion,carryConfirmedOutline:true}";
 const condition="          if(old.payload.inputFingerprint!==job.payload.inputFingerprint||\n             !isDeepStrictEqual(old.payload.carryOutlineEvidence,job.payload.carryOutlineEvidence))";
 const save="            const saved=await workflows.save(p,await outlines.current(p),job,response,[])\n            const result={response:'已无损承接原节修订，当前稿仍待审阅。'";
 const route="const {sourceJobId,responseHash,...body}=base.extend({sourceJobId:idSchema,responseHash:z.string().regex(/^[0-9a-f]{64}$/u)}).strict().parse(req.body)\n    return enqueue(req,'workflow',{...body,archivedCarry:{sourceJobId,responseHash}})";
 const edits=[
  ["import {recoverCarriedSectionFormatting} from './archived-carry-revision.mjs'","import {recoverCarriedSectionFormatting} from './archived-carry-revision.mjs'\nimport {focusArchiveFailure,proveFocusArchive} from './archive-focus-proof.mjs'"],
  [a,a+"\n    const focus=selector.mode==='formal-focus'"],
  [sourceQuery,"       AND j.error=$3\n       AND NOT EXISTS(SELECT 1 FROM workflow_drafts d WHERE d.project_id=j.project_id AND d.job_id=j.id)\n       AND (NOT $4::boolean OR base.version=(SELECT max(current.version) FROM workflow_drafts current WHERE current.project_id=j.project_id))`,[p.id,selector.sourceJobId,focus?focusArchiveFailure:'模型未返回有效的阶段稿结构；原稿保留，请重试。',focus],c)"],
  ["    if(!x||x.carryConfirmedOutline!==true||!x.carryOutlineEvidence||!x.blockId||!x.baseDraftId||x.itemId||x.sectionAgents||","    if(!x||(focus?(!x.itemId||!x.deepReport||!x.sectionPages||x.carryConfirmedOutline||x.noteTargets||x.imageEdits||x.allowAssumptions||x.policyResearch||x.approvedSourceJobId):(!x.carryConfirmedOutline||!x.carryOutlineEvidence||x.itemId))||!x.blockId||!x.baseDraftId||x.sectionAgents||"],
  [b,b+"\n    if(selector.mode==='formal-focus')return proveFocusArchive({readResult:archived,expectedHash:selector.responseHash,originalBlock:block,blockId:old.payload.blockId,itemId:old.payload.itemId})"],
  [baseMode,"          const focus=body.archivedCarry.mode==='formal-focus'\n          const scoped={baseDraftId:orig.baseDraftId,blockId:orig.blockId,text:orig.text,outlineVersion:orig.outlineVersion,...(focus?{itemId:orig.itemId}:{carryConfirmedOutline:true})}"],
  [bodyOrig,"          body={...body,...prepared,blockId:orig.blockId,outlineVersion:orig.outlineVersion,...(focus?{itemId:orig.itemId}:{carryConfirmedOutline:true})}"],
  [condition, "          if(old.payload.inputFingerprint!==job.payload.inputFingerprint||\n             !isDeepStrictEqual(old.payload.carryOutlineEvidence,job.payload.carryOutlineEvidence)||\n             selector.mode==='formal-focus'&&(job.payload.itemId!==old.payload.itemId||job.payload.blockId!==old.payload.blockId||job.payload.baseDraftId!==old.payload.baseDraftId))"],
  [save,"            const outline=await outlines.current(p)\n            if(selector.mode==='formal-focus'){\n              if(outline.status!=='confirmed'||workflowFingerprint(outline)!==old.payload.inputFingerprint||\n                 (await workflows.checkWriting(p,outline,job,response,[],{signal:controller.signal}))?.length)\n                throw Object.assign(fail(409,'回读样页仍未达到普通写稿检查。'),{code:'WORKFLOW_ARCHIVE_FORMAT'})\n            }\n            const saved=await workflows.save(p,outline,job,response,[])\n            const result={response:'已无损承接原节修订，当前稿仍待审阅。'"],
  [route,"const {sourceJobId,responseHash,mode,...body}=base.extend({sourceJobId:idSchema,mode:z.literal('formal-focus').optional(),responseHash:z.string().regex(/^[0-9a-f]{64}$/u)}).strict().parse(req.body)\n    return enqueue(req,'workflow',{...body,archivedCarry:{sourceJobId,responseHash,...(mode?{mode}:{})}})"]
 ];
 for(const [before,after] of edits){if(s.split(before).length!==2||s.includes(after))throw Error('Ambiguous archive hunk: '+before.slice(0,72));s=s.replace(before,after)}
 return s;
}
