// Project evidence is derived from published objects and the attempts they reference.
// A card's methods, the independent decision on that card, and a tool measurement have different scopes.
import {isDeepStrictEqual} from 'node:util'
import {digest, requireThat} from './contract.mjs'
import {workflowFingerprint} from '../workflow-contract.mjs'
import {verifiedCalculation} from '../section-calculation.mjs'

const rows=async(db,sql,params)=>(await db.query(sql,params)).rows
const isHash=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const evidenceKinds=['declarations','modelReviews','references','executions','businessReviews']

function dossierEvidence(current,projectId,add){
  const snapshot=current.snapshot
  const base=snapshot?.projectId===projectId&&isHash(snapshot.snapshotHash)?{dossierRevision:snapshot.revision,snapshotHash:snapshot.snapshotHash}:null
  const archived=new Map(base&&!current.hasUnmergedInputs?snapshot.sources.map(s=>[s.sourceId,s.sha256]):[])
  const sourceHashes=new Map()
  for(const source of current.inventory){
    if(!isHash(source.sha256))continue
    sourceHashes.set(source.sourceId,source.sha256)
    if(source.kind==='material')add('D01','executions',{scope:'原件已登记',sourceId:source.sourceId,sourceHash:source.sha256,title:source.name,
      ...(archived.get(source.sourceId)===source.sha256?base:{})})
  }
  if(!base)return
  const published={...base,...(snapshot.jobId?{jobId:snapshot.jobId}:{})}
  for(const task of current.tasks.filter(task=>task.status==='current'&&task.dossierRevision===snapshot.revision)){
    add('D09','executions',{scope:'当前总档的冻结任务资料包',...base,taskId:task.id,...(task.jobId?{jobId:task.jobId}:{})})
  }
  if(current.hasUnmergedInputs)return
  add('D07','executions',{scope:'已保存总档快照',...published})
  if(snapshot.jobId&&snapshot.revision>1&&isHash(snapshot.previousHash))add('D08','executions',{scope:'增量整理后的快照',...published})
  for(const coverage of snapshot.coverage){
    if(coverage.state==='read_segments'&&sourceHashes.get(coverage.sourceId)===coverage.sourceHash)
      add('D02','executions',{scope:'已读取原件片段',...base,sourceId:coverage.sourceId,sourceHash:coverage.sourceHash})
  }
  const verified=snapshot.records.filter(r=>r.status==='active'&&r.evidence?.quote&&isHash(r.evidence.sourceHash)&&sourceHashes.get(r.evidence.sourceId)===r.evidence.sourceHash)
  if(verified.length)add('D05','executions',{scope:'当前有效条目的摘录与来源绑定',...base,recordCount:verified.length})
}

async function sectionRows(db,projectId,run){
  return rows(db,`WITH valid_attempts AS (
    SELECT a.id,a.job_id,a.role,a.task_id,a.result,a.receipt->>'sessionId' AS session_id,a.receipt->'calculations' AS calculations
    FROM pd_section_agent_attempts a JOIN pd_section_agent_runs origin ON origin.job_id=a.job_id
    WHERE origin.project_id=$1 AND origin.input_hash=$3 AND a.state='saved'
      AND a.receipt->>'scope'='section-agent' AND a.receipt->>'outcome'='completed' AND a.receipt->>'role'=a.role AND a.receipt->>'attemptId'=a.id::text
      AND NULLIF(a.receipt->>'sessionId','') IS NOT NULL
      AND NULLIF(a.receipt#>>'{actualRoute,provider}','') IS NOT NULL AND NULLIF(a.receipt#>>'{actualRoute,model}','') IS NOT NULL
      AND a.receipt#>'{parent,requests,0}' IS NOT NULL
  )
  SELECT t.task_id,t.spec->'skillIds' AS allowed,t.state,
    a.id AS attempt_id,a.job_id AS research_job,a.result#>'{finding,skillIds}' AS used,a.result#>>'{finding,taskId}' AS finding_task,
    a.result#>>'{finding,status}' AS finding_status,a.result->>'candidateHash' AS candidate_hash,
    a.result->'calculations' AS candidate_calculations,a.calculations AS tool_calculations,
    v.id AS review_id,v.job_id AS review_job,v.result->>'decision' AS decision
  FROM pd_section_agent_tasks t
  JOIN valid_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.role='research'
  LEFT JOIN valid_attempts v ON v.id=t.review_id AND v.role='review' AND v.task_id=t.task_id AND v.session_id<>a.session_id
  WHERE t.job_id=$2 ORDER BY t.position`,[projectId,run.job_id,run.input_hash])
}

async function sectionWebEvidence(db,projectId,run,add){
  const snapshots=await rows(db,`SELECT t.task_id,a.id AS attempt_id,a.job_id,coalesce(original.job_id,a.job_id) AS source_job,original.id AS source_attempt,
      a.result->>'candidateHash' AS candidate_hash,e->>'url' AS url,e->>'title' AS title,e->>'sourceId' AS source_id,
      e->>'contentHash' AS source_hash,e->>'retrievedAt' AS retrieved_at,
      CASE WHEN a.job_id=t.job_id AND a.receipt->>'scope'='section-agent' AND a.receipt->>'role'='research'
        AND a.receipt->>'outcome'='completed' AND a.receipt->>'attemptId'=a.id::text
        AND a.receipt->>'sessionId'='section-research-'||a.id::text
        AND a.receipt#>'{parent,requests,0}' IS NOT NULL AND NULLIF(a.receipt#>>'{actualRoute,model}','') IS NOT NULL
        THEN a.receipt->'webFetches' END AS fetches
    FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id AND a.task_id=t.task_id AND a.role='research' AND a.state='saved'
    JOIN pd_section_agent_runs origin ON origin.job_id=a.job_id AND origin.project_id=$1 AND origin.outline_version=$3
    LEFT JOIN (pd_section_agent_attempts original JOIN pd_section_agent_runs source ON source.job_id=original.job_id AND source.project_id=$1)
      ON a.receipt->>'scope'='section-replay' AND original.id::text=a.receipt->>'sourceAttemptId' AND original.job_id::text=a.receipt->>'sourceJobId'
      AND original.task_id=t.task_id AND original.role='research' AND original.receipt->>'outcome'='completed'
      AND a.receipt#>>'{proof,projectId}'=$1::text AND a.receipt#>>'{proof,sessionId}'=original.receipt->>'sessionId'
    CROSS JOIN LATERAL jsonb_array_elements(a.result->'evidence') e
    WHERE t.job_id=$2 AND (a.receipt->>'scope'='section-agent' OR original.id IS NOT NULL)
      AND a.result#>>'{finding,taskId}'=t.task_id AND a.result->>'candidateHash' ~ '^[0-9a-f]{64}$'
      AND e->>'kind' IN ('official_policy','official_public') AND e->>'url' ~ '^https?://'
      AND e->>'contentHash'=encode(sha256(convert_to(e->>'snapshot','UTF8')),'hex')
      AND length(regexp_replace(e->>'quote','[[:space:]]','','g'))>=12
      AND strpos(regexp_replace(e->>'snapshot','[[:space:]]','','g'),regexp_replace(e->>'quote','[[:space:]]','','g'))>0
    ORDER BY t.position,e->>'sourceId'`,[projectId,run.job_id,run.outline_version])
  const seen=new Set()
  for(const source of snapshots){
    const base={jobId:run.job_id,outlineVersion:run.outline_version,taskId:source.task_id,candidateHash:source.candidate_hash,
      attemptId:source.attempt_id,sourceJobId:source.source_job,...(source.source_attempt?{sourceAttemptId:source.source_attempt}:{}),
      url:source.url,sourceHash:source.source_hash}
    // Snapshot review targets from previous releases keep their identity and original human feedback.
    add('R02','references',{scope:'研究卡引用的已核网页快照和引文',...base,sourceId:source.source_id,title:source.title,recordedAt:source.retrieved_at},'executions')
    for(const fetch of source.fetches??[]){
      if(fetch?.tool!=='web_fetch'||fetch.attemptId!==source.attempt_id||fetch.sessionId!=='section-research-'+source.attempt_id
        ||typeof fetch.callId!=='string'||!fetch.callId||!Number.isSafeInteger(fetch.requestSeq)||fetch.requestSeq<0
        ||!Number.isSafeInteger(fetch.resultSeq)||fetch.resultSeq<=fetch.requestSeq||!Number.isFinite(Date.parse(fetch.retrievedAt))
        ||fetch.url!==source.url||fetch.contentHash!==source.source_hash)continue
      const key=source.attempt_id+'/'+fetch.callId
      if(seen.has(key))continue
      seen.add(key)
      add('R02','executions',{scope:'本节实际读取公开网页',...base,callId:fetch.callId,tool:fetch.tool,requestSeq:fetch.requestSeq,resultSeq:fetch.resultSeq,recordedAt:fetch.retrievedAt})
    }
  }
}

function sectionEvidence(run,sections,add){
  for(const row of sections){
    if(row.finding_task!==row.task_id||!isHash(row.candidate_hash))continue
    const base={jobId:run.job_id,taskId:row.task_id,outlineVersion:run.outline_version,candidateHash:row.candidate_hash}
    const declaration={scope:'逐节研究卡声明选用',...base,attemptId:row.attempt_id,sourceJobId:row.research_job,status:row.finding_status}
    const used=(row.used??[]).filter(id=>row.allowed?.includes(id))
    for(const id of used)add(id,'declarations',declaration)
    for(const calculation of row.tool_calculations??[]){
      if(!calculation?.callId||!calculation.steps?.length)continue
      const {callId,...record}=calculation
      if(!verifiedCalculation(record)||!row.candidate_calculations?.some(c=>isDeepStrictEqual(c,calculation)))continue
      add('R04','executions',{scope:'参数化复算工具收执',...base,attemptId:row.attempt_id,sourceJobId:row.research_job,
        callId:calculation.callId,calculationHash:calculation.hash,title:calculation.title,inputs:calculation.inputs,steps:calculation.steps})
    }
    if(!row.review_id||!['pass','revise','blocked'].includes(row.decision))continue
    const review={scope:'独立模型对本节研究卡的审核',...base,attemptId:row.review_id,sourceJobId:row.review_job,decision:row.decision}
    for(const id of used)add(id,'modelReviews',review)
    add('Q04','modelReviews',review)
  }
}

async function currentDraft(db,projectId,outline,fingerprint){
  const [draft]=await rows(db,`SELECT d.id,d.job_id,d.version,d.outline_version,
    d.document->'research'->'findings' AS findings,d.document#>'{research,plan,tasks}' AS tasks,
    d.document#>>'{research,jobId}' AS research_job, jsonb_array_length(COALESCE(d.document->'blocks','[]')) AS block_count,
    d.document#>'{clientReport,skills}' AS writer_skills,NULLIF(btrim(d.document#>>'{clientReport,title}'),'') AS report_title,
    jsonb_array_length(COALESCE(d.document->'chapters','[]')) AS chapter_count,
    jsonb_path_exists(d.document,'$.blocks[*].sectionText ? (@.type() == "string" && @ != "")') AS section_text,
    jsonb_path_exists(d.document,'$.blocks[*].internalNotes[*] ? (@.type() == "string" && @ != "")') AS internal_notes,
    jsonb_path_exists(d.document,'$.blocks[*].items[*] ? (exists (@.id) && exists (@.presentation.layout))') AS page_scripts
    FROM (SELECT * FROM workflow_drafts WHERE project_id=$1 ORDER BY version DESC LIMIT 1) d
    JOIN jobs j ON j.project_id=d.project_id AND j.id=d.job_id AND j.kind='workflow'
    WHERE d.outline_version=$2 AND d.input_hash=$3 AND j.payload->>'inputFingerprint'=$4`,
  [projectId,outline.version,outline.currentInputHash,fingerprint])
  return draft
}

async function draftEvidence(db,projectId,draft,hasRun,add){
  const base={draftId:draft.id,draftVersion:draft.version,jobId:draft.job_id,outlineVersion:draft.outline_version}
  if(draft.writer_skills?.includes('W01')&&draft.report_title&&draft.chapter_count>0)
    add('W01','executions',{scope:'已保存报告名称与章节结构',...base,title:draft.report_title})
  if(draft.writer_skills?.includes('W02')&&draft.section_text)
    add('W02','executions',{scope:'已保存节正文',...base,blockCount:draft.block_count})
  if(draft.writer_skills?.includes('W03')&&draft.internal_notes)
    add('W03','executions',{scope:'稿件中已保存内部备注',...base})
  if(draft.writer_skills?.includes('V09')&&draft.page_scripts)
    add('V09','executions',{scope:'已保存带呈现方式的条目页脚本',...base})
  if(!hasRun&&draft.research_job===draft.job_id){
    const allowed=new Map((draft.tasks??[]).map(t=>[t.id,t.skillIds]))
    for(const f of draft.findings??[])for(const id of f.skillIds??[]){
      if(allowed.get(f.taskId)?.includes(id))add(id,'declarations',{scope:'合并写稿作业中的研究卡声明',...base,taskId:f.taskId,status:f.status})
    }
  }
  const [approval]=await rows(db,`SELECT result FROM workflow_approvals
    WHERE project_id=$1 AND draft_id=$2 ORDER BY created_at DESC LIMIT 1`,[projectId,draft.id])
  if(approval?.result?.draftId===draft.id&&approval.result.approvedBy&&approval.result.approvedAt)
    add('W05','executions',{scope:'整稿制作交接确认',...base,recordedAt:approval.result.approvedAt})
  const [visual]=await rows(db,`SELECT v.id,v.version,v.document->>'renderedHtmlHash' AS html_hash,
      v.document->'layoutQa' AS qa,jsonb_array_length(COALESCE(v.document->'pages','[]')) AS page_count,
      (SELECT j.id FROM jobs j WHERE j.project_id=v.project_id AND j.kind='workflow' AND j.status='completed'
        AND j.result->>'visualId'=v.id::text AND j.result->>'workflowDraftId'=v.draft_id::text AND j.result->'visualVersion'=to_jsonb(v.version)
        ORDER BY j.finished_at DESC NULLS LAST,j.id DESC LIMIT 1) AS visual_job_id
    FROM (SELECT * FROM workflow_visuals WHERE project_id=$1 ORDER BY version DESC LIMIT 1) v
    LEFT JOIN layout_project_bindings b ON b.project_id=v.project_id
    WHERE v.draft_id=$2 AND (b.draft_id IS NULL OR b.draft_id=v.draft_id)
      AND v.document->'layoutBindingRevision'=to_jsonb(COALESCE(b.revision,0))`,[projectId,draft.id])
  if(!visual||!isHash(visual.html_hash)||!visual.page_count)return
  const artifact={draftId:draft.id,draftVersion:draft.version,draftJobId:draft.job_id,outlineVersion:draft.outline_version,
    ...(visual.visual_job_id?{jobId:visual.visual_job_id}:{}),visualId:visual.id,visualVersion:visual.version,htmlHash:visual.html_hash,pageCount:visual.page_count}
  add('V12','executions',{scope:'全册 HTML 组装版本',...artifact})
  const images=await rows(db,`SELECT page->>'id' AS page_id,m.prompt_id,m.output->>'sha256' AS image_hash,
      m.output->>'provider' AS provider,m.output->>'model' AS model
    FROM workflow_visuals v CROSS JOIN LATERAL jsonb_array_elements(v.document->'pages') page
    CROSS JOIN LATERAL jsonb_each(page#>'{nativeAssets,generated}') slot
    JOIN workflow_visual_media m ON m.project_id=v.project_id AND m.request_key=slot.value->>'requestKey'
      AND m.prompt_id=slot.value->>'promptId' AND m.state='completed'
    WHERE v.project_id=$1 AND v.id=$2 AND slot.key LIKE 'illustration%'
      AND m.output->>'promptId'=m.prompt_id AND m.output->>'requestKey'=m.request_key
      AND m.output->>'sha256'=slot.value->>'sha256' AND m.output->>'sha256' ~ '^[0-9a-f]{64}$'
      AND m.output->>'dataUrl'=slot.value->>'dataUrl' AND m.output->>'dataUrl' LIKE 'data:image/webp;base64,%'
      AND NULLIF(m.output->>'provider','') IS NOT NULL AND NULLIF(m.output->>'model','') IS NOT NULL
    ORDER BY page->>'id',slot.key`,[projectId,visual.id])
  for(const img of images)add('V04','executions',{scope:'当前图文已采用的生成图像',...artifact,
    pageId:img.page_id,promptId:img.prompt_id,imageHash:img.image_hash,provider:img.provider,model:img.model})
  if(visual.qa?.renderer&&visual.qa.checkedAt&&visual.qa.formats?.includes('html')&&visual.qa.pageCount===visual.page_count)
    add('Q07','executions',{scope:'已保存页面几何检查',...artifact,recordedAt:visual.qa.checkedAt})
}

export function createCapabilityView({store,registry,responsibilities,currentOutline}){
  async function view(db,p){
    const read=(sql,values)=>rows(db,sql,values)
    const current=await store.current(p,db)
    const capabilities=responsibilities.map(work=>({...work,projectEvidence:Object.fromEntries(evidenceKinds.map(key=>[key,[]])),reviewTargets:[]}))
    const byId=new Map(capabilities.map(row=>[row.id,row]))
    const add=(skillId,kind,receipt,basisKind=kind)=>{
      const row=byId.get(skillId)
      if(!row)return
      row.projectEvidence[kind].push(receipt)
      if(receipt.jobId||receipt.draftId||receipt.dossierRevision){
        const {scope,inputs,steps,title,recordedAt,...identity}=receipt
        const id=digest({projectId:p.id,skillId,kind:basisKind,identity})
        row.reviewTargets.push({...identity,scope,...(title?{title}:{}),id,reviewRevision:0})
      }
    }
    dossierEvidence(current,p.id,add)
    const outline=await currentOutline(p,read)
    async function matchesDossier(jobId){
      try{await store.assertLayoutSourceCurrent(p,jobId,db);return true}
      catch(error){if(error.code==='DOSSIER_TASK_STALE')return false;throw error}
    }
    if(outline.status==='confirmed'&&outline.inputHash===outline.currentInputHash){
      const fingerprint=workflowFingerprint(outline)
      const [run]=await read(`SELECT r.job_id,r.outline_version,r.input_hash FROM pd_section_agent_runs r
        JOIN jobs j ON j.project_id=r.project_id AND j.id=r.job_id AND j.kind='workflow'
        WHERE r.project_id=$1 AND r.outline_version=$2 AND j.payload->>'inputFingerprint'=$3
          AND j.payload->>'outlineInputHash'=$4
        ORDER BY r.sequence_id DESC LIMIT 1`,[p.id,outline.version,fingerprint,outline.currentInputHash])
      if(run&&await matchesDossier(run.job_id)){
        sectionEvidence(run,await sectionRows(db,p.id,run),add)
        await sectionWebEvidence(db,p.id,run,add)
      }
      const draft=await currentDraft(db,p.id,outline,fingerprint)
      if(draft&&await matchesDossier(draft.job_id))await draftEvidence(db,p.id,draft,!!run,add)
    }
    const prior=await read('SELECT skill_id,basis_id,payload FROM pd_capability_reviews WHERE project_id=$1 ORDER BY created_at DESC,revision DESC',[p.id])
    for(const review of prior){
      const row=byId.get(review.skill_id),target=row?.reviewTargets.find(t=>t.id===review.basis_id)
      if(!target)continue
      target.reviewRevision=Math.max(target.reviewRevision,review.payload.revision)
      row.projectEvidence.businessReviews.push(review.payload)
    }
    return {version:'r6',matrix:registry,chapters:registry.chapters.map(c=>c.id),capabilities,
      progress:{revision:current.revision,latestJob:current.jobs[0]??null,hasUnmergedInputs:current.hasUnmergedInputs,
        outlineVersion:outline.version,outlineStatus:outline.status},
      productionAcceptance:'requires_explicit_business_review'}
  }
  return {
    current:p=>store.transaction(p,db=>view(db,p)),
    review:(p,skillId,body,userId)=>store.request(p,body.requestId,{operation:'capability-review',skillId,userId,...body},async db=>{
      const item=(await view(db,p)).capabilities.find(row=>row.id===skillId)
      requireThat(item,'SKILL','能力编号不存在',404)
      const target=item.reviewTargets.find(row=>row.id===body.basisId)
      requireThat(target,'BASIS','所选证据未关联本项目当前作业或成果版本，请刷新矩阵。')
      requireThat(target.reviewRevision===body.expectedReviewRevision,'REVIEW_STALE','该证据已有新评审，请刷新后核对。')
      const {reviewRevision,...basis}=target
      const result={projectId:p.id,skillId,basis,revision:reviewRevision+1,decision:body.decision,comment:body.comment.trim(),reviewedBy:userId,reviewedAt:new Date().toISOString()}
      await db.query('INSERT INTO pd_capability_reviews(project_id,skill_id,basis_id,revision,payload) VALUES($1,$2,$3,$4,$5)',[p.id,skillId,target.id,result.revision,result])
      return result
    }),
  }
}
