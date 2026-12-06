import { renderEvidenceGraphic } from './evidence-graphic.mjs';
const fail=()=>{throw new TypeError('Invalid or stale evidence-graphic repair');};
const hash=/^[a-f0-9]{64}$/u;
const key=/^[a-zA-Z0-9_:.-]{1,100}$/u;
const requestedKeys=new Set(['pageId','slot','expectedAssetHash','kind','factIds','upper','lower']);
// verifiedFacts is a server-side registry, never JSON from the repair request.
// Source re-check/registration and the transaction own freshness before calling this function.
export function prepareGraphicRepairs({pages,evidence,requests,verifiedFacts}={}) {
 if(![pages,evidence,requests,verifiedFacts].every(Array.isArray)||!requests.length||requests.length>8) fail();
 const pageById=new Map(pages.map(p=>[p.id,p]));
 const factById=new Map(verifiedFacts.map(f=>[f.id,f]));
 if(pageById.size!==pages.length||factById.size!==verifiedFacts.length)fail();
 const replacements=new Map();
 for(const rq of requests) {
  if(!rq||Object.keys(rq).some(k=>!requestedKeys.has(k))||!['levels','clearance'].includes(rq.kind)||!Array.isArray(rq.factIds)||
      rq.factIds.length<2||rq.factIds.length>8||new Set(rq.factIds).size!==rq.factIds.length||
      typeof rq.slot!=='string'||!/^illustration(?:-[A-Za-z0-9_.:-]{1,80})?$/u.test(rq.slot)||
      typeof rq.expectedAssetHash!=='string'||!hash.test(rq.expectedAssetHash))fail();
  if(rq.kind==='levels'&&(rq.upper!==undefined||rq.lower!==undefined)||rq.kind==='clearance'&&rq.factIds.length!==2)fail();
  const page=pageById.get(rq.pageId), assets=page?.nativeAssets?.generated;
  if(!page||!assets||!Object.hasOwn(assets,rq.slot)||assets[rq.slot].sha256!==rq.expectedAssetHash)fail();
  const indexes=new Set(page.item?.evidenceIndexes??[]);
  const values=rq.factIds.map(id=>{
   if(typeof id!=='string'||!key.test(id))fail();
   const f=factById.get(id), e=evidence[f?.evidenceIndex],d=evidence[f?.datumEvidenceIndex];
   if(!f||!e||!d||!indexes.has(f.evidenceIndex)||!indexes.has(f.datumEvidenceIndex)||
       e.kind!=='content'||d.kind!=='content'||e.materialId!==f.materialId||d.materialId!==f.materialId||
       !Array.isArray(e.pages)||!e.pages.includes(f.physicalPage)||typeof f.quote!=='string'||!f.quote.trim()||f.quote!==e.quote||
       typeof f.sourceHash!=='string'||!hash.test(f.sourceHash)||
       [e.contentHash,d.contentHash].some(h=>h!==undefined&&h!==f.sourceHash))fail();
   return f;
  });
  const source=values[0];
  if(values.some(f=>f.sourceHash!==source.sourceHash||f.materialId!==source.materialId||f.datumEvidenceIndex!==source.datumEvidenceIndex))fail();
  const art=renderEvidenceGraphic({kind:rq.kind,upper:rq.upper,lower:rq.lower,values:values.map(f=>({
   ...f,verified:true,evidenceId:f.sourceHash+':p'+f.physicalPage+':'+f.id
  }))});
  const repairs=replacements.get(page.id)??Object.create(null);
  if(Object.hasOwn(repairs,rq.slot))fail();
  repairs[rq.slot]={...art,kind:rq.kind,replacesSha256:rq.expectedAssetHash};
  replacements.set(page.id,repairs);
 }
 return pages.map(page=>replacements.has(page.id)?{sourcePage:page,repairs:replacements.get(page.id)}:page);
}
