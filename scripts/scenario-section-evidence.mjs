import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {isDeepStrictEqual} from 'node:util'
import {digest} from '../web/app/src/dossier/contract.mjs'
import {calculateWorksheet,verifiedCalculation} from '../web/app/src/section-calculation.mjs'
import {sectionWithoutProfessionalMethod} from '../web/app/src/research-matrix.mjs'
import {workflowFingerprint} from '../web/app/src/workflow-contract.mjs'
import {sectionInputHash,sectionFieldRepair,applySectionFieldRepair,readSectionQualificationReply,fieldChoiceViolations,readSectionFieldChoiceReply,
  sectionSyntaxRetryAllowed,sectionSyntaxRetryPrompt,validateFinalGrounding,sameSectionArchive} from '../web/app/src/section-agents.mjs'
import {decodeSectionResearchResponse} from '../web/app/src/section-response.mjs'
import {verifiedRecoveryTrace} from './scenario-section-recovery.mjs'
import {originalScopeCheck,originalFailedReviewCheck,scopeArchiveRecord,verifiedScopeTrace,verifiedReviewReplay} from './scenario-scope-review.mjs'
import {listSectionRecoveryTargets,maxSectionRoleAttempts} from '../web/app/src/section-research-lineage.mjs'

const requireApp=createRequire(new URL('../web/app/package.json',import.meta.url))
const hashPattern=/^[a-f0-9]{64}$/i

function readResearchTranscript(reader,project,row,attempt,policy){
  assert(attempt?.execution?.attemptId===attempt.id&&attempt.role==='research'&&attempt.taskId===row.taskId&&attempt.revision===row.revision,
    '恢复来源不属于本项目同节同版研究')
  return reader.replaySectionAttempt(project,{attemptId:attempt.id,role:'research',sessionId:attempt.execution.sessionId,policyRevision:policy.revision,
    policySnapshot:policy,expectedExecution:attempt.execution,signal:AbortSignal.timeout(60_000)})
}
async function threeResearchTranscripts(reader,project,row,sources,policySnapshot,trace,fieldSource){
  const origin=sources.find(s=>s.id===trace.sourceAttemptId&&s.jobId===trace.sourceJobId)
  const paid=sources.find(s=>s.id===fieldSource?.sourceAttemptId&&s.jobId===fieldSource?.sourceJobId)
  assert(origin?.status==='failed'&&paid?.status==='failed'&&new Set([origin.id,paid.id,row.id]).size===3,'语义资格缺少三次可区分的 DSH 会话')
  const [original,patch,expert]=await Promise.all([readResearchTranscript(reader,project,row,origin,origin.policySnapshot),
    readResearchTranscript(reader,project,row,paid,paid.policySnapshot),readResearchTranscript(reader,project,row,row,policySnapshot)])
  assert.deepEqual(original.proof,trace.proof,'原研究转录与语义收执不同')
  assert.deepEqual(patch.proof,fieldSource.proof,'已付字段返修的转录与收执不同')
  assert.equal(expert.proof.responseHash,trace.decisionResponseHash,'新专家决定的回复哈希与真实 DSH 会话不符')
  return {original,patch,expert}
}
async function semanticArchiveRecord(reader,project,row,sources,policySnapshot){
  const trace=row.execution.semanticRepair
  const {original,patch,expert}=await threeResearchTranscripts(reader,project,row,sources,policySnapshot,trace,trace.replayedRepair)
  const spec=sectionFieldRepair(original.response,{preserveAll:!trace.replayedRepair?.patch?.keepConclusions})
  assert(spec,'原研究转录缺少授权的字段返修范围')
  const reconstructed=applySectionFieldRepair(original.response,spec,patch.response)
  assert.deepEqual(reconstructed,trace.basis.candidate,'按两份原付费转录还原的候选与冻结语义资格对象不同')
  const marker='\n任务数据：',at=expert.prompt.lastIndexOf(marker)
  assert(at>=0,'实际语义专家指令缺少冻结判断')
  const q=JSON.parse(expert.prompt.slice(at+marker.length))
  const result={proof:expert.proof,originalProof:original.proof,paidPatchProof:patch.proof,reconstructedCandidateHash:digest(reconstructed),
    request:{taskId:q.task?.id,qualificationHash:q.qualificationHash,originalClaims:q.originalClaims}}
  if(row.status==='saved')result.decision=readSectionQualificationReply(expert.response)
  return result
}

function promptData(prompt){
  const marker='\n任务数据：',at=prompt.lastIndexOf(marker)
  assert(at>=0,'真实 DSH 提示缺少冻结任务')
  return JSON.parse(prompt.slice(at+marker.length))
}

async function fieldChoiceArchiveRecord(reader,project,row,sources,policy){
  const trace=row.execution.fieldChoiceCorrection
  const {original,patch,expert}=await threeResearchTranscripts(reader,project,row,sources,policy,trace,trace.rejectedChoice)
  const spec=sectionFieldRepair(original.response,{preserveAll:!trace.fieldRepair?.keepCount}),violations=fieldChoiceViolations(original.response,spec,patch.response)
  assert(spec&&violations?.length&&digest(spec)===trace.constraintsHash&&patch.proof.responseHash===trace.rejectedResponseHash,'旧付费字段选择未证实存在原约束冲突')
  assert.deepEqual(spec,trace.fieldRepair,'字段约束与原始模型回复不符')
  assert.deepEqual(violations,trace.violations,'记录的矛盾与上一份独立付费回复不一致')
  const q=promptData(expert.prompt),initialInput=decodeSectionResearchResponse(original.response)
  assert(q.task?.id===row.taskId,'最后字段专家收到的任务不同')
  assert.deepEqual(q.original,initialInput,'最后字段专家未收到原研究')
  assert.deepEqual(q.fieldRepair,spec,'最后字段专家收到的约束不同')
  assert.deepEqual(q.fieldChoiceCorrection,{constraintsHash:trace.constraintsHash,rejectedResponseHash:patch.proof.responseHash,violations},
    '最后字段专家收到的错误类型或源回复不符')
  const checked={sourceProof:original.proof,paidPatchProof:patch.proof,proof:expert.proof,fieldRepair:spec,violations}
  if(row.status==='saved'||trace.patch||trace.defer){
    checked.patch=readSectionFieldChoiceReply(expert.response,spec)
    if(row.status==='saved')checked.qualifiedFinding=applySectionFieldRepair(original.response,spec,expert.response).finding
  }
  return checked
}

async function formatArchiveRecord(reader,project,row,sources,policy){
  const t=row.execution.formatRetry,origin=sources.find(s=>s.id===t.sourceAttemptId&&s.jobId===t.sourceJobId)
  assert(origin?.status==='failed'&&origin.id!==row.id,'格式重交缺少原始的已失败研究')
  const [old,fresh]=await Promise.all([readResearchTranscript(reader,project,row,origin,origin.policySnapshot),readResearchTranscript(reader,project,row,row,policy)])
  assert(sameSectionArchive(old.proof,t.proof),'原格式错误的会话与回执不同')
  const last=t.reason==='grounding_final',grounding=t.reason==='grounding'||last
  const oldFinding=grounding?decodeSectionResearchResponse(old.response).finding:null
  let previous
  if(grounding){
    const q=promptData(fresh.prompt),claims=last?q.originalClaims:null
    assert(oldFinding?.taskId===row.taskId&&oldFinding.conclusions.length===t.originalCount&&
      (last?isDeepStrictEqual(claims,oldFinding.conclusions.map(({text,kind,assumptions},index)=>({index,text,kind,assumptions}))):
        fresh.prompt.includes(JSON.stringify(oldFinding))),'逐项复核缺少全部原始判断')
    if(last){
      const reference=t.previousGrounding,prior=sources.find(s=>s.id===reference?.sourceAttemptId&&s.jobId===reference?.sourceJobId)
      assert(prior?.status==='failed'&&prior.execution?.formatRetry?.reason==='grounding'&&
        prior.execution.formatRetry.sourceAttemptId===origin.id&&sameSectionArchive(prior.execution.formatRetry.proof,old.proof),'最后核证缺少绑定同一原研究的上一份回复')
      previous=await readResearchTranscript(reader,project,row,prior,prior.policySnapshot)
      assert(sameSectionArchive(previous.proof,reference.proof),'先前核证原生转录不同')
    }
  }else{
    assert(t.reason==='invalid_json'&&sectionSyntaxRetryAllowed(old.response)&&fresh.prompt.startsWith(sectionSyntaxRetryPrompt('')),
      '原回复并非可重新提交的语法错误')
  }
  assert(fresh.proof.promptHash===t.requestHash&&fresh.proof.responseHash===t.responseHash,'新模型的请求或回复哈希不同')
  const a=promptData(old.prompt),b=promptData(fresh.prompt)
  const keys=last?['project','task','conditions','brief']:['project','task','conditions','brief','feedback','previousCandidate','materials','otherMaterials','evidence','approvedDependencies']
  for(const key of keys)assert.deepEqual(a[key],b[key],'整卡重交的专业任务、引用或已审上游发生变化')
  const materialReads=grounding?[...old.materialReads,...(previous?.materialReads??[]),...fresh.materialReads]:fresh.materialReads
  const webReads=grounding?[...old.webReads,...(previous?.webReads??[]),...fresh.webReads]:fresh.webReads
  const checked={sourceProof:t.proof,proof:fresh.proof,...(grounding?{sourceConclusionCount:oldFinding.conclusions.length}:{sourceInvalidJson:true}),
    ...(previous?{previousGroundingProof:t.previousGrounding.proof}:{}),
    materialReads:materialReads.map(({sourceRelativePath,contentHash,status,kind,startLine,endLine,pages})=>({sourceRelativePath,contentHash,status,kind,startLine,endLine,pages:pages?.map(p=>p.page)})),
    webReads:webReads.map(({url,contentHash,retrievedAt})=>({url,contentHash,retrievedAt})),calculations:fresh.execution.calculations??[]}
  if(row.status==='saved')checked.finding=(last?validateFinalGrounding(fresh.response,t.originalCount):decodeSectionResearchResponse(fresh.response)).finding
  return checked
}

export function openScenarioAudit(database,workerConfig){
  const {Pool}=requireApp('pg')
  const pool=new Pool({...database,max:2,application_name:'pre-design-scenario-evidence',options:'-c default_transaction_read_only=on'})
  async function load(projectId,jobId){
    const conn=await pool.connect()
    try{
      await conn.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const query=async(sql,args=[projectId,jobId])=>(await conn.query(sql,args)).rows
      const [job]=await query(`SELECT id, project_id AS "projectId", request_id AS "requestId", kind,status,error,policy_snapshot AS "policySnapshot",
        (policy_snapshot->>'revision')::int AS "policyRevision", policy_snapshot->'routes' AS "policyRoutes",started_at AS "startedAt",
        finished_at AS "finishedAt", payload, result, execution_metadata->'parent'->'requests' AS "parentRequests"
        FROM jobs WHERE project_id=$1 AND id=$2`)
      assert(job,'没有对应本项目及作业号的平台记录')
      const [budget]=await query('SELECT count(*)::int AS reservations,max(status) AS "reservationStatus" FROM job_reservations WHERE job_id=$1',[jobId])
      const [packet]=await query('SELECT id,project_id,job_id,payload FROM pd_dossier_tasks WHERE project_id=$1 AND job_id=$2')
      let dossier=null
      if(packet){
        const {taskId,sourceTaskId,sourceJobId,recoveryOfJobId,...body}=packet.payload
        assert(taskId===packet.id&&body.projectId===projectId&&packet.job_id===jobId,'项目冻结总档资料包的归属不同')
        dossier={jobId,projectId,taskId,sourceTaskId,sourceJobId,recoveryOfJobId,dossierRevision:body.dossierRevision,
          snapshotHash:body.snapshotHash,packetHash:digest(body),records:(body.records??[]).filter(r=>r.evidence?.sourceKind==='metadata')}
      }
      const media=await query(`SELECT request_key AS "requestKey",state,prompt_id AS "promptId",output->>'sha256' AS sha256
        FROM workflow_visual_media WHERE project_id=$1 ORDER BY request_key`,[projectId])
      const [run]=await query(`SELECT job_id AS "jobId",project_id AS "projectId",outline_version AS "outlineVersion",
        policy_revision AS "policyRevision",input_hash AS "inputHash",plan_hash AS "planHash",status,resume_from AS "sourceJobId"
        FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2`)
      const platformRecoveryTargets=run&&['partial','blocked'].includes(run.status)?await listSectionRecoveryTargets(conn,projectId,jobId):[]
      const sections=await query(`SELECT t.task_id AS "taskId",t.state AS status,t.spec->>'chapterId' AS "chapterId",
        t.spec->>'title' AS title,t.spec->>'discipline' AS discipline,t.spec->>'depth' AS depth,t.spec->'scope' AS scope,
        t.spec->'skillIds' AS "allowedSkillIds",t.spec->'sectionBinding' AS "sectionBinding",t.dependencies AS "dependsOn",
        t.revision,t.research_count AS "researchCount",t.review_count AS "reviewCount",t.candidate_id AS "candidateId",
        t.review_id AS "reviewId",t.block_reason AS "blockReason",t.repair_attempt_id AS "repairAttemptId",
        to_jsonb(t)->>'scope_review_attempt_id' AS "scopeReviewAttemptId",to_jsonb(t)->>'review_replay_attempt_id' AS "reviewReplayAttemptId",t.feedback
        FROM pd_section_agent_tasks t JOIN pd_section_agent_runs r ON r.job_id=t.job_id
        WHERE r.project_id=$1 AND r.job_id=$2 ORDER BY t.position`)
      const rows=await query(`SELECT a.id,a.job_id AS "jobId",a.task_id AS "taskId",a.role,a.state AS status,
        a.revision,a.receipt AS execution,a.result,a.failure,a.started_at AS "startedAt",a.finished_at AS "finishedAt"
        FROM pd_section_agent_attempts a JOIN pd_section_agent_runs r ON r.job_id=a.job_id
        WHERE r.project_id=$1 AND a.job_id=$2 ORDER BY a.started_at,a.id`)
      const semantic=rows.filter(row=>row.execution?.semanticRepair),scopeReviews=rows.filter(row=>row.execution?.scopeReview)
      const fieldChoices=rows.filter(row=>row.execution?.fieldChoiceCorrection),formats=rows.filter(row=>row.execution?.formatRetry)
      const reviewReplays=rows.filter(row=>row.execution?.scope==='section-review-replay')
      const gates=sections.filter(s=>s.status==='blocked'&&['review','scope_conflict','insufficient_gate'].includes(s.blockReason)&&s.reviewId&&s.candidateId)
      const failedReviews=sections.filter(s=>s.status==='blocked'&&s.blockReason==='review_failed'&&s.candidateId).flatMap(section=>{
        const failed=rows.filter(a=>a.taskId===section.taskId&&a.revision===section.revision&&a.role==='review').at(-1)
        return failed?.status==='failed'&&failed.failure?.code==='SECTION_INVALID'&&failed.failure?.uncertain===false&&
          failed.execution?.scope==='section-agent'&&failed.execution.outcome==='completed'?[{section,failed}]:[]
      })
      const ids=[...new Set([...semantic.flatMap(a=>[a.execution.semanticRepair.sourceAttemptId,a.execution.semanticRepair.replayedRepair?.sourceAttemptId]),
        ...fieldChoices.flatMap(a=>[a.execution.fieldChoiceCorrection.sourceAttemptId,a.execution.fieldChoiceCorrection.rejectedChoice?.sourceAttemptId]),
        ...formats.flatMap(a=>[a.execution.formatRetry.sourceAttemptId,a.execution.formatRetry.previousGrounding?.sourceAttemptId].filter(Boolean)),
        ...scopeReviews.flatMap(a=>[a.execution.scopeReview.sourceAttemptId,a.execution.scopeReview.sourceCandidateId]),
        ...gates.flatMap(s=>[s.candidateId,s.reviewId]),...reviewReplays.map(a=>a.execution.sourceAttemptId),
        ...failedReviews.flatMap(({section,failed})=>[section.candidateId,failed.id])].filter(Boolean))]
      const [archivedProject]=ids.length?await query('SELECT id,session_id,workspace FROM projects WHERE id=$1',[projectId]):[]
      const sourceAttempts=ids.length?await query(`WITH selected AS (
          SELECT unnest($2::uuid[]) AS id UNION SELECT st.candidate_id FROM pd_section_agent_attempts src
          JOIN pd_section_agent_tasks st ON st.job_id=src.job_id AND st.task_id=src.task_id
          JOIN jobs sj ON sj.id=src.job_id WHERE sj.project_id=$1 AND src.id=ANY($2::uuid[]) AND src.role='review'
        ) SELECT a.id,a.job_id AS "jobId",a.task_id AS "taskId",a.role,a.state AS status,a.revision,t.candidate_id AS "taskCandidateId",
        a.result,a.failure,a.receipt AS execution,j.policy_snapshot AS "policySnapshot" FROM pd_section_agent_attempts a JOIN jobs j ON j.id=a.job_id
        JOIN pd_section_agent_tasks t ON t.job_id=a.job_id AND t.task_id=a.task_id
        WHERE j.project_id=$1 AND a.id IN (SELECT id FROM selected)`,[projectId,ids]):[]
      await conn.query('COMMIT')
      const scopeChecks=[],reviewReplayChecks=[]
      if(workerConfig&&ids.length){
        const {ProjectWorkers}=await import('../web/worker/runtime.mjs')
        const reader=new ProjectWorkers(workerConfig)
        for(const row of semantic){
          const ex=row.execution,trace=ex.semanticRepair
          if(ex.outcome!=='completed'||!trace.decisionResponseHash)continue
          row.semanticTranscript=await semanticArchiveRecord(reader,archivedProject,row,sourceAttempts,job.policySnapshot)
        }
        for(const row of fieldChoices)if(row.execution.outcome==='completed'&&row.execution.fieldChoiceCorrection.decisionResponseHash){
          row.fieldChoiceTranscript=await fieldChoiceArchiveRecord(reader,archivedProject,row,sourceAttempts,job.policySnapshot)
        }
        for(const row of formats)if(row.execution.outcome==='completed'&&row.execution.formatRetry.responseHash){
          row.formatTranscript=await formatArchiveRecord(reader,archivedProject,row,sourceAttempts,job.policySnapshot)
        }
        for(const row of scopeReviews){
          if(row.execution.outcome==='completed'&&row.execution.scopeReview.decisionResponseHash){
            row.scopeTranscript=await scopeArchiveRecord(reader,archivedProject,row,sourceAttempts,sections.find(s=>s.taskId===row.taskId),job.policySnapshot)
          }
        }
        for(const s of gates){
          try{
            const check=await originalScopeCheck(reader,archivedProject,s,sourceAttempts.find(a=>a.id===s.candidateId),sourceAttempts.find(a=>a.id===s.reviewId))
            if(check)scopeChecks.push(check)
          }catch(error){scopeChecks.push({taskId:s.taskId,state:'unverified',error:error.message})}
        }
        for(const {section,failed} of failedReviews){
          try{
            reviewReplayChecks.push(await originalFailedReviewCheck(reader,archivedProject,section,sourceAttempts.find(a=>a.id===section.candidateId),
              sourceAttempts.find(a=>a.id===failed.id)))
          }catch(error){reviewReplayChecks.push({taskId:section.taskId,state:'unverified',error:error.message})}
        }
        for(const row of reviewReplays){
          const source=sourceAttempts.find(a=>a.id===row.execution.sourceAttemptId&&a.jobId===row.execution.sourceJobId)
          const candidate=sourceAttempts.find(a=>a.id===source?.taskCandidateId)
          row.reviewReplayTranscript=await originalFailedReviewCheck(reader,archivedProject,sections.find(s=>s.taskId===row.taskId),candidate,source)
        }
      }
      const attempts=rows.map(({result,...attempt})=>{
        if(!result)return attempt
        if(attempt.role==='review')return {...attempt,review:result}
        const {candidateHash,...card}=result
        const {evidence}=card
        assert.equal(digest(card),candidateHash,'存档的研究候选与哈希不同')
        for(const e of evidence)if(e.snapshot!=null)assert.equal(digest(e.snapshot),e.contentHash,'已归档公开原文与哈希不同')
        const inputs=(card.calculations??[]).flatMap(c=>c.inputs??[])
        const verifiedExcerpts=evidence.filter(e=>['official_policy','official_public'].includes(e.kind)).flatMap(e=>inputs.filter(input=>e.snapshot&&input.contentHash===e.contentHash&&e.snapshot.includes(input.quote)&&
          [e.sourceId,e.url].includes(input.sourceId)).map(input=>({sourceId:input.sourceId,contentHash:e.contentHash,text:input.quote,
            archivedWebLocator:e.locator})))
        return {...attempt,verifiedExcerpts,candidate:{...card,candidateHash,evidence:evidence.map(({snapshot,...entry})=>entry)}}
      })
      // Extract only fields used to identify or evaluate this job. Prompts and snapshots can include entire original documents.
      const keys=['baseRevision','outlineVersion','outlineInputHash','inputFingerprint','sectionContractHash','reportSkillHash','assessmentSkillHash','inputHash','recoverSectionRunJobId','sectionRecovery',
        'researchMatrix','deepReport','sectionAgents','sectionResearchOnly','generatePresentation','resumeLayoutJobId','layoutDraftId','skillIds','text']
      const payload=Object.fromEntries(keys.filter(k=>Object.hasOwn(job.payload,k)).map(k=>[k,job.payload[k]]))
      if(job.payload.researchPlan){
        const {skillHash,tasks,reportOrder,registryHash,registryVersion}=job.payload.researchPlan
        payload.researchPlan={skillHash,tasks,reportOrder,registryHash,registryVersion}
      }
      const {policySnapshot,...jobInfo}=job
      const frozen={payload:job.payload,policy_snapshot:{revision:job.policyRevision},dossierTask:packet?.payload}
      return {job:{...jobInfo,payload,...budget},run:run??null,sections,attempts,media,dossier,scopeChecks,reviewReplayChecks,platformRecoveryTargets,
        ancestorRecoveries:platformRecoveryTargets.filter(t=>t.localPreflights?.length),
        ...(job.payload.researchPlan&&job.payload.sectionContractHash?{researchPlanHash:digest(job.payload.researchPlan),
          frozenInputHash:sectionInputHash(frozen,job.payload.sectionContractHash),
          ...(job.payload.sectionRecovery?{sourceContractInputHash:sectionInputHash(frozen,job.payload.sectionRecovery.contractHash)}:{})}:{})}
    }catch(error){
      await conn.query('ROLLBACK').catch(()=>{})
      throw error
    }finally{conn.release()}
  }
  async function provenance(projectId,requests){
    if(!requests.length)return []
    const {rows}=await pool.query(`SELECT id,project_id AS "projectId",request_id AS "requestId",kind,status,error,created_at AS "createdAt",
      started_at AS "startedAt",finished_at AS "finishedAt",(policy_snapshot->>'revision')::int AS "policyRevision",
      payload->>'sectionContractHash' AS "sectionContractHash",payload->>'reportSkillHash' AS "reportSkillHash",
      payload->>'assessmentSkillHash' AS "assessmentSkillHash",payload->'researchPlan'->>'skillHash' AS "researchSkillHash",
      payload->>'outlineInputHash' AS "outlineInputHash",payload->>'resumeLayoutJobId' AS "layoutSourceJobId",payload->>'resumeDossierJobId' AS "dossierSourceJobId",
      payload->>'resumeOutlineJobId' AS "outlineSourceJobId",payload->'outlineVersion' AS "outlineBaseVersion",payload->'planningRevision' AS "planningRevision",
      payload->>'recoverSectionRunJobId' AS "repairSectionJobId",payload->'sectionRecovery' AS "sectionRecovery",
      payload->'baseRevision' AS "baseRevision",CASE WHEN kind='outline' THEN payload->>'text' END AS "outlineInstruction",
      payload->'planningDossier' AS "planningDossier",payload->'flow' AS "submittedFlow",result->>'replayedFromJobId' AS "replayedFromJobId",
      result->'outlineVersion' AS "publishedOutlineVersion",result->'eventCount' AS "replayEventCount",
      (SELECT count(*)::int FROM job_reservations r WHERE r.job_id=jobs.id) AS reservations,
      payload->>'planningMode' AS "planningMode", execution_metadata->'parent'->'requests' AS "parentRequests",
      result->'retryEvidence' AS "retryEvidence",result->'dossierReplay' AS "dossierReplay"
      FROM jobs WHERE project_id=$1 AND id=ANY($2::uuid[]) ORDER BY created_at,id`,[projectId,requests.map(r=>r.jobId)])
    for(const request of requests){
      assert(rows.some(job=>job.id===request.jobId&&job.requestId===request.requestId),'作业与本批已保存请求不匹配')
    }
    return rows
  }
  async function findSubmitted(projectId,requestIds){
    return (await pool.query(`SELECT id,project_id AS "projectId",request_id AS "requestId",kind,payload->>'planningMode' AS "planningMode",
      payload->'sectionResearchOnly' AS "sectionResearchOnly",payload->'generatePresentation' AS "generatePresentation",payload->>'resumeLayoutJobId' AS "resumeLayoutJobId",
      payload->>'resumeDossierJobId' AS "dossierSourceJobId",payload->>'resumeOutlineJobId' AS "outlineSourceJobId",payload->>'recoverSectionRunJobId' AS "repairSectionJobId"
      FROM jobs WHERE project_id=$1 AND request_id=ANY($2::text[])`,[projectId,requestIds])).rows
  }
  async function verifyProject(projectId,requestId){
    const {rowCount}=await pool.query('SELECT id FROM projects WHERE id=$1 AND request_id=$2 AND archived_at IS NULL',[projectId,requestId])
    assert.equal(rowCount,1,'正式实例不属于本批次的创建请求，或已被另一批次替换')
  }
  return {load,provenance,findSubmitted,verifyProject,close:()=>pool.end()}
}

function actualAttempt(attempt,policyRevision,sessions,recovery){
  const ex=attempt.execution
  if(ex?.sessionId){
    assert(!sessions.has(ex.sessionId),'不同角色或尝试使用了同一会话')
    sessions.add(ex.sessionId)
  }
  if(!['section-replay','review-replay'].includes(recovery?.kind)&&(attempt.status==='saved'||ex?.outcome==='completed')){
    assert(ex?.scope==='section-agent'&&ex.role===attempt.role&&ex.attemptId===attempt.id&&ex.sessionId&&ex.outcome==='completed',
      '缺少本节独立会话与完成尝试收执')
    assert.equal(ex.requestedPolicyRevision,policyRevision,'会话策略版本不同')
    assert.equal(ex.requestedRole,attempt.role==='research'?'text':'vision','尝试的模型角色不同')
    const valid=(rows,kind)=>Array.isArray(rows)&&rows.length>0&&rows.every(c=>c.sessionId===ex.sessionId&&c.provider&&c.model&&c.evidence===kind)
    assert(valid(ex.parent?.requests,'request/header')&&valid(ex.calls,'llm/stream'),'缺少该会话实际请求与模型调用')
    const last=ex.calls.at(-1)
    assert(ex.actualRoute?.provider===last.provider&&ex.actualRoute.model===last.model,'实际模型路由与该尝试的流式调用不符')
  }
  return {attemptId:attempt.id,jobId:attempt.jobId,taskId:attempt.taskId,role:attempt.role,revision:attempt.revision,status:attempt.status,
    kind:recovery?.kind??(ex?.scope==='section-agent'?'model-attempt':'unverified-attempt'),
    ...(recovery?{sourceJobId:recovery.source.jobId,sourceAttemptId:recovery.source.id,proof:recovery.proof,
      ...(recovery.trace.replayedRepair?{replayedRepair:recovery.trace.replayedRepair}:{}),
      ...(recovery.kind==='semantic-repair'?{qualificationHash:recovery.trace.qualificationHash,originalIndexes:recovery.trace.originalIndexes,
        decisionResponseHash:recovery.trace.decisionResponseHash,decisions:recovery.trace.decisions,qualifiedInputHash:recovery.trace.qualifiedInputHash,
        decisionTranscript:attempt.semanticTranscript?.proof}:{}),
      ...(recovery.kind==='scope-review'?{scopeHash:recovery.trace.scopeHash,sourceCandidateId:recovery.trace.sourceCandidateId,
        sourceCandidateHash:recovery.trace.sourceCandidateHash,decisionResponseHash:recovery.trace.decisionResponseHash,decisionTranscript:attempt.scopeTranscript?.proof}:{}),
      ...(recovery.kind==='review-replay'?{sourceCandidateId:attempt.reviewReplayTranscript?.sourceCandidateId,sourceCandidateHash:recovery.trace.candidateHash}:{}),
      ...(recovery.kind==='format-retry'?{reason:recovery.trace.reason,requestHash:recovery.trace.requestHash,responseHash:recovery.trace.responseHash,
        newTranscript:attempt.formatTranscript?.proof,newMaterialReads:attempt.formatTranscript?.materialReads,newWebReads:attempt.formatTranscript?.webReads}:{}),
      ...(recovery.kind==='field-choice-correction'?{rejectedChoice:recovery.trace.rejectedChoice,rejectedResponseHash:recovery.trace.rejectedResponseHash,
        constraintsHash:recovery.trace.constraintsHash,violations:recovery.trace.violations,decisionResponseHash:recovery.trace.decisionResponseHash,
        decisionTranscript:attempt.fieldChoiceTranscript?.proof,patch:recovery.trace.patch,defer:recovery.trace.defer}:{}),
      ...(recovery.kind==='field-repair'?{patchResponseHash:recovery.trace.patchResponseHash,patch:recovery.trace.patch}:{} )}:{}),
    startedAt:attempt.startedAt,finishedAt:attempt.finishedAt,sessionId:ex?.sessionId??null,actualRoute:ex?.actualRoute??null,
    requestedRoute:ex?.requestedRoute??null,outcome:ex?.outcome??null,requests:ex?.parent?.requests??[],calls:ex?.calls??[],
    ...(attempt.failure?{failure:attempt.failure}:{}),...(attempt.review?{review:attempt.review}:{}),
    ...(attempt.candidate?{candidateHash:attempt.candidate.candidateHash,declaredSkillIds:attempt.candidate.finding.skillIds}:{})}
}

function checkSources(candidate,materials,dossier,projectId,jobId,originals){
  const used=new Map()
  for(const c of candidate.finding.conclusions){
    if(c.kind==='fact')assert(c.evidenceIndexes?.length,'事实结论缺少已核依据')
    for(const index of c.evidenceIndexes){
      if(used.has(index))continue
      const e=candidate.evidence[index]
      assert(e&&e.quote&&['content','official_policy','official_public','project_record'].includes(e.kind),'研究结论引用不完整')
      if(e.sourceKind==='metadata'||e.recordId||e.dossierHash||e.sourceId?.startsWith('metadata:'))assert.equal(e.kind,'project_record','登记陈述不能作为上传原件、政策或公开来源')
      if(e.kind==='content'){
        const file=materials.find(m=>m.id===e.materialId)
        assert(file&&hashPattern.test(file.sha256)&&(!e.contentHash||e.contentHash===file.sha256),'引用原件并非本项目本轮已核实的资料')
        const original=originals.find(o=>o.sourceId===e.materialId&&o.contentHash===file.sha256)
        let verification='file-hash-and-platform-read'
        if(typeof original?.text==='string'){
          assert(e.pages?.length||Number.isSafeInteger(e.startLine)&&Number.isSafeInteger(e.endLine),'上传原件的引文缺少行号或物理页')
          const locator=e.pages?.length?'PDF物理第 '+e.pages.join('、')+' 页':'第 '+e.startLine+'—'+e.endLine+' 行'
          locatedCalculationSource({sourceId:e.materialId,contentHash:file.sha256,quote:e.quote,locator},[original])
          verification=e.pages?.length?'original-pages':'original-lines'
        }
        used.set(index,verification)
      }else if(e.kind==='project_record'){
        assert(!Object.hasOwn(e,'materialId')&&!Object.hasOwn(e,'url')&&e.sourceKind==='metadata'&&e.sourceId==='metadata:'+projectId&&
          ['user_statement','user_requirement','user_preference','user_decision'].includes(e.informationClass)&&e.recordId&&
          dossier?.projectId===projectId&&dossier.jobId===jobId&&dossier.snapshotHash===e.dossierHash&&hashPattern.test(e.dossierHash)&&hashPattern.test(e.contentHash)&&
          Number.isSafeInteger(e.startLine)&&e.startLine>0&&Number.isSafeInteger(e.endLine)&&e.endLine>=e.startLine,'用户登记依据的项目、类别、行号或总档版本不匹配')
        const matches=dossier.records.filter(r=>r.status==='active'&&r.recordId===e.recordId&&r.informationClass===e.informationClass&&r.evidence?.sourceId===e.sourceId&&
          r.evidence.sourceKind==='metadata'&&r.evidence.sourceHash===e.contentHash&&r.evidence.quote===e.quote&&r.evidence.startLine===e.startLine&&r.evidence.endLine===e.endLine)
        assert.equal(matches.length,1,'用户登记原话与本作业冻结总档中的有效记录不同')
        used.set(index,'frozen-project-record')
      }else{
        assert(/^https?:\/\//.test(e.url)&&hashPattern.test(e.contentHash),'公开原文缺少可追溯地址或哈希')
        used.set(index,'verified-public-source')
      }
    }
  }
  return [...used].map(([index,verification])=>({index,...candidate.evidence[index],verification}))
}

function locatedCalculationSource(input,sources){
  assert(typeof input.sourceId==='string'&&!input.sourceId.startsWith('metadata:'),'项目登记陈述不能作为 R04 原件参数')
  const matches=sources.filter(s=>s.sourceId===input.sourceId&&s.contentHash===input.contentHash&&typeof s.text==='string')
  const quote=input.quote.replace(/\r\n/g,'\n')
  const locator=input.locator?.trim()
  const lines=locator&&(/^(?:行\s+|第\s*)(\d+)(?:\s*[–—~～至-]\s*(\d+))?\s*(?:行)?$/u.exec(locator))
  const physicalPages=locator&&(/^(?:物理页\s*|PDF\s*物理第\s*)(\d+(?:\s*[、，,]\s*\d+)*)\s*(?:页)?$/u.exec(locator))
  const found=matches.some(s=>{
    const text=s.text.replace(/\r\n/g,'\n')
    if(s.archivedWebLocator!==undefined)return (!locator||s.archivedWebLocator===input.locator)&&text.includes(quote)
    if(!locator)return text.includes(quote)
    if(lines&&!/\.pdf$/i.test(s.filename??'')){
      const rows=text.split('\n'),start=Number(lines[1]),end=Number(lines[2]??lines[1])
      return start>=1&&end>=start&&end<=rows.length&&rows.slice(start-1,end).join('\n').includes(quote)
    }
    if(physicalPages&&/\.pdf$/i.test(s.filename??'')){
      const pages=text.split('\f')
      if(pages.at(-1)==='')pages.pop()
      const requested=physicalPages[1].split(/[、，,]/u).map(Number)
      if(requested.some(p=>p<1||p>pages.length)||new Set(requested).size!==requested.length)return false
      // Poppler layout extraction can insert whitespace between glyphs from the same physical page.
      const normalized=value=>value.replace(/\s+/gu,'')
      return normalized(requested.map(p=>pages[p-1]).join('\n')).includes(normalized(quote))
    }
    return false
  })
  assert(found,'引文未在已核原文的指定行号或 PDF 物理页找到')
  return {sourceId:input.sourceId,contentHash:input.contentHash,text:input.quote}
}

export function verifyCalculations(attempt,sources,toolOwner=attempt){
  const seen=new Set()
  return (toolOwner.execution?.calculations??[]).map(raw=>{
    const {callId,...sheet}=raw
    assert(attempt.role==='research'&&attempt.status==='saved'&&callId&&!seen.has(callId)&&verifiedCalculation(sheet),'计算工具收执缺少本次调用或哈希不符')
    seen.add(callId)
    assert(attempt.candidate?.calculations?.some(c=>isDeepStrictEqual(c,raw)),'计算工具回执与研究卡保存内容不一致')
    const verifiedSources=sheet.inputs.map(input=>locatedCalculationSource(input,sources))
    const inputs=sheet.inputs.map(({value,contentHash,locator,...input})=>input)
    const steps=sheet.steps.map(({value,basis,...step})=>step)
    const {hash,...recomputed}=calculateWorksheet({title:sheet.title,inputs,steps},verifiedSources)
    recomputed.inputs=recomputed.inputs.map((input,i)=>Object.hasOwn(sheet.inputs[i],'locator')?{...input,locator:sheet.inputs[i].locator}:input)
    assert.deepEqual({...recomputed,hash:digest(recomputed)},sheet,'按原文复算的参数、定位、逐步输出或哈希与收执不同')
    const affectedSteps={}
    for(const input of inputs){
      const affected=new Set([input.id])
      for(const step of steps)if([...step.operands,...(step.weights??[])].some(id=>affected.has(id)))affected.add(step.id)
      affected.delete(input.id)
      affectedSteps[input.id]=[...affected]
    }
    return {...sheet,callId,sourceJobId:toolOwner.jobId,sourceAttemptId:toolOwner.id,affectedSteps}
  })
}

export function verifySectionEvidence(project,audit,{projectId,jobId,requestId,priorJobIds=[],priorAudits=[],originals=[],researchOnly=false}){
  const {job,run}=audit,publicRun=project.workflow?.agentRun,outline=project.outline
  const platformJob=project.jobs.find(j=>j.id===jobId)
  assert(project.id===projectId&&job.projectId===projectId&&job.id===jobId&&job.requestId===requestId&&
    job.kind==='workflow'&&platformJob?.kind==='workflow'&&job.status===platformJob.status,'研究作业与本批项目、请求或平台状态不匹配')
  assert(job.payload.sectionAgents===true&&job.payload.deepReport===true&&job.payload.researchMatrix===true&&
    (researchOnly?job.payload.sectionResearchOnly===true&&!job.payload.generatePresentation:job.payload.generatePresentation===true&&!job.payload.sectionResearchOnly),'请求未采用所选的逐节工作流')
  assert(outline.status==='confirmed'&&outline.inputHash===outline.currentInputHash&&job.payload.outlineInputHash===outline.inputHash&&
    job.payload.outlineVersion===outline.version&&job.payload.inputFingerprint===workflowFingerprint(outline),'本次作业的原件、确认决定或目录版本不匹配')
  assert([job.payload.sectionContractHash,job.payload.reportSkillHash,job.payload.researchPlan?.skillHash].every(hash=>hashPattern.test(hash)),
    '缺少作业冻结的逐节合同、研究或写稿能力版本')
  assert(run?.jobId===jobId&&run.projectId===projectId&&publicRun?.jobId===jobId&&run.outlineVersion===outline.version&&
    publicRun.outlineVersion===outline.version&&run.inputHash&&run.inputHash===publicRun.inputHash&&run.status===publicRun.status&&
    Number.isInteger(job.policyRevision)&&run.policyRevision===job.policyRevision,'缺少当前作业、版本和策略的逐节研究记录')
  const allowedJobs=new Set([jobId,...priorJobIds])
  assert(!run.sourceJobId||priorJobIds.includes(run.sourceJobId),'研究复用来源不属于本批已记录的尝试')
  const tasks=job.payload.researchPlan?.tasks??[],expectedTasks=outline.flow.flatMap(chapterId=>{
    const chapter=outline.draft.chapters.find(c=>c.id===chapterId)
    assert(chapter?.tasks?.length,'确认目录缺少本章任务')
    return chapter.tasks.map((title,i)=>({id:'outline-'+chapterId+'-'+(i+1),title,chapterId}))
  })
  assert.deepEqual(tasks.map(({id,title,chapterId})=>({id,title,chapterId})),expectedTasks,'冻结研究任务与确认目录不同')
  const ids=tasks.map(t=>t.id)
  assert(ids.length&&new Set(ids).size===ids.length,'逐节任务缺失或重复')
  assert.deepEqual(audit.sections.map(t=>t.taskId),ids,'任务存档未覆盖本轮目录')
  assert.deepEqual(publicRun.sections.map(t=>t.taskId),ids,'工作台的本轮节清单不匹配')
  const attempts=new Map(),sessions=new Set(),records=[],recoveries=new Map()
  for(const a of audit.attempts){
    assert(a.id&&!attempts.has(a.id)&&allowedJobs.has(a.jobId)&&ids.includes(a.taskId)&&['research','review'].includes(a.role),'尝试属于其他项目任务或重复')
    attempts.set(a.id,a)
  }
  for(const a of attempts.values()){
    const trace=a.execution?.scope==='section-review-replay'?verifiedReviewReplay(a,attempts,projectId,job.policyRevision):
      a.execution?.scopeReview?verifiedScopeTrace(a,attempts,projectId,job.policyRevision):verifiedRecoveryTrace(a,attempts,projectId,job.policyRevision)
    if(trace)recoveries.set(a.id,trace)
    records.push(actualAttempt(a,job.policyRevision,sessions,trace))
  }
  const byAttemptId=new Map(records.map(r=>[r.attemptId,r]))
  for(const recorded of records.filter(r=>r.replayedRepair)){
    const paid=byAttemptId.get(recorded.replayedRepair.sourceAttemptId)
    paid.confirmedByReplayAttemptId=recorded.attemptId
    if(paid.kind==='model-attempt'){
      Object.assign(paid,{kind:'field-repair',sourceJobId:recorded.sourceJobId,sourceAttemptId:recorded.sourceAttemptId,
        proof:recorded.proof,patchResponseHash:recorded.replayedRepair.proof.responseHash,patch:recorded.replayedRepair.patch})
    }
  }
  for(const correction of records.filter(r=>r.rejectedChoice)){
    const rejected=byAttemptId.get(correction.rejectedChoice.sourceAttemptId)
    rejected.rejectedByCorrectionAttemptId=correction.attemptId
    if(rejected.kind==='model-attempt')Object.assign(rejected,{kind:'field-repair',sourceJobId:correction.sourceJobId,sourceAttemptId:correction.sourceAttemptId,
      proof:correction.proof,patchResponseHash:correction.rejectedResponseHash})
  }
  const sections=audit.sections.map((task,i)=>{
    const view=publicRun.sections[i]
    assert(task.chapterId===tasks[i].chapterId&&task.title===tasks[i].title&&view.status===task.status,'章节范围或状态不一致')
    assert.deepEqual(task.allowedSkillIds,tasks[i].skillIds,'可选 Skill 与冻结编排不一致')
    assert.deepEqual(view.allowedSkillIds,task.allowedSkillIds,'平台可选 Skill 与本节不一致')
    assert.deepEqual(task.sectionBinding??null,tasks[i].sectionBinding??null,'本节实际派单与冻结分工不同')
    const attemptsForTask=records.filter(a=>a.taskId===task.taskId)
    const budgetEntries=attemptsForTask.filter(a=>{
      if(['section-replay','review-replay'].includes(a.kind))return false
      const raw=attempts.get(a.attemptId)
      const owner=a.jobId===jobId?audit:priorAudits.find(o=>o.job.id===a.jobId)
      const savedTask=owner?.sections.find(s=>s.taskId===a.taskId)
      // A failed local precheck has no model receipt. The store returns its reserved research slot.
      if(a.status!=='failed'||raw.execution||raw.failure?.uncertain!==false)return true
      const local=a.role==='review'&&((savedTask?.blockReason==='review_replay_failed'&&savedTask.reviewReplayAttemptId)||
        (savedTask?.blockReason==='scope_review_failed'&&savedTask.scopeReviewAttemptId))||
        a.role==='research'&&savedTask?.blockReason==='field_repair_failed'&&savedTask.repairAttemptId
      if(local)a.kind='local-precheck'
      return !local
    })
    assert.equal(view.attempts,budgetEntries.length,'计入角色尝试预算的数量与平台不同')
    const researchBudget=budgetEntries.filter(a=>a.role==='research'),reviewBudget=budgetEntries.filter(a=>a.role==='review')
    if(Number.isInteger(task.researchCount))assert.equal(task.researchCount,researchBudget.length,'研究次数与实际角色名额不同')
    if(Number.isInteger(task.reviewCount))assert.equal(task.reviewCount,reviewBudget.length,'审核次数与实际角色名额不同')
    assert(researchBudget.length<=maxSectionRoleAttempts&&reviewBudget.length<=maxSectionRoleAttempts,'逐节角色使用的次数超出冻结上限')
    for(const [index,attempt] of researchBudget.entries()){
      if(attempt.kind==='field-choice-correction')assert.equal(index+1,maxSectionRoleAttempts,'最后字段选择没有使用既有研究预算的最后一席')
    }
    function pointed(id,role){
      if(!id)return null
      const a=attempts.get(id)
      const earlier=task.status==='blocked'&&['research_failed','field_repair_failed','uncertain'].includes(task.blockReason)&&a?.revision<task.revision
      assert(a?.status==='saved'&&a.role===role&&a.taskId===task.taskId&&(a.revision===task.revision||earlier),'当前候选或审核引用了错误的尝试')
      return a
    }
    const researcher=pointed(task.candidateId,'research'),sourceCandidate=researcher?.candidate,reviewer=pointed(task.reviewId,'review'),review=reviewer?.review
    if(review?.adoptedCandidate)assert(recoveries.get(reviewer.id)?.kind==='scope-review'&&review.decision==='pass','缺少范围二审实际决定却出现已采用稿')
    if(review?.scopeReview)assert(reviewer?.execution.scopeReview?.sourceCandidateId===researcher?.id&&
      reviewer.execution.scopeReview.sourceCandidateHash===sourceCandidate?.candidateHash,'二审核定的原研究并非本节当前候选')
    const candidate=review?.adoptedCandidate??sourceCandidate
    if(researcher&&researcher.revision<task.revision)assert(reviewer?.revision===researcher.revision&&review.decision==='revise','先前修订缺少退回决定')
    const declared=candidate?.finding?.skillIds??[]
    let sources=[]
    if(candidate){
      const permitsEmpty=!task.allowedSkillIds.length&&sectionWithoutProfessionalMethod(tasks[i])
      assert(candidate.finding.taskId===task.taskId&&hashPattern.test(candidate.candidateHash)&&(declared.length||permitsEmpty)&&
        new Set(declared).size===declared.length&&declared.every(id=>task.allowedSkillIds.includes(id)),'研究卡未申报本节实际使用的 Skill')
      const owner=researcher.jobId===jobId?audit:priorAudits.find(a=>a.job.id===researcher.jobId)
      sources=checkSources(candidate,project.materials,owner?.dossier,projectId,researcher.jobId,originals)
      for(const claim of candidate.qualification?.originalClaims??[]){
        const evidence=claim.evidence
        checkSources({evidence,finding:{conclusions:[{kind:'fact',evidenceIndexes:evidence.map((_,i)=>i)}]}},project.materials,owner?.dossier,projectId,researcher.jobId,originals)
      }
    }
    assert.deepEqual(view.skillIds,declared,'平台所示 Skill 与实际研究卡不符')
    const scopeCheck=audit.scopeChecks?.find(check=>check.taskId===task.taskId)
    const lastResearch=attemptsForTask.filter(a=>a.role==='research'&&a.revision===task.revision).at(-1)
    const professionalDefer=lastResearch?.kind==='field-choice-correction'&&lastResearch.status==='failed'&&
      lastResearch.failure?.code==='SECTION_FIELD_CHOICE_DEFERRED'&&lastResearch.defer?
      {attemptId:lastResearch.attemptId,sourceAttemptId:lastResearch.sourceAttemptId,reason:lastResearch.defer}:null
    let outcome='technical-failure'
    if(task.status==='approved'){
      assert(candidate&&['supported','conditional'].includes(candidate.finding.status)&&review?.decision==='pass'&&review.issues?.length===0,'已通过的节缺少当前候选的独立通过审核')
      assert(view.finding?.status===candidate.finding.status,'工作台的通过结论与研究卡不一致')
      outcome='approved'
    }else if(task.status==='blocked'&&professionalDefer){
      outcome='awaiting-business-review'
    }else if(task.status==='blocked'&&['review','scope_conflict','insufficient_gate'].includes(task.blockReason)&&
      ['eligible','no-eligible-conclusions','unverified'].includes(scopeCheck?.state)){
      outcome=scopeCheck.state==='unverified'?'technical-failure':scopeCheck.state==='eligible'?'awaiting-scope-review':'awaiting-business-review'
    }else if(task.status==='blocked'&&task.blockReason==='scope_conflict'){
      outcome='awaiting-scope-review'
    }else if(task.status==='blocked'&&task.blockReason==='insufficient_gate'){
      outcome='awaiting-business-review'
    }else if(task.status==='blocked'&&task.blockReason==='review'){
      assert(candidate&&review?.decision==='blocked'&&review.issues?.some(v=>typeof v==='string'&&v.trim()),'缺少审核决定或具体阻断依据')
      outcome=candidate.finding.status==='insufficient'&&candidate.finding.gaps?.some(v=>typeof v==='string'&&v.trim())?'business-hold':'awaiting-business-review'
    }else if(task.status==='blocked'&&task.blockReason==='dependency'){
      assert(!attemptsForTask.length&&task.dependsOn.some(id=>audit.sections.some(s=>s.taskId===id&&s.status==='blocked')),'下游阻断缺少上游依据，或已产生独立调用')
      outcome='waiting-for-upstream'
    }
    const restoration=researcher&&recoveries.get(researcher.id)
    const toolOwner=restoration&&restoration.kind!=='format-retry'?restoration.source:researcher
    const originalTools=researcher?verifyCalculations(researcher,[...originals,...(researcher.verifiedExcerpts??[])],toolOwner):[]
    const toolExecutions=review?.adoptedCandidate?originalTools.filter(tool=>candidate.calculations?.some(c=>c.callId===tool.callId&&c.hash===tool.hash)):originalTools
    return {taskId:task.taskId,chapterId:task.chapterId,title:task.title,discipline:task.discipline,depth:task.depth,scope:task.scope,
      revision:task.revision,candidateRevision:researcher?.revision??null,reviewRevision:reviewer?.revision??null,
      status:task.status,dependsOn:task.dependsOn,blockReason:task.blockReason,...(professionalDefer?{professionalDefer}:{}),
      outcome,sectionBinding:task.sectionBinding??null,allowedSkillIds:task.allowedSkillIds,declaredSkillIds:declared,researchAttemptId:task.candidateId,reviewAttemptId:task.reviewId,
      candidateHash:candidate?.candidateHash??null,finding:candidate?.finding??null,review:review??null,sources,scopeCheck,
      ...(review?.adoptedCandidate?{sourceCandidateHash:sourceCandidate.candidateHash,originalFinding:sourceCandidate.finding,adoptedScope:candidate.scopeReview,
        sourceToolExecutions:originalTools}:{}),toolExecutions,attempts:attemptsForTask.map(a=>a.attemptId)}
  })
  const approved=sections.filter(s=>s.outcome==='approved').length,blocked=sections.filter(s=>s.status==='blocked').length
  assert.deepEqual(publicRun.counts,{total:ids.length,approved,blocked,active:0},'终态计数不一致')
  let outcome='technical-failure'
  if(approved===ids.length&&run.status==='completed')outcome='research-approved'
  else if(['partial','blocked'].includes(run.status)&&!sections.some(s=>s.outcome==='technical-failure')){
    assert(platformJob.result?.sectionRunId===jobId&&['failed','partial'].includes(job.status),'阻断未关联本次父作业结果')
    assert.deepEqual(platformJob.result.counts,publicRun.counts,'阻断作业的节计数不一致')
    outcome=sections.some(s=>s.outcome==='awaiting-scope-review')?'awaiting-scope-review':sections.some(s=>s.outcome==='awaiting-business-review')?'awaiting-business-review':
      sections.some(s=>s.outcome==='business-hold')?'business-hold':'technical-failure'
  }
  return {outcome,jobId,inputHash:run.inputHash,planHash:run.planHash,sourceJobId:run.sourceJobId,policyRevision:job.policyRevision,
    billing:{jobReservations:job.reservations??null,reservationStatus:job.reservationStatus??null,parentRequests:job.parentRequests?.length??0,
      currentSectionRequests:records.filter(a=>a.jobId===jobId).reduce((n,a)=>n+a.requests.length,0),
      priorSectionRequests:records.filter(a=>a.jobId!==jobId).reduce((n,a)=>n+a.requests.length,0),
      currentUnverifiedAttempts:records.filter(a=>a.jobId===jobId&&(a.kind==='unverified-attempt'||['uncertain','interrupted'].includes(a.status)||a.outcome==='uncertain')).map(a=>a.attemptId),
      priorUnverifiedAttempts:records.filter(a=>a.jobId!==jobId&&(a.kind==='unverified-attempt'||['uncertain','interrupted'].includes(a.status)||a.outcome==='uncertain')).map(a=>a.attemptId),
      currentTranscriptReplays:records.filter(a=>a.jobId===jobId&&['section-replay','review-replay'].includes(a.kind)).length,
      currentReviewTranscriptReplays:records.filter(a=>a.jobId===jobId&&a.kind==='review-replay').length,
      priorPaidFieldRepairs:records.filter(a=>a.jobId!==jobId&&a.kind==='field-repair'&&a.requests.length).length,
      currentPaidSemanticRepairs:records.filter(a=>a.jobId===jobId&&a.kind==='semantic-repair'&&a.requests.length).length,
      priorPaidSemanticRepairs:records.filter(a=>a.jobId!==jobId&&a.kind==='semantic-repair'&&a.requests.length).length,
      currentPaidScopeReviews:records.filter(a=>a.jobId===jobId&&a.kind==='scope-review'&&a.requests.length).length,
      currentPaidFormatRetries:records.filter(a=>a.jobId===jobId&&a.kind==='format-retry'&&a.requests.length).length,
      currentPaidFieldChoiceCorrections:records.filter(a=>a.jobId===jobId&&a.kind==='field-choice-correction'&&a.requests.length).length,
      currentPaidFieldRepairs:records.filter(a=>a.jobId===jobId&&a.kind==='field-repair'&&a.requests.length).length},
    program:{sectionContractHash:job.payload.sectionContractHash,reportSkillHash:job.payload.reportSkillHash,researchSkillHash:job.payload.researchPlan.skillHash,
      registryHash:job.payload.researchPlan.registryHash,registryVersion:job.payload.researchPlan.registryVersion},
    parentRequests:job.parentRequests??[],counts:publicRun.counts,attempts:records,sections}
}

export function researchDeliverable(project,jobId,research,choice){
  const job=project.jobs.find(j=>j.id===jobId)
  assert(research.jobId===jobId&&research.outcome==='research-approved'&&job?.status==='completed'&&job.result?.sectionRunId===jobId,
    '专项研究缺少本项目作业及已审结论')
  assert.deepEqual(job.result.counts,research.counts,'专项研究的交付节计数不匹配')
  assert(!job.result.visualId&&!job.result.workflowDraftId&&project.workflow.current?.jobId!==jobId,'专项研究意外提交了下游制作')
  const actual=new Set(research.sections.flatMap(s=>s.toolExecutions.map(e=>e.tool)))
  const missingToolReceipts=(choice.requiredToolReceipts??[]).filter(tool=>!actual.has(tool))
  if(missingToolReceipts.length)return {outcome:'technical-failure',missingToolReceipts,error:'专项判断缺少约定的实际工具收执'}
  if(!research.sections.some(s=>s.sources.length))return {outcome:'awaiting-business-review',error:'研究卡只给出假设，尚待核对业务依据'}
  return {outcome:'research-delivery',missingToolReceipts,sectionCount:research.sections.length}
}
