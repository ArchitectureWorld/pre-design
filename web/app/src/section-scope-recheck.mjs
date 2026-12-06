import {z} from 'zod'
import {verifiedResearchSource} from './research-matrix.mjs'
import {digest} from './dossier/contract.mjs'
import {casePublicationTier} from './case-source-priority.mjs'
import {listFinalGroundingArchives,matchesGroundingArchiveProof} from './section-final-grounding-source.mjs'
import {decodeLayoutResponse} from './layout-library/response.mjs'
import {decodeSectionResearchResponse} from './section-response.mjs'
import {officialPolicyUrl,verifiedPublicSources,verifiedPolicySources} from './policy-evidence.mjs'

const invalid=message=>Object.assign(new Error(message),{statusCode:409,code:'SECTION_SCOPE_RECHECK'})

export function checkedScopeFinding(document,scope){
 const rows=document?.finding?.conclusions
 if(!Array.isArray(rows)||rows.length!==scope.claims.length||rows.some((c,i)=>c?.originalIndex!==i)){
  throw invalid('按原判断的零起始编号逐一核对，每项须有且仅有一个结果。')
 }
 return {...document,finding:{...document.finding,conclusions:rows.map(({originalIndex,...conclusion})=>conclusion)}}
}

// Anchor a new user instruction to the original paid study, including across no-call replays.
export async function scopeRecheckSource(db,projectId,jobId,taskId){
 const {rows:[row]}=await db.query(`WITH RECURSIVE chain AS (
 SELECT job_id,resume_from,project_id,policy_revision,owner_id,plan_hash,outline_version,0 AS depth,ARRAY[job_id] AS visited
 FROM pd_section_agent_runs WHERE job_id=$2 AND project_id=$1
 UNION ALL SELECT r.job_id,r.resume_from,r.project_id,r.policy_revision,r.owner_id,r.plan_hash,r.outline_version,n.depth+1,n.visited||r.job_id FROM chain n
 JOIN pd_section_agent_runs r ON r.job_id=n.resume_from AND r.project_id=n.project_id AND r.policy_revision=n.policy_revision
   AND r.owner_id=n.owner_id AND r.plan_hash=n.plan_hash AND r.outline_version=n.outline_version
 WHERE n.depth<64 AND NOT r.job_id=ANY(n.visited)
 ) SELECT j.id,j.payload,j.policy_snapshot,t.revision AS section_revision,checked.archived_job,checked.archived_attempt
 FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
 JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3
 JOIN LATERAL (
   SELECT f.job_id AS archived_job,f.id AS archived_attempt
   FROM chain ancestor JOIN pd_section_agent_tasks checkpoint ON checkpoint.job_id=ancestor.job_id AND checkpoint.task_id=t.task_id
   JOIN pd_section_agent_attempts f ON f.id=checkpoint.final_grounding_replay_attempt_id AND f.job_id IN (SELECT job_id FROM chain)
    AND f.task_id=t.task_id AND f.revision=t.revision AND f.role='research' AND f.state='failed'
   WHERE checkpoint.final_grounding_replay_attempt_id IS NOT NULL AND checkpoint.revision=t.revision
    AND checkpoint.state=t.state AND checkpoint.block_reason=t.block_reason AND checkpoint.research_count=t.research_count AND checkpoint.review_count=t.review_count
    AND checkpoint.candidate_id IS NULL AND checkpoint.review_id IS NULL
    AND NOT EXISTS (
     SELECT 1 FROM chain recent LEFT JOIN pd_section_agent_tasks latest ON latest.job_id=recent.job_id AND latest.task_id=t.task_id
     WHERE recent.depth<ancestor.depth AND (
      latest.task_id IS NULL OR latest.state IS DISTINCT FROM t.state OR latest.block_reason IS DISTINCT FROM t.block_reason
      OR latest.revision IS DISTINCT FROM t.revision OR latest.research_count IS DISTINCT FROM t.research_count
      OR latest.review_count IS DISTINCT FROM t.review_count OR latest.candidate_id IS NOT NULL OR latest.review_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM pd_section_agent_attempts live WHERE live.job_id=recent.job_id AND live.task_id=t.task_id)
     )
    )
   ORDER BY ancestor.depth LIMIT 1
 ) checked ON TRUE
 WHERE j.id=$2 AND j.project_id=$1 AND j.kind='workflow' AND j.status IN ('partial','failed')
 AND r.continuation_id IS NULL AND t.state='blocked' AND t.block_reason='grounding_replay_failed'
 AND t.candidate_id IS NULL AND t.review_id IS NULL`,[projectId,jobId,taskId])
 if(!row){
  const {rows:[paid]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot,j.policy_snapshot->>'revision' AS revision,
    a.id AS retry_id,a.receipt FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
    JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3
    JOIN LATERAL(SELECT * FROM pd_section_agent_attempts x WHERE x.job_id=j.id AND x.task_id=t.task_id ORDER BY x.started_at DESC LIMIT 1)a ON a.revision=t.revision
    WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('failed','partial') AND r.continuation_id IS NULL
     AND t.state='blocked' AND t.block_reason='research_failed' AND t.candidate_id IS NULL AND t.review_id IS NULL
     AND jsonb_typeof(j.payload->'scopedResearch'->$3)='object' AND NOT ((j.payload->'scopedResearch'->$3)?'reconciliation')
     AND a.role='research' AND a.state='failed' AND a.failure->>'uncertain'='false' AND a.failure->>'code' IN ('SECTION_INVALID','SECTION_SCOPE_RECHECK','WORKFLOW_RESEARCH_INVALID','WORKFLOW_POLICY_INVALID','DOSSIER_QUOTE','DOSSIER_SOURCE')
     AND a.receipt->>'scope'='section-agent' AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'outcome'='completed'
     AND a.receipt->>'requestedPolicyRevision'=r.policy_revision::text`,[projectId,jobId,taskId])
  if(paid)return {...paid,revision:Number(paid.revision),previous:paid.payload.scopedResearch[taskId]}
  const {rows:[missing]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot,a.receipt,a.id AS paid_id,tech.receipt->'proof' AS proof
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3 AND t.state='blocked' AND t.block_reason='research_failed'
   JOIN pd_section_agent_attempts tech ON tech.job_id=j.id AND tech.task_id=t.task_id AND tech.revision=t.revision AND tech.state='failed'
   JOIN pd_section_agent_attempts a ON a.job_id=r.resume_from AND a.id::text=tech.receipt->>'sourceAttemptId' AND a.task_id=t.task_id AND a.revision=t.revision
   WHERE j.id=$2 AND j.project_id=$1 AND j.status='partial' AND r.continuation_id IS NULL AND t.candidate_id IS NULL
    AND j.payload->'scopedResearch'->$3?'reconciliation' AND NOT (j.payload->'scopedResearch'->$3?'savedAnswer')
    AND tech.receipt->>'scope'='scoped-answer-replay' AND tech.failure->>'uncertain'='false' AND a.role='research'
    AND a.state='failed' AND a.receipt->>'outcome'='completed' AND a.receipt->>'attemptId'=a.id::text
    AND tech.receipt#>>'{proof,projectId}'=j.project_id::text AND tech.receipt#>>'{proof,attemptId}'=a.id::text`,[projectId,jobId,taskId])
  if(missing){
   const old=missing.payload.scopedResearch[taskId]
   return {...missing,revision:missing.policy_snapshot.revision,missingRows:true,archive:{originalCount:old.claims.length,
    finalAttemptId:old.archiveAttemptId,finalIdentity:{promptHash:old.archivePromptHash}}}
  }
  // A syntax correction can yield a complete study before a later grounding reply fails.
  // Reuse the last semantically readable study as input only. It still needs fresh research and independent review.
  const {rows:[pair]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot,b.id AS basis_id,f.id AS final_id,
    f.receipt->'formatRetry' AS trace,f.receipt->>'sessionId' AS session
    FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
    JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3 AND t.state='blocked' AND t.block_reason='field_repair_failed'
    JOIN pd_section_agent_attempts b ON b.id=t.repair_attempt_id AND b.task_id=t.task_id AND b.revision=t.revision AND b.state='failed' AND b.role='research'
    JOIN pd_section_agent_attempts f ON f.id=t.repair_reply_attempt_id AND f.task_id=t.task_id AND f.revision=t.revision AND f.state='failed' AND f.role='research'
    JOIN pd_section_agent_runs fr ON fr.job_id=f.job_id AND fr.project_id=r.project_id AND fr.owner_id=r.owner_id AND fr.policy_revision=r.policy_revision AND fr.plan_hash=r.plan_hash
    JOIN pd_section_agent_runs br ON br.job_id=b.job_id AND br.project_id=r.project_id AND br.owner_id=r.owner_id AND br.policy_revision=r.policy_revision AND br.plan_hash=r.plan_hash
    WHERE j.project_id=$1 AND j.id=$2 AND j.status='partial' AND r.continuation_id IS NULL AND t.candidate_id IS NULL AND t.review_id IS NULL
    AND t.research_count>=3 AND b.receipt->>'outcome'='completed' AND b.receipt->>'scope'='section-agent' AND b.receipt->>'attemptId'=b.id::text
    AND b.receipt#>>'{formatRetry,reason}'='invalid_json' AND b.failure->>'uncertain'='false' AND f.failure->>'uncertain'='false'
    AND f.receipt->>'outcome'='completed' AND f.receipt->>'attemptId'=f.id::text AND f.receipt#>>'{formatRetry,reason}'='grounding'
    AND f.receipt#>>'{formatRetry,sourceAttemptId}'=b.id::text AND f.receipt#>>'{formatRetry,sourceJobId}'=b.job_id::text
    AND EXISTS(SELECT 1 FROM pd_section_agent_attempts local WHERE local.job_id=r.job_id AND local.task_id=t.task_id AND local.revision=t.revision AND local.role='research'
     AND local.receipt IS NULL AND local.state='failed' AND local.failure->>'code'='SECTION_REPAIR_SOURCE' AND local.failure->>'uncertain'='false')
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts other WHERE other.job_id=r.job_id AND other.task_id=t.task_id AND other.receipt IS NOT NULL)`,[projectId,jobId,taskId])
  if(pair){
   const original=pair.trace.proof,final={projectId,attemptId:pair.final_id,role:'research',sessionId:pair.session,policyRevision:pair.policy_snapshot.revision,
    promptHash:pair.trace.requestHash,responseHash:pair.trace.responseHash}
   return {...pair,revision:pair.policy_snapshot.revision,readablePair:true,archive:{originalCount:pair.trace.originalCount,sourceAttemptId:pair.basis_id,
    paidAttemptId:pair.basis_id,finalAttemptId:pair.final_id,originalIdentity:original,paidIdentity:original,finalIdentity:final}}
  }
  const {rows:[blocked]}=await db.query(`SELECT j.id,j.payload,j.policy_snapshot,j.policy_snapshot->>'revision' AS revision,
   v.id AS review_id,v.receipt AS review_receipt,v.result AS review,c.result->>'candidateHash' AS candidate_hash,f.job_id AS archived_job
   FROM jobs j JOIN pd_section_agent_runs r ON r.job_id=j.id AND r.project_id=j.project_id
   JOIN pd_section_agent_tasks t ON t.job_id=j.id AND t.task_id=$3 AND t.block_reason='review' AND t.state='blocked'
   JOIN pd_section_agent_attempts v ON v.id=t.review_id AND v.job_id=j.id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
   JOIN pd_section_agent_attempts c ON c.id=t.candidate_id AND c.task_id=t.task_id AND c.revision=t.revision AND c.state='saved'
   JOIN pd_section_agent_attempts f ON f.id::text=j.payload->'scopedResearch'->$3->>'archiveAttemptId' AND f.task_id=t.task_id
   JOIN pd_section_agent_runs archived ON archived.job_id=f.job_id AND archived.project_id=r.project_id AND archived.owner_id=r.owner_id
    AND archived.plan_hash=r.plan_hash AND archived.policy_revision=r.policy_revision AND archived.outline_version=r.outline_version
   WHERE j.id=$2 AND j.project_id=$1 AND j.status='partial' AND r.continuation_id IS NULL
   AND j.payload->'scopedResearch'->$3?'groundingEvidence' AND NOT (j.payload->'scopedResearch'->$3?'supplement')
   AND v.result->>'modelDecision'='blocked' AND v.result->>'decision'='blocked' AND v.receipt->>'outcome'='completed'
   AND v.receipt->>'scope'='section-agent' AND v.receipt->>'attemptId'=v.id::text`,[projectId,jobId,taskId])
  if(!blocked)return null
  const previous=blocked.payload.scopedResearch[taskId],archive=(await listFinalGroundingArchives(db,projectId,blocked.archived_job))
   .find(v=>v.finalAttemptId===previous.archiveAttemptId&&v.originalIdentity.responseHash===previous.originalResponseHash)
  return archive?{...blocked,revision:Number(blocked.revision),archive}:null
 }
 const archive=(await listFinalGroundingArchives(db,projectId,row.archived_job)).find(a=>a.taskId===taskId&&a.revision===row.section_revision&&a.finalAttemptId===row.archived_attempt)
 return archive?{...row,revision:row.policy_snapshot.revision,archive}:null
}

export async function prepareScopeRecheck(db,workers,project,source,request,authorizedBy){
 if(source.missingRows){
  const old=source.payload.scopedResearch[request.taskId]
  if(!request.sameTask||request.instruction!==old.instruction||request.count!==old.claims.length)throw invalid('补全核证行须沿用原范围。')
  const replay=await workers.replaySectionAttempt(project,{attemptId:source.paid_id,role:'research',sessionId:source.receipt.sessionId,
   policyRevision:source.revision,policySnapshot:source.policy_snapshot,expectedExecution:source.receipt})
  if(!matchesGroundingArchiveProof(replay.proof,source.proof))throw invalid('摘要原会话或模型策略已经变化。')
  const doc=z.object({answer:z.string().trim().min(1)}).strict().safeParse(decodeLayoutResponse(replay.response))
  if(!doc.success)throw invalid('上一回复不是可单独填补核证行的完整摘要。')
  return {...old,authorizedBy,sourceJobId:source.id,savedAnswer:{answer:doc.data.answer,attemptId:source.paid_id,responseHash:replay.proof.responseHash}}
 }
 if(source.previous){
  const prior=source.previous
  if(request.instruction!==prior.instruction||request.count!==prior.claims.length)throw invalid('复核须沿用本轮已确认的逐项口径。')
  const replay=await workers.replaySectionAttempt(project,{attemptId:source.retry_id,role:'research',sessionId:source.receipt.sessionId,
   policyRevision:source.revision,policySnapshot:source.policy_snapshot,expectedExecution:source.receipt})
  if(replay.proof.projectId!==project.id||replay.proof.attemptId!==source.retry_id||replay.proof.policyRevision!==source.revision)throw invalid('采集会话与当前项目和模型配置不一致。')
  const doc=decodeSectionResearchResponse(replay.response)
  const evidence=publicPassages(replay.webReads,doc.externalSources??[],prior.publicEvidence)
  return {...prior,authorizedBy,sourceJobId:source.id,reconciliation:{attemptId:source.retry_id,responseHash:replay.proof.responseHash},
    skillIds:doc.finding.skillIds,publicEvidence:evidence}
 }
 const {archive}=source
 if(archive.originalCount!==request.count)throw invalid('授权的判断数量和原研究回执不同。')
 async function read(attemptId,proof){
  const {rows:[a]}=await db.query('SELECT receipt FROM pd_section_agent_attempts WHERE id=$1',[attemptId])
  const old=await workers.replaySectionAttempt(project,{attemptId,role:'research',sessionId:a.receipt.sessionId,policyRevision:source.revision,policySnapshot:source.policy_snapshot,expectedExecution:a.receipt})
  if(!matchesGroundingArchiveProof(old.proof,proof))throw invalid('原模型会话和核证收执不一致。')
  return old
 }
 const [final,middle]=await Promise.all([read(archive.finalAttemptId,archive.finalIdentity),read(archive.paidAttemptId,archive.paidIdentity)])
 const data=JSON.parse(final.prompt.split('\n任务数据：').at(-1))
 if(source.readablePair){
  if(!request.sameTask)throw invalid('此类续跑须保留原任务。')
  const original=decodeSectionResearchResponse(middle.response)?.finding
  if(original?.taskId!==request.taskId||original.conclusions?.length!==request.count)throw invalid('原研究的判断数量与授权不符。')
  data.originalClaims=original.conclusions.map((c,index)=>({index,text:c.text??JSON.stringify(c)}))
 }
 if(data.task.id!==request.taskId||data.originalClaims?.length!==request.count||
   data.originalClaims.some((c,i)=>c.index!==i||typeof c.text!=='string'||!c.text.trim()))throw invalid('原判断编号与任务不一致。')
 if(request.sameTask){
  if(request.instruction!==data.task.title)throw invalid('按原任务核证须沿用确认目录中的任务原文。')
  if(!Array.isArray(data.task.skillIds))throw invalid('缺少本节冻结的专业方法目录。')
  // The prompt hash attests exactly which evidence the platform had supplied before the failed answer.
  const reads=[...middle.webReads,...final.webReads]
  const groundingEvidence=data.evidence.filter(verifiedResearchSource).map(({index,...entry})=>{
   const snapshot=entry.url&&reads.find(r=>r.url===entry.url&&r.contentHash===entry.contentHash&&digest(r.text)===entry.contentHash)
   return snapshot?{...entry,snapshot:snapshot.text}:entry
  })
  if(!source.review_id){
   const first=archive.paidAttemptId===archive.sourceAttemptId?middle:await read(archive.sourceAttemptId,archive.originalIdentity)
   const allReads=[...first.webReads,...reads]
   const citations=[]
   for(const document of [first,middle]){
    try{
     const card=decodeSectionResearchResponse(document.response)
     citations.push(...(Array.isArray(card.policySources)?card.policySources:[]),...(Array.isArray(card.externalSources)?card.externalSources:[]))
    }catch{/* A failed response cannot supply a citation; the authenticated reads are still available. */}
   }
   const known=new Set(groundingEvidence.map(e=>e.url+'\n'+e.quote))
   const compact=value=>value.normalize('NFKC').replace(/\s/gu,'')
   for(const passage of publicPassages(allReads.filter(r=>officialPolicyUrl(r.url)),citations,[])){
    const key=passage.url+'\n'+passage.quote,excerpt=compact(passage.quote)
    // Only add actual official passages overlapping at least one reported quotation on that same page.
    if(!known.has(key)&&citations.some(c=>c.url===passage.url&&typeof c.quote==='string'&&compact(c.quote).match(/.{12}/gu)?.some(bit=>excerpt.includes(bit)))){
     groundingEvidence.push({...passage,topic:'delivery'});known.add(key)
    }
   }
  }
  if(source.review_id){
   const audit=await workers.replaySectionAttempt(project,{attemptId:source.review_id,role:'review',sessionId:source.review_receipt.sessionId,
     policyRevision:source.revision,policySnapshot:source.policy_snapshot,expectedExecution:source.review_receipt})
   const against=JSON.parse(audit.prompt.split('\n任务数据：').at(-1))
   if(against.candidateHash!==source.candidate_hash||against.task.id!==request.taskId||audit.proof.projectId!==project.id||
     audit.proof.attemptId!==source.review_id)throw invalid('所补资料对应的原审核发生变化。')
   const official=publicPassages(reads.filter(r=>officialPolicyUrl(r.url)),[],[]).map(e=>({...e,topic:'delivery'}))
   const existing=new Set(against.evidence.map(e=>e.url+'\n'+e.quote))
   const extra=official.filter(e=>!existing.has(e.url+'\n'+e.quote))
   if(!extra.length)throw invalid('没有新增且可核实的官方原文，保留原阻断决定。')
   const base=against.evidence.map(({index,...e})=>groundingEvidence.find(a=>a.sourceId===e.sourceId&&a.contentHash===e.contentHash&&a.quote===e.quote)??e)
   const previous=source.payload.scopedResearch[request.taskId]
   return {...previous,sourceJobId:source.id,authorizedBy,groundingEvidence:[...base,...extra],
    supplement:{reviewAttemptId:source.review_id,reviewHash:audit.proof.responseHash,issues:source.review.issues,
     priorCandidateHash:source.candidate_hash,oldEvidenceCount:base.length,newPassageCount:extra.length}}
  }
  return {taskId:request.taskId,instruction:data.task.title,claims:data.originalClaims.map(c=>c.text),allowedSkills:data.task.skillIds,groundingEvidence,
    authorizedBy,sourceJobId:source.id,sourceAttemptId:archive.sourceAttemptId,originalResponseHash:archive.originalIdentity.responseHash,
    archiveAttemptId:archive.finalAttemptId,archivePromptHash:archive.finalIdentity.promptHash,
    reconciliation:{attemptId:archive.finalAttemptId,responseHash:archive.finalIdentity.responseHash},readUrls:[]}
 }
 const publicEvidence=[]
 let original
 try{original=decodeSectionResearchResponse(middle.response)}catch{}
 for(const [key,verify] of [['externalSources',verifiedPublicSources],['policySources',verifiedPolicySources]]){
  for(const item of Array.isArray(original?.[key])?original[key]:[]){
   // In a benchmark comparison every carry-over excerpt is an observation, including government reporting.
   const benchmarking=data.task.chapterId==='05'
   const value=benchmarking?{...item,topic:'benchmark'}:item
   try{publicEvidence.push(...(benchmarking?verifiedPublicSources:verify)([value],middle.webReads))}catch(e){if(e.code!=='WORKFLOW_POLICY_INVALID'&&e.name!=='ZodError')throw e}
  }
 }
 return {taskId:request.taskId,instruction:request.instruction,claims:data.originalClaims.map(c=>c.text),
  authorizedBy,sourceJobId:source.id,sourceAttemptId:archive.sourceAttemptId,originalResponseHash:archive.originalIdentity.responseHash,
  archiveAttemptId:archive.finalAttemptId,archivePromptHash:archive.finalIdentity.promptHash,publicEvidence,
  readUrls:[...new Set(middle.webReads.map(r=>r.url))]}
}

function publicPassages(reads, proposed, previous){
 const entries=new Map(previous.map(e=>[e.url+'\n'+e.quote,e]))
 for(const read of reads){
  if(!officialPolicyUrl(read.url)&&!casePublicationTier(read.url)||!read.text||digest(read.text)!==read.contentHash)continue
  const details=proposed.find(item=>item.url===read.url),host=new URL(read.url).hostname
  // Preserve verbatim contiguous passages and offsets from the platform's own fetched text.
  const lines=read.text.split(/\r?\n/u),title=details?.title??host
  let total=0
  for(const line of lines){
   const paragraph=line.trim()
   if(paragraph.length<20||!/[。，；！？：%％]|\d.{0,12}\d/u.test(paragraph))continue
   for(let start=0;start<paragraph.length&&total<22000;start+=950){
    const quote=paragraph.slice(start,start+1100)
    if(quote.length<12)continue
    const key=read.url+'\n'+quote
    if(entries.has(key))continue
    entries.set(key,{kind:'official_public',topic:'benchmark',sourceTier:casePublicationTier(read.url)??'supplementary',
     url:read.url,title,filename:title,publisher:host,quote,summary:title,locator:host+' · 原文字符 '+read.text.indexOf(quote),
     sourceId:'public:'+digest(key),contentHash:read.contentHash,retrievedAt:read.retrievedAt,snapshot:read.text})
    total+=quote.length
   }
  }
 }
 return [...entries.values()]
}

const assessment=z.object({originalIndex:z.number().int().nonnegative(),statement:z.string().trim(),internalNote:z.union([z.string().trim(),z.array(z.string().trim().min(1))]),
 evidenceIndexes:z.array(z.number().int().nonnegative())}).strict()
export function reconciledScopeFinding(raw,scope){
 const row=scope.groundingEvidence?assessment.extend({kind:z.enum(['fact','proposal','inference']),assumptions:z.array(z.string().trim().min(1))}):assessment
 const evidence=scope.groundingEvidence??scope.publicEvidence
 const answer=z.string().trim().min(1)
 const doc=z.object({answer:scope.savedAnswer?answer.optional():answer,assessments:z.array(row),...(scope.allowedSkills?{skillIds:z.array(z.string())}:{})}).strict().parse(raw)
 if(scope.savedAnswer&&doc.answer!==undefined&&doc.answer!==scope.savedAnswer.answer)throw invalid('本次填补核证行须保留已归档的摘要。')
 if(scope.allowedSkills&&(scope.allowedSkills.length&&!doc.skillIds.length||new Set(doc.skillIds).size!==doc.skillIds.length||doc.skillIds.some(id=>!scope.allowedSkills.includes(id))))throw invalid('本次实际使用的方法须由模型在冻结目录内选择。')
 if(doc.assessments.length!==scope.claims.length)throw invalid('提交的结果未逐项覆盖原判断。')
 const gaps=[],internalOnly=[]
 const conclusions=doc.assessments.map((c,i)=>{
  const notes=Array.isArray(c.internalNote)?c.internalNote:c.internalNote?[c.internalNote]:[]
  if(c.originalIndex!==i||!!c.statement!==!!c.evidenceIndexes.length||(!c.statement&&!notes.length)||
    new Set(c.evidenceIndexes).size!==c.evidenceIndexes.length||c.evidenceIndexes.some(n=>!evidence[n]||scope.groundingEvidence&&!verifiedResearchSource(evidence[n])))throw invalid('核对结果缺少原编号、公开引文或内部待核说明。')
  gaps.push(...notes)
  if(c.statement)return {kind:c.kind??'fact',text:c.statement,evidenceIndexes:c.evidenceIndexes,assumptions:c.assumptions??[]}
  internalOnly.push(i)
  return {kind:'internal_note',text:notes[0],evidenceIndexes:[],assumptions:[]}
 })
 return {internalOnly,finding:{taskId:scope.taskId,skillIds:doc.skillIds??scope.skillIds,status:internalOnly.length===conclusions.length?'insufficient':gaps.length?'conditional':'supported',
  answer:scope.savedAnswer?.answer??doc.answer,conclusions,gaps}}
}


export async function scopedAnswerSource(db,projectId,jobId){
 const {rows:[a]}=await db.query(`SELECT a.id AS "attemptId",a.job_id AS "jobId",a.task_id AS "taskId",a.revision,
   a.receipt,t.research_count AS count
  FROM jobs j JOIN pd_section_agent_tasks t ON t.job_id=j.id JOIN pd_section_agent_runs r ON r.job_id=t.job_id AND r.project_id=j.project_id
  JOIN pd_section_agent_attempts a ON a.task_id=t.task_id AND a.revision=t.revision AND (a.job_id=t.job_id OR
    a.job_id=r.resume_from AND a.id::text=j.payload#>>'{sectionRecovery,scopedAnswer,attemptId}' AND EXISTS(
      SELECT 1 FROM pd_section_agent_attempts tech WHERE tech.job_id=j.id AND tech.task_id=t.task_id AND tech.role='research' AND tech.revision=t.revision
      AND tech.state='failed' AND tech.failure->>'uncertain'='false' AND tech.failure->>'code'='SECTION_INVALID'
      AND tech.receipt->>'scope'='scoped-answer-replay' AND tech.receipt->>'sourceAttemptId'=a.id::text AND tech.receipt->>'sourceJobId'=a.job_id::text)
    AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts newcall WHERE newcall.job_id=j.id AND newcall.task_id=t.task_id AND newcall.receipt->>'scope'='section-agent'))
  WHERE j.project_id=$1 AND j.id=$2 AND j.kind='workflow' AND j.status IN ('partial','failed') AND t.state='blocked' AND t.block_reason='research_failed'
  AND j.payload->'scopedResearch'->t.task_id?'reconciliation' AND t.candidate_id IS NULL AND t.authorized_review_revision IS NULL
  AND a.role='research' AND a.state='failed' AND a.result IS NULL AND a.failure->>'uncertain'='false'
  AND a.failure->>'code' IN ('SECTION_MODEL_FAILED','SECTION_SCOPE_RECHECK','SECTION_INVALID','WORKFLOW_RESEARCH_INVALID')
  AND a.receipt->>'scope'='section-agent' AND a.receipt->>'outcome'='completed' AND a.receipt->>'attemptId'=a.id::text
  AND a.receipt->>'sessionId'='section-research-'||a.id::text AND a.receipt->>'requestedPolicyRevision'=j.policy_snapshot->>'revision'
  ORDER BY a.started_at DESC LIMIT 1`,[projectId,jobId])
 return a??null
}
