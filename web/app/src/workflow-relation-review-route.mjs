const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const pageKey=/^visual-page-[a-zA-Z0-9_-]{1,135}$/u;
const error=(statusCode)=>Object.assign(new Error(statusCode===400?'请选择有效的审查页。':statusCode===429?'已有预览正在生成。':'审查版已变化，请刷新后重试。'),{statusCode,code:'WORKFLOW_RELATION_REVIEW'});
const marker='图文审查样张 · 非正式汇报';
const css='<style>[data-native-page]::after{content:"'+marker+'";position:absolute;bottom:2%;left:5%;font-size:.85cqw;color:#53647c}</style>';
export const GRAPH_REVIEW_PATH='/api/projects/:id/workflow/relation-review-preview';
export const GRAPH_REVIEW_CSP="sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Do not trust a policy value supplied by the request or other handlers.
export function responseCsp(route,status,type,fallback){
 return route===GRAPH_REVIEW_PATH&&status===200&&typeof type==='string'&&/^text\/html(?:\s*;|$)/i.test(type)?GRAPH_REVIEW_CSP:fallback
}
function readRequest(query){
 if(!query||Object.keys(query).length!==3||typeof query.visual!=='string'||!uuid.test(query.visual)||
    typeof query.revision!=='string'||!/^(0|[1-9]\d{0,8})$/u.test(query.revision)||
    typeof query.pages!=='string'||query.pages.length>1200)throw error(400);
 const pageIds=query.pages.split(',');
 if(!pageIds.length||pageIds.length>8||new Set(pageIds).size!==pageIds.length||pageIds.some(p=>!pageKey.test(p)))throw error(400);
 return {baseVisualId:query.visual,expectedBindingRevision:Number(query.revision),pageIds};
}
const current=(slice,request)=>slice?.deck?.id===request.baseVisualId&&slice.deck.reviewPreview===true&&
 slice.revision===request.expectedBindingRevision&&slice.deck.layoutBindingRevision===request.expectedBindingRevision&&slice.draftId===slice.deck.draftId;
export function registerRelationReviewRoute({app,authorize,project,load,build,render}){
 const inFlight=new Set();
 app.get(GRAPH_REVIEW_PATH,async(req,reply)=>{
  authorize(req);
  const request=readRequest(req.query),p=await project(req);
  if(inFlight.has(p.id)||inFlight.size>=2)throw error(429);
  inFlight.add(p.id);
  try{
   const initial=await load(p,request);
   if(!current(initial,request))throw error(409);
   const output=await build(initial.deck,request);
   if(!current(await load(p,request),request))throw error(409);
   const selected=output.pages.filter(page=>request.pageIds.includes(page.id));
   if(selected.length!==request.pageIds.length)throw error(409);
   const html=render({pageCount:selected.length,pages:selected,projectName:marker,version:initial.deck.version,publicCopyVersion:initial.deck.publicCopyVersion});
   if(typeof html!=='string'||!html.includes('</head>')||Buffer.byteLength(html)>16*1024*1024)throw error(409);
   return reply.header('Cache-Control','private, no-store').header('Content-Security-Policy',GRAPH_REVIEW_CSP).header('X-Content-Type-Options','nosniff')
    .header('Referrer-Policy','no-referrer').type('text/html; charset=utf-8').send(html.replace('</head>',css+'</head>'));
  }finally{inFlight.delete(p.id)}
 });
}
