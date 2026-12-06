export const DRAFT_GRAPH_PATH='/api/projects/:id/workflow/draft-graph-preview';
export const DRAFT_GRAPH_CSP="sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const U=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const I=/^[a-zA-Z0-9_-]{1,140}$/u;
const H=/^[a-f0-9]{64}$/u;
const marker='未批准草稿试排 · 非正式汇报';
const reason={400:'请选择有效的草稿图页。',409:'草稿或资料已变化，请刷新后重试。',429:'已有试排正在准备。'};
const fail=statusCode=>Object.assign(new Error(reason[statusCode]),{statusCode,code:'WORKFLOW_DRAFT_GRAPH_PREVIEW'});
function parse(q){
 if(!q||Object.keys(q).sort().join(',')!=='draft,input,items,version'||typeof q.draft!=='string'||!U.test(q.draft)||
    typeof q.input!=='string'||!H.test(q.input)||typeof q.version!=='string'||!(/^[1-9][0-9]{0,7}$/).test(q.version)||
    typeof q.items!=='string'||q.items.length>1128)throw fail(400);
 const itemIds=q.items.split(',');
 if(!itemIds.length||itemIds.length>8||new Set(itemIds).size!==itemIds.length||itemIds.some(x=>!I.test(x)))throw fail(400);
 return {draftId:q.draft,version:Number(q.version),inputHash:q.input,itemIds};
}
function stage(current,p,r){
 const d=current?.draft, o=current?.outline;
 if(current?.projectId!==p.id||!d||d.id!==r.draftId||d.version!==r.version||d.inputHash!==r.inputHash||
    !!d.approval||d.stale!==false||d.formatVersion!==2||!Array.isArray(d.blocks)||!o||
    o.status!=='confirmed'||o.busy||o.version!==d.outlineVersion||o.currentInputHash!==r.inputHash)throw fail(409);
 const wanted=new Set(r.itemIds), found=new Map();
 for(const b of d.blocks)for(const item of Array.isArray(b.items)?b.items:[]){
  if(!wanted.has(item?.id))continue;
  if(found.has(item.id)||!item.diagram)throw fail(409);
  found.set(item.id,{id:item.id,title:item.title,diagram:item.diagram});
 }
 if(found.size!==wanted.size)throw fail(409);
 return {draftId:d.id,items:r.itemIds.map(id=>found.get(id))};
}
export function registerDraftGraphRoute({app,authorize,project,load,render,digest}){
 const busy=new Set();
 app.get(DRAFT_GRAPH_PATH,async(req,reply)=>{
  await authorize(req);const selection=parse(req.query);const p=await project(req);
  if(busy.has(p.id)||busy.size>=2)throw fail(429);busy.add(p.id);
  try{
   const model=stage(await load(p,selection),p,selection), before=digest(model);
   const output=await render(model);
   const reowned=await project(req);if(reowned.id!==p.id)throw fail(409);
   const after=stage(await load(reowned,selection),reowned,selection);
   if(before!==digest(after)||output?.contentMarker!==marker||output?.draftId!==model.draftId||
      JSON.stringify(output.itemIds)!==JSON.stringify(selection.itemIds)||
      typeof output.html!=='string'||!output.html.startsWith('<!doctype html><html')||output.html.length>2_000_000)throw fail(409);
   return reply.header('Cache-Control','private, no-store').header('Content-Security-Policy',DRAFT_GRAPH_CSP)
    .header('X-Content-Type-Options','nosniff').header('Referrer-Policy','no-referrer').type('text/html; charset=utf-8').send(output.html);
  }finally{busy.delete(p.id)}
 });
}