import {exactKeys,boundedString,requireThat,validateQuery} from './contract.mjs';
const uuid=v=>requireThat(typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v),'ID','编号不合法',400);
const requestId=v=>requireThat(typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v),'REQUEST','请求编号不合法',400);
const revision=v=>requireThat(Number.isSafeInteger(v)&&v>=0,'REVISION','版本必须为非负整数',400);
export function registerDossierRoutes({app,integration,project,enqueue,event,finalize=(_id,fn)=>fn()}){
 const store=integration.store;
 app.get('/api/projects/:id/dossier',async req=>store.current(await project(req)));
 app.get('/api/projects/:id/dossier/versions/:revision',async req=>{const n=Number(req.params.revision);revision(n);return store.version(await project(req),n);});
 app.get('/api/projects/:id/dossier/export/:format',async(req,reply)=>{
  requireThat(['json','md'].includes(req.params.format),'FORMAT','仅支持JSON或Markdown',400);
  const p=await project(req),n=req.query.revision===undefined?null:Number(req.query.revision);if(n!==null)revision(n);
  const snapshot=n===null?(await store.current(p)).snapshot:await store.version(p,n);requireThat(snapshot,'NOT_READY','尚无已整理版本');
  reply.header('Content-Disposition',`attachment; filename="project-dossier-v${snapshot.revision}.${req.params.format}"`).header('Content-Security-Policy',"sandbox; default-src 'none'");
  return req.params.format==='md'?reply.type('text/markdown; charset=utf-8').send(store.markdown(snapshot)):reply.type('application/json; charset=utf-8').send(snapshot);
 });
 app.get('/api/projects/:id/dossier/sources/:sourceId',async req=>{if(req.query.hash!==undefined)requireThat(/^[a-f0-9]{64}$/.test(req.query.hash),'HASH','来源哈希不合法',400);return store.source(await project(req),req.params.sourceId,req.query.hash);});
 app.post('/api/projects/:id/dossier/messages',async req=>{
  const b=req.body;exactKeys(b,['requestId','text','intent'],['requestId','text','intent']);requestId(b.requestId);boundedString(b.text,'补充内容',16000);requireThat(['statement','requirement','preference','decision'].includes(b.intent),'INTENT','信息类型不合法',400);
  const p=await project(req),result=await finalize(p.id,()=>store.addInteraction(p,b,req.user.id));await event(p.id,{type:'dossier-input-added',sourceId:result.sourceId});return result;
 });
 app.post('/api/projects/:id/dossier/sync',req=>{
  const b=req.body;exactKeys(b,['requestId','baseRevision','expectedDossierRevision','inputHash','sourceIds','resumeDossierJobId'],['requestId','baseRevision','expectedDossierRevision']);requestId(b.requestId);revision(b.baseRevision);revision(b.expectedDossierRevision);
  if(b.inputHash!==undefined)requireThat(typeof b.inputHash==='string'&&/^[a-f0-9]{64}$/.test(b.inputHash),'HASH','输入哈希不合法',400);
  if(b.resumeDossierJobId!==undefined)uuid(b.resumeDossierJobId);
  if(b.sourceIds!==undefined)requireThat(Array.isArray(b.sourceIds)&&b.sourceIds.length>0&&b.sourceIds.length<=12&&new Set(b.sourceIds).size===b.sourceIds.length&&b.sourceIds.every(x=>typeof x==='string'&&x.length<=180),'SOURCES','来源选择不合法',400);
  return enqueue(req,'dossier',b);
 });
 app.post('/api/projects/:id/dossier/corrections',async req=>{
  const b=req.body;exactKeys(b,['requestId','expectedDossierRevision','recordId','valueText','reason'],['requestId','expectedDossierRevision','recordId','valueText','reason']);requestId(b.requestId);revision(b.expectedDossierRevision);boundedString(b.recordId,'记录编号',100);boundedString(b.valueText,'更正原文',4000);boundedString(b.reason,'更正理由',2000);
  const p=await project(req),result=await finalize(p.id,()=>store.correct(p,b,req.user.id));await event(p.id,{type:'dossier-corrected',revision:result.revision});return result;
 });
 app.post('/api/projects/:id/dossier/tasks',async req=>{
  const b=req.body;exactKeys(b,['requestId','expectedDossierRevision','query'],['requestId','expectedDossierRevision','query']);requestId(b.requestId);revision(b.expectedDossierRevision);validateQuery(b.query);
  return store.captureTask(await project(req),b);
 });
 app.get('/api/projects/:id/dossier/tasks/:taskId',async req=>{uuid(req.params.taskId);return store.task(await project(req),req.params.taskId);});
 app.get('/api/projects/:id/dossier/capabilities',async req=>integration.capabilities.current(await project(req)));
 app.post('/api/projects/:id/dossier/capabilities/:skillId/reviews',async req=>{
  const p=await project(req),b=req.body,keys=['requestId','basisId','expectedReviewRevision','decision','comment'];
  exactKeys(b,keys,keys);requestId(b.requestId);revision(b.expectedReviewRevision);
  requireThat(typeof b.basisId==='string'&&/^[0-9a-f]{64}$/.test(b.basisId),'BASIS','评审需要当前证据标识',400);
  requireThat(['accepted','needs_revision'].includes(b.decision),'DECISION','请选择可采用或需改进',400);
  boundedString(b.comment,'评审意见',2000);
  return integration.capabilities.review(p,req.params.skillId,b,req.user.id);
 });
}
