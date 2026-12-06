
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {evidenceRegistryOps} from './evidence-registry.mjs';
import {prepareGraphicRepairs} from './repair-scope.mjs';
import {applyVerifiedRepairs} from './graphic-slot.mjs';
import {DRAFT_GRAPH_ARCHIVE_RECEIPT_SQL,frozenDraftGraphJob} from './workflow-draft-graph-receipt.mjs';
import {DRAFT_GRAPH_CSP} from './workflow-draft-graph-route.mjs';
export const ENGINEERING_PREVIEW_PATH='/api/projects/:id/workflow/engineering-preview';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
import {renderVisualDeck} from './workflow-visual-view.mjs';
async function loadPin(id,root=resolve('.local/web/evidence-graphic-facts')){
 if(typeof id!=='string'||!uuid.test(id))return null;
 let h;
 try{
  h=await open(resolve(root,id,'engineering-preview.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const stat=await h.stat();if(!stat.isFile()||stat.size<1||stat.size>8192||
   (stat.mode&0o077)!==0||stat.uid!==process.getuid())return null;
  const b=Buffer.alloc(stat.size+1);
  const {bytesRead}=await h.read(b,0,b.length,0);if(bytesRead!==stat.size)return null;
  return JSON.parse(b.subarray(0,bytesRead).toString('utf8'));
 }catch(e){if(['ENOENT','ELOOP'].includes(e?.code)||e instanceof SyntaxError)return null;throw e;}
 finally{await h?.close();}
}

export async function engineeringPreviewAvailable(p,draft,role){
 if(role!=='admin'||!draft||draft.approval||draft.stale||draft.formatVersion!==2)return false;
 try{const pin=await loadPin(p.id);return !!(pin?.projectId===p.id&&pin.targetId===draft.id);}catch{return false;}
}
export function registerEngineeringPreview({app,authorize,project,db,outlines,workflows,layoutLibrary,assertArchive}){
 const busy=new Set();
 return app.get(ENGINEERING_PREVIEW_PATH,async(req,reply)=>runEngineeringPreview({req,reply,authorize,project,busy,digest:hash,render,
  load:async (p,selection)=>loadEngineeringFromApplication({p,selection,pinConfig:await loadPin(p.id),snapshotGate:previewSnapshotGate,digest:hash,
   archiveReceipt:frozenDraftGraphJob,checkArchive:(p,r,n)=>assertArchive(p,r,n.connection),
   materialRegistry:n=>evidenceRegistryOps(n.connection),
   assemble:args=>gateInputs({...args,digest:hash,lineage:bindPreviewLineage,verifyQuote:verifyAnchoredMetric}),
   renderRepairs:async prepared=>{
    const pages=(await applyVerifiedRepairs(prepareGraphicRepairs(prepared))).map(alignEvidenceBlocks);
    return pages.some(p=>!p)?null:pages;
   },
   readSnapshot:async read=>{
    const connection=await db.connect();
    try{
     await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
     const query=async(s,args)=>(await connection.query(s,args)).rows;
     return await read({connection,outline:p=>outlines.current(p,query),workflow:p=>workflows.current(p,true,connection),
      binding:p=>layoutLibrary.bindings(p,connection),
      archive:async(p,d)=>(await query(DRAFT_GRAPH_ARCHIVE_RECEIPT_SQL,[p.id,d.id,d.jobId]))[0],
      draft:async(p,id)=>{
       const [r]=await query('SELECT id,project_id,input_hash,document FROM workflow_drafts WHERE project_id=$1 AND id=$2',[p.id,id]);
       return r?{id:r.id,projectId:r.project_id,inputHash:r.input_hash,evidence:r.document.evidence,slots:r.document.blocks.flatMap(b=>b.items)}:null;
      }
     });
    }finally{try{await connection.query('ROLLBACK');}finally{connection.release();}}
   }
  })
 }));
}
export function verifyAnchoredMetric(fact,binding){
 if(!fact||!binding||fact.id!==binding.factId||fact.label!==binding.label||fact.unit!=='m'||
    !Number.isSafeInteger(fact.hundredths)||!Number.isSafeInteger(fact.physicalPage)||fact.physicalPage!==binding.physicalPage||
    fact.datum!==binding.datum||fact.sourceHash!==binding.sourceHash||
    typeof fact.quote!=='string'||typeof binding.roleAnchor!=='string'||!binding.roleAnchor.trim())return false;
 const normalize=s=>s.normalize('NFKC').replace(/\s+/gu,'');
 const text=normalize(fact.quote),anchor=normalize(binding.roleAnchor);
 if(anchor.length<2||anchor.length>60)return false;
 const pos=text.indexOf(anchor);
 if(pos<0||text.indexOf(anchor,pos+anchor.length)!==-1)return false;
 const tail=text.slice(pos+anchor.length);
 const m=tail.match(/^(?:(?:为|[:=]))?(-?\d{1,7})(?:\.(\d{1,2}))?(?:m(?![a-zA-Z0-9/²³])|米(?![\d/方每²³]))/u);
 if(!m)return false;
 const sign=m[1].startsWith('-')?-1:1;
 const exact=sign*(Math.abs(Number(m[1]))*100+Number((m[2]??'').padEnd(2,'0')));
 return exact===fact.hundredths;
}
export function bindPreviewLineage({projectId,base,target,slotId,evidenceIndices,digest}) {
  if (!projectId || base?.projectId !== projectId || target?.projectId !== projectId ||
      !base.id || !target.id || base.id === target.id ||
      !/^[0-9a-f]{64}$/.test(base.inputHash) || base.inputHash !== target.inputHash ||
      !Array.isArray(evidenceIndices) || !evidenceIndices.length ||
      new Set(evidenceIndices).size !== evidenceIndices.length || typeof digest !== 'function') return false;
  const get = draft => {
    const matches = Array.isArray(draft.slots) ? draft.slots.filter(slot => slot?.id === slotId) : [];
    return matches.length === 1 ? matches[0] : null;
  };
  if (typeof slotId !== 'string' || !slotId) return false;
  const a = get(base), b = get(target);
  if (!a || !b || digest(a) !== digest(b)) return false;
  return evidenceIndices.every(i => Number.isSafeInteger(i) && i > 0 &&
    Object.hasOwn(base.evidence ?? {}, i) && Object.hasOwn(target.evidence ?? {}, i) &&
    base.evidence[i] != null && target.evidence[i] != null &&
    digest(base.evidence[i]) === digest(target.evidence[i]));
}
function selectEngineeringPreview(q) {
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
  if (!q || Object.keys(q).sort().join(",")!=="draft,input,version" ||
      typeof q.draft!=="string" || !uuid.test(q.draft) ||
      typeof q.input!=="string" || !/^[0-9a-f]{64}$/u.test(q.input) ||
      typeof q.version!=="string" || !/^[1-9][0-9]{0,7}$/u.test(q.version)) return null;
  return {draftId:q.draft,inputHash:q.input,version:Number(q.version)};
}
export async function runEngineeringPreview({req,reply,authorize,project,load,render,digest,busy}) {
  const error=(statusCode)=>Object.assign(new Error(({400:"请选择有效草稿。",409:"草稿、图页或资料已变化，原稿未改动。",429:"已有试排正在准备。"})[statusCode]),{statusCode,code:"ENGINEERING_PREVIEW"});
  await authorize(req);
  const selection=selectEngineeringPreview(req.query);
  if(!selection)throw error(400);
  const binding=await project(req);
  if(!binding?.id)throw error(409);
  if(busy.has(binding.id)||busy.size>=2)throw error(429);
  busy.add(binding.id);
  try {
    const before=await load(binding,selection);
    if(!before?.proof||before.projectId!==binding.id||before.draftId!==selection.draftId||!before.pages?.length||before.pages.length>2)throw error(409);
    const initial=digest(before);
    const html=await render(before);
    const current=await project(req);
    if(current?.id!==binding.id)throw error(409);
    const after=await load(current,selection);
    if(!after||initial!==digest(after)||typeof html!=="string"||
       !html.startsWith('<!doctype html><html')||html.length>2_000_000||!html.includes("未批准草稿试排 · 非正式汇报"))throw error(409);
    return reply.header("Cache-Control","private, no-store")
      .header("Content-Security-Policy",DRAFT_GRAPH_CSP)
      .header("X-Content-Type-Options","nosniff").header("Referrer-Policy","no-referrer")
      .type("text/html; charset=utf-8").send(html);
  } finally {busy.delete(binding.id);}
}
export function gateInputs({base,target,visual,registry,projectId,pins,digest,lineage,verifyQuote}) {
 if(!pins||pins.projectId!==projectId||base?.id!==pins.baseId||
    visual?.id!==pins.visualId||visual.draftId!==base.id||
    registry?.projectId!==projectId||registry.draftId!==base.id||registry.inputHash!==base.inputHash||
    !Array.isArray(registry.facts)||!Array.isArray(visual.pages)||!Array.isArray(pins.requests)||
    pins.requests.length!==2||!Array.isArray(pins.bindings)||pins.bindings.length!==5) return null;
 const verifiedFacts=[];
 for(const binding of pins.bindings){
  const matches=registry.facts.filter(x=>x.id===binding.factId);
  if(matches.length!==1||!verifyQuote(matches[0],binding))return null;
  verifiedFacts.push(matches[0]);
 }
 const pages=[],requests=[];
 for(const {itemId,...request} of pins.requests){
  const matches=visual.pages.filter(p=>p.id===request.pageId);
  if(matches.length!==1)return null;
  const page=matches[0];
  const indexes=page.item?.evidenceIndexes;
  if(page.itemId!==itemId||!lineage({projectId,base,target,slotId:itemId,evidenceIndices:indexes,digest}))return null;
  const slot=page.nativeAssets?.generated?.[request.slot];
  if(slot?.sha256!==request.expectedAssetHash)return null;
  if(!verifiedFacts.filter(f=>request.factIds.includes(f.id)).every(f=>
     indexes.includes(f.evidenceIndex)&&indexes.includes(f.datumEvidenceIndex)))return null;
  pages.push(page);requests.push(request);
 }
 if(new Set(pages.map(p=>p.id)).size!==2)return null;
 return {pages,evidence:target.evidence,requests,verifiedFacts};
}
export function previewSnapshotGate({projectId,selection,outline,draft,approvalCount,visual,binding,pin}) {
  if(!pin||pin.projectId!==projectId||!selection||outline?.confirmed!==true||outline.busy!==false||
     draft?.id!==selection.draftId||draft.version!==selection.version||draft.inputHash!==selection.inputHash||
     draft.formatVersion!==2||draft.stale!==false||draft.approval||approvalCount!==0||
     outline.version!==draft.outlineVersion||outline.inputHash!==draft.inputHash||
     visual?.id!==pin.visualId||visual.draftId!==pin.baseId||visual.layoutBindingRevision!==pin.revision||
     binding?.revision!==pin.revision||binding.draftId!==null&&binding.draftId!==draft.id||
     typeof visual.renderedHtmlHash!=="string"||!/^[a-f0-9]{64}$/.test(visual.renderedHtmlHash))
      return null;
  return {projectId,draftId:draft.id,draftVersion:draft.version,outlineVersion:outline.version,inputHash:draft.inputHash,
    priorVisualId:visual.id,artifactHash:visual.renderedHtmlHash,bindingRevision:binding.revision,bindingDraftId:binding.draftId};
}
export async function loadEngineeringFromApplication({p,selection,pinConfig,readSnapshot,assemble,snapshotGate,archiveReceipt,checkArchive,materialRegistry,renderRepairs,digest}) {
  if(!p?.id||!selection||!pinConfig||pinConfig.projectId!==p.id||pinConfig.targetId!==selection.draftId)return null;
  return readSnapshot(async (native)=>{
    const outline=await native.outline(p);
    if(outline?.status!=="confirmed"||outline?.busy!==false)return null;
    const state=await native.workflow(p);
    const draft=state?.current,visual=state?.visuals?.current,binding=await native.binding(p);
    if(!draft||!visual)return null;
    const proof=snapshotGate({projectId:p.id,selection,outline:{...outline,confirmed:true,inputHash:outline.currentInputHash},
       draft,approvalCount:draft.approval===null?0:1,visual,binding,pin:pinConfig});
    if(!proof)return null;
    const archived=archiveReceipt(draft,await native.archive(p,draft));
    if(!archived)return null;
    await checkArchive(p,archived,native);
    const base=await native.draft(p,pinConfig.baseId);
    if(base?.projectId!==p.id)return null;
    const registryApi=materialRegistry(native);
    const registry=await registryApi.loadRegistry({projectId:p.id,draftId:base.id});
    const normalized={...draft,projectId:p.id,slots:draft.blocks.flatMap(b=>b.items)};
    const prepared=assemble({base,target:normalized,visual,registry,projectId:p.id,pins:pinConfig});
    if(!prepared||prepared.pages.length!==2)return null;
    const materialHashes=new Map();
    for(const f of prepared.verifiedFacts){
      if(!materialHashes.has(f.materialId))materialHashes.set(f.materialId,await registryApi.verifyMaterial({projectId:p.id,materialId:f.materialId}));
      if(materialHashes.get(f.materialId)!==f.sourceHash)return null;
    }
    const pages=await renderRepairs(prepared);
    if(!Array.isArray(pages)||pages.length!==2)return null;
    return {projectId:p.id,draftId:draft.id,proof:{...proof,evidenceDigest:digest(prepared.verifiedFacts),priorPagesDigest:digest(prepared.requests),artworkDigest:digest(pages)},pages};
  });
}
const render=async ({pages})=>{
 const base=renderVisualDeck({pages,projectName:'工程图色块对齐',version:1});
 const head='</head>',body='<body>';
 if(!base.includes(head)||!base.includes(body)||pages.length!==2)throw Error('工程图页面不完整。');
 return base.replace(head,'<style>'+COLOR_ALIGNMENT_CSS+'</style>'+head)
   .replace(body,body+'<h1 class="ln-proof-title">未批准草稿试排 · 非正式汇报</h1>')
   .replace(/(<article class="layout-native-page ln-composition[^>]*data-layout="evidence-color-grid-text"[^>]*>)/,'$1<div class="ln-color-anchor" aria-hidden="true"></div>');
};
const COLOR_ALIGNMENT_CSS=".ln-composition[data-layout^=\"evidence-color-grid-\"] .ln-image{border-radius:1cqw}.ln-composition[data-layout^=\"evidence-color-grid-\"] .ln-image>.ln-slot-content{height:100%}.ln-composition[data-layout^=\"evidence-color-grid-\"] .ln-image img{object-position:center top}.ln-composition[data-layout=\"evidence-color-grid-text\"] .ln-color-anchor{position:absolute;left:5%;top:25%;height:56%;width:38.7%;background:#eaf0f1;border-radius:1cqw;z-index:0;pointer-events:none}.ln-composition[data-layout=\"evidence-color-grid-text\"] .ln-slot{z-index:1!important}.ln-composition[data-layout=\"evidence-color-grid-table\"] .ln-table{background:#edf2f6;border-radius:1cqw;padding:1.6cqw 1cqw 1cqw}.native-deck{width:min(100%,1600px);min-width:820px}.ln-proof-title{margin:0 0 20px;font:600 19px system-ui;color:#263d4a}";



export function alignEvidenceBlocks(page) {
 const n=page?.nativeLayout,l=n?.layout;
 if(!n?.platformStructuredDefault||l?.kind!=="composition"||!Array.isArray(l.slots)||n.resourceRefs?.length||n.manual?.layoutId||Object.keys(n.manual?.theme??{}).length)return null;
 const proofs=Object.values(page.nativeAssets?.evidenceGraphics??{});
 if(proofs.length!==1||proofs[0].kind!=="evidence-graphic-v1"||!["levels","clearance"].includes(proofs[0].presentation))return null;
 const slots=l.slots, by=new Map();
 for(const s of slots){if(!s||by.has(s.role)||s.binding)return null;by.set(s.role,s)}
 const mode=by.has("table")?"table":"text";
 if([...by.keys()].sort().join(",")!==(mode==="table"?"body,claim,image,source,table,title":"body,claim,image,source,title"))return null;
 if(!Array.isArray(page.item?.paragraphs)||!Array.isArray(page.item?.points)||page.item.paragraphs.length!==1||page.item.points.length>5||[...page.item.paragraphs[0]].length>160)return null;
 const box=(x,y,w,h)=>({x,y,w,h});
 const map=mode==="text"?
  {title:box(.05,.055,.90,.14),claim:box(.067,.294,.353,.215),body:box(.067,.521,.353,.235),image:box(.457,.25,.493,.56)}:
  {title:box(.05,.055,.90,.13),claim:box(.05,.21,.90,.081),body:box(.05,.297,.9,.134),image:box(.05,.455,.418,.46),table:box(.488,.455,.462,.46)};
 const style=(s)=>s.role==="image"?{...s.style,fit:"contain",align:"center",background:"#102934"}:s.role==="claim"&&mode==="text"?{...s.style,fontSize:Math.min(30,s.style?.fontSize??30)}:s.style;
 return {...page,nativeLayout:{...n,layout:{...l,id:"evidence-color-grid-"+mode,slots:slots.map(s=>map[s.role]?{...s,rect:map[s.role],style:style(s)}:s)}}};
}

