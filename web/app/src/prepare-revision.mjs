import {applyVerifiedRepairs} from './graphic-slot.mjs';
import {prepareGraphicRepairs} from './repair-scope.mjs';
const fail=()=>{throw Object.assign(new Error('证据图须对应当前成果和已核对的项目资料，原成果未改动。'),{statusCode:409,code:'EVIDENCE_GRAPHIC_STALE'});};
// Use from the authenticated publication transaction, after the project lock.
// No request content is allowed to provide source facts, SVG or image bytes.
export async function prepareEvidenceRevision({projectId,source,draft,request,observedBindingRevision,loadRegistry,verifyMaterial}) {
 if(!source||!draft||draft.stale||source.draftId!==draft.id||
    request.baseVisualId!==source.id||request.draftId!==draft.id||
    !Number.isInteger(observedBindingRevision)||observedBindingRevision!==request.expectedBindingRevision||
    observedBindingRevision!==source.layoutBindingRevision)fail();
 const registry=await loadRegistry({projectId,draftId:draft.id});
 if(!registry||registry.projectId!==projectId||registry.draftId!==draft.id||registry.inputHash!==draft.inputHash||!Array.isArray(registry.facts))fail();
 const wanted=new Set(request.repairs.flatMap(r=>r.factIds));
 const matched=registry.facts.filter(f=>wanted.has(f.id));
 const verifiedSources=new Map();
 for(const f of matched){
  if(!verifiedSources.has(f.materialId))verifiedSources.set(f.materialId,await verifyMaterial({projectId,materialId:f.materialId}));
  if(!verifiedSources.get(f.materialId)||verifiedSources.get(f.materialId)!==f.sourceHash)fail();
 }
 const prepared=prepareGraphicRepairs({pages:source.pages,evidence:draft.evidence,requests:request.repairs,verifiedFacts:matched});
 const pages=await applyVerifiedRepairs(prepared);
 return {pages,changedPageIds:pages.filter((p,i)=>p!==source.pages[i]).map(p=>p.id)};
}
