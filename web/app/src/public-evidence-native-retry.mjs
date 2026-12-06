import {isDeepStrictEqual as same} from 'node:util'
import {digest} from './dossier/contract.mjs'

// Inputs are DB/worker server data; this module is not a request-body parser.
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const str=v=>typeof v==='string'&&v.length>0
const badCode='WORKFLOW_POLICY_INVALID'
const badMessage='官方引用与实际读取的原文不匹配。'
const authenticated=new WeakMap()
function originalArchive(archive,attempt,head,task,inputPacket){
 const p=archive?.proof
 if(!p||!Number.isSafeInteger(p.eventCount)||p.eventCount<1||typeof archive.prompt!=='string'||typeof archive.response!=='string'||
  !Array.isArray(archive.materialReads)||!Array.isArray(archive.webReads)||
  !same(archive.execution,attempt.receipt)||
  digest(archive.prompt)!==p.promptHash||digest(archive.response)!==p.responseHash)return false
 const marker='\n任务数据：',i=archive.prompt.lastIndexOf(marker)
 if(i<0||!inputPacket)return false
 try{
  const saved=JSON.parse(archive.prompt.slice(i+marker.length))
  return saved?.task?.id===task.taskId&&Array.isArray(saved.evidence)&&same(saved,inputPacket)
 }catch{return false}
}
// The server may call this only with freshly read DB rows and server-owned replay.
// Packet supplied here is the exact reconstruction from the frozen worker context, never client data.
export async function authenticatePublicEvidenceFailure({replay,head,task,attempt,policySnapshot,inputPacket}={}){
 if(typeof replay!=='function'||!str(attempt?.id)||!str(attempt?.receipt?.sessionId)||policySnapshot?.revision!==head?.policyRevision)return null
 const artifact=await replay({attemptId:attempt.id,role:'research',sessionId:attempt.receipt.sessionId,
    policyRevision:head.policyRevision,policySnapshot,expectedExecution:attempt.receipt})
 if(!originalArchive(artifact,attempt,head,task,inputPacket))return null
 authenticated.set(artifact,structuredClone({head,task,attempt,artifact}))
 return artifact
}
const eq=(a,b)=>a!==null&&a!==undefined&&a===b
export function publicEvidenceRetryGrant({head,task,attempt,archive,context,approvedDependencies,continuation=null}={}){
 if(head?.latest!==true||head.jobState!=='partial'||head.runState!=='partial'||head.continuationId!==continuation||
  !['projectId','ownerId','jobId','planHash','inputHash','dossierHash','instructionHash'].every(k=>str(head[k])&&eq(context?.[k],head[k]))||
  !['outlineVersion','policyRevision'].every(k=>Number.isInteger(head[k])&&eq(context[k],head[k]))||
  !str(task?.taskId)||task.jobId!==head.jobId||task.state!=='blocked'||task.blockReason!=='research_failed'||
  task.researchCount!==1||task.reviewCount!==0||task.revision!==0||task.candidateId!==null||task.reviewId!==null||
  !Array.isArray(task.dependencies)||!Array.isArray(approvedDependencies)||new Set(task.dependencies).size!==task.dependencies.length||
  approvedDependencies.length!==task.dependencies.length||
  task.dependencies.some(id=>approvedDependencies.filter(dep=>dep.taskId===id&&dep.state==='approved'&&dep.savedReviewDecision==='pass').length!==1)||
  !str(attempt?.id)||attempt.jobId!==head.jobId||attempt.taskId!==task.taskId||attempt.role!=='research'||attempt.revision!==task.revision||
  attempt.state!=='failed'||attempt.latestForTask!==true||attempt.totalTaskAttempts!==1||attempt.result!==null||
  attempt.failure?.code!==badCode||attempt.failure?.message!==badMessage||attempt.failure?.uncertain!==false)return null;
 const r=attempt.receipt, p=archive?.proof;
 if(r?.scope!=='section-agent'||r.outcome!=='completed'||r.role!=='research'||r.attemptId!==attempt.id||
  r.sessionId!=='section-research-'+attempt.id||r.requestedPolicyRevision!==head.policyRevision||r.formatRetry||
  !r.parent?.requests?.length||!r.calls?.length||!r.webFetches?.length||
  !authenticated.has(archive)||!same(authenticated.get(archive),{head,task,attempt,artifact:archive})||p?.attemptId!==attempt.id||p.role!=='research'||p.projectId!==head.projectId||
  p.sessionId!==r.sessionId||p.policyRevision!==head.policyRevision||
  ![p.promptHash,p.responseHash,p.transcriptHash].every(sha))return null;
 for(const key of ['promptHash','responseHash']){
   // The authentic worker verifies the stored archive; if the DB row also
   // declares an archive hash it must agree. Never trust conflicting identity.
   if(attempt.failure[key]!=null&&attempt.failure[key]!==p[key])return null;
 }
 return {mode:'public-evidence-native-research-once',jobId:head.jobId,taskId:task.taskId,sourceAttemptId:attempt.id,
  projectId:head.projectId,ownerId:head.ownerId,outlineVersion:head.outlineVersion,policyRevision:head.policyRevision,
  inputHash:head.inputHash,planHash:head.planHash,dossierHash:head.dossierHash,instructionHash:head.instructionHash,
  revision:task.revision,researchCountBefore:1,reviewCountBefore:0,promptHash:p.promptHash,responseHash:p.responseHash,
  transcriptHash:p.transcriptHash};
}
export function publicEvidenceRetryPromptSuffix({approvedHostsByCategory,rejectedSourcePositions=[]}={}){
 if(!approvedHostsByCategory||Object.getPrototypeOf(approvedHostsByCategory)!==Object.prototype||
  !Array.isArray(rejectedSourcePositions))throw new TypeError('使用服务端来源策略生成提示词');
 const host=/^(?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+[a-z0-9](?:[a-z0-9-]{0,62})$/i;
 const matrix=Object.entries(approvedHostsByCategory).map(([category,hosts])=>{
  if(!/^[a-zA-Z0-9_\u3400-\u9FFF-]{1,50}$/.test(category)||!Array.isArray(hosts)||hosts.some(h=>typeof h!=='string'||!host.test(h)))throw new TypeError('来源类别或主机不合法');
  return [category,[...new Set(hosts.map(h=>h.toLowerCase()))].sort()];
 });
 const ord=[...new Set(rejectedSourcePositions)];
 if(ord.some(i=>!Number.isSafeInteger(i)||i<0))throw new TypeError('来源位置不合法');
 return [
  '这是原节研究的一次有限重试；旧响应没有被采纳，不得直接复用旧引用或编号。',
  '导航、搜索摘要和其他站点转载不算已读正文。每条外部引用必须使用本会话实际读取的同一准确 URL；按来源类别使用平台核准的主机。',
  'quote 只截取该次响应正文中连续的一小段，逐字复制。不得拼接两段、加省略号、摘要改写、跨页面混合，或拿标题当正文。',
  '找不到符合相应类别的来源，或不能核对一段连续原文时，不构造来源或编号；将未被验证、无其他证据支撑的具体项目判断写入 finding.gaps。',
  '已核实的材料仍按原证据合同如实保留；不能凭空断言政策、投资、约束或事实，再另行补一个出处。',
  '按原 schema 仅返回一个完整 JSON 对象；不添加 Markdown 或过程说明。',
  '服务端已核准的来源类别与主机（空数组表示此次无可用主机；不扩大现有平台名单）：'+JSON.stringify(Object.fromEntries(matrix)),
  ...(ord.length?['旧响应中被拒绝的来源下标（从零开始，仅作上次失败定位）：'+JSON.stringify(ord)]:[]),
 ].join('\n');
}

// Non-mutating diagnostic: the caller supplies exact stock validator and reference projection.
// Out-of-contract URLs/quotes are never returned as admissible evidence. Continue to run stock
// sectionCandidate independently on the next native response.
export function diagnosePublicEvidenceFailure({archive,candidate,firstPublicEvidenceIndex,verifyOne,classify}={}){
 if(!same(authenticated.get(archive)?.artifact,archive)||!candidate||!Array.isArray(candidate.policySources)||
  !Array.isArray(candidate.externalSources)||!Array.isArray(candidate.finding?.conclusions)||
  !Number.isSafeInteger(firstPublicEvidenceIndex)||firstPublicEvidenceIndex<0||typeof verifyOne!=='function')return null
 const indices=new Map()
 const out=[]
 let offset=firstPublicEvidenceIndex
 for(const [category,sources] of [['policySources',candidate.policySources],['externalSources',candidate.externalSources]]){
   for(const [sourceIndex,source] of sources.entries()){
    const evidenceIndex=offset++
    if(verifyOne(category,source,archive.webReads)===true)continue
    const why=typeof classify==='function'?classify(category,source,archive.webReads):null
    const tagged={category,sourceIndex,evidenceIndex,host:null,reason:typeof why==='string'?why:'stock-source-rejected',
      sourceQuoteHash:typeof source?.quote==='string'?digest(source.quote):null,conclusionIndexes:[]}
    try{tagged.host=new URL(source.url).hostname}catch{}
    indices.set(evidenceIndex,tagged)
    out.push(tagged)
   }
 }
 for(const [conclusionIndex,c] of candidate.finding.conclusions.entries())for(const idx of new Set(c?.evidenceIndexes??[])){
   if(indices.has(idx))indices.get(idx).conclusionIndexes.push(conclusionIndex)
 }
 return out
}

