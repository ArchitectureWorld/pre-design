import {decodeLayoutResponse} from './layout-library/response.mjs'
import {scopeRecheckSource,scopedAnswerSource,reconciledScopeFinding} from './section-scope-recheck.mjs'
import {sectionCheckpointStatesSql,listSectionAncestorRecoveries,maxSectionRoleAttempts} from './section-research-lineage.mjs'
import {listFinalGroundingArchives,matchesGroundingArchiveProof,groundingRoleLimit,unusedGroundingPairs} from './section-final-grounding-source.mjs'
import {authorizedSectionReviewRevisionSource,authorizedReviewReplaySources,unstartedReviewRevisions,stoppedResearchSource,incompleteReviewSource} from './section-recovery-source.mjs'
import { randomUUID } from 'node:crypto'
import {agentHasCapacity,countProjectAgents,lockProjectAgents,projectAgentSlotSchema} from './project-agent-capacity.mjs'
import {agentActivitySchema,assignAgentInstance,finishAgentActivity,updateAgentStage} from './agent-activity.mjs'
import { sectionAgentRoleId } from './section-agent-roles.mjs'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { digest } from './dossier/contract.mjs'
import { publicBusinessData } from './research-contract.mjs'
import { sectionWithoutProfessionalMethod } from './research-matrix.mjs'
import { verifiedCalculation } from './section-calculation.mjs'
import {reviewIssue,reviewFeedback,reviewEchoFields,reviewDetailsSchema} from './section-review-issues.mjs'
import {sectionCandidate,sectionReview,sectionReviewEvidence,sectionReviewEcho,sectionScopeBasis,applySectionScopeReview,sectionReviewRevisionScope} from './section-agents.mjs'

const MAX_ROLE_ATTEMPTS = maxSectionRoleAttempts
const MAX_REVISIONS = MAX_ROLE_ATTEMPTS - 1
const nonempty = z.string().trim().min(1)
const taskSchema = z.object({
  id: nonempty, chapterId: nonempty, title: nonempty, depth: nonempty,
  skillIds: z.array(nonempty), dependsOn: z.array(nonempty).default([]),
}).passthrough().refine(task=>task.skillIds.length>0||sectionWithoutProfessionalMethod(task))
const planSchema = z.array(taskSchema).min(1).max(132) // 11 chapters × up to 12 confirmed tasks.
const runSchema = z.object({
  projectId: z.uuid(), jobId: z.uuid(), ownerId: nonempty, outlineVersion: z.number().int().nonnegative(),
  policyRevision: z.number().int().nonnegative(), inputHash: nonempty, resumeFromJobId: z.uuid().nullish(),sourceInputHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  authorizedReviewRevision:z.object({taskId:nonempty,reviewAttemptId:z.uuid(),sourceCandidateId:z.uuid(),sourceCandidateHash:z.string().regex(/^[a-f0-9]{64}$/),
    sourceRevision:z.number().int().nonnegative(),sourceResearchCount:z.number().int().min(3).optional(),consistency:z.literal(true).optional(),allowOriginalRead:z.literal(true).optional(),
    targets:z.array(z.number().int().nonnegative()),allowAnswer:z.boolean(),answerLine:z.number().int().nonnegative().optional(),
    answerLines:z.array(z.number().int().nonnegative()).optional(),gapTargets:z.array(z.number().int().nonnegative()).optional(),
    sourceMaterialIds:z.array(nonempty).optional(),allowAppendGaps:z.literal(true).optional(),priorFailure:z.object({attemptId:z.uuid(),reason:nonempty}).strict().optional(),authorizedBy:nonempty}).strict().optional(),
})
const reviewSchema = z.object({
  decision: z.enum(['pass', 'revise', 'blocked']), issues: z.array(nonempty),issueDetails:z.array(reviewIssue).optional(),reviewDetails:reviewDetailsSchema.optional(),...reviewEchoFields,
  modelDecision:z.enum(['pass','limited_pass','revise','blocked']).optional(),modelIssues:z.array(nonempty).optional(),
  platformGate:z.object({reason:z.literal('insufficient_finding'),gaps:z.array(nonempty),scopeReviewEligible:z.boolean()}).optional(),
  scopeReview:z.record(z.string(),z.unknown()).optional(),adoptedCandidate:z.record(z.string(),z.unknown()).optional(),
}).refine(r => r.decision === 'pass' || r.issues.length > 0 || r.platformGate?.reason==='insufficient_finding'&&r.modelDecision==='pass')
 .refine(r=>{
  if(!r.issueDetails)return true
  try{
   const canonical=reviewFeedback(r.decision,r.issueDetails,r.reviewDetails)
   return !!canonical.issueDetails&&isDeepStrictEqual(r.issues,canonical.issues)&&
     (r.modelDecision===undefined||r.modelDecision===r.decision)&&(r.modelIssues===undefined||isDeepStrictEqual(r.modelIssues,canonical.issues))
  }catch{return false}
 })
const failureSchema = z.object({ code: nonempty, message: nonempty, uncertain: z.boolean().default(false),
  repairable:z.boolean().optional(),responseHash:z.string().length(64).optional(),promptHash:z.string().length(64).optional() })
const error = (code, message, statusCode = 409) => Object.assign(new Error(message), { code: 'SECTION_' + code, statusCode })
const stale = () => error('ATTEMPT_STALE', '本次逐节执行已结束、角色不符或父任务已停止。')

function parsed(schema, value, code, message) {
  const result = schema.safeParse(value)
  if (!result.success) throw error(code, message, 400)
  return result.data
}

function validatePlan(input) {
  const invalid = () => error('PLAN_INVALID', '逐节编排含重复、缺失或循环依赖。', 400)
  const tasks = parsed(planSchema, input, 'PLAN_INVALID', '逐节编排缺少任务或必要字段。')
  const byId = new Map(tasks.map(task => [task.id, task]))
  if (byId.size !== tasks.length) throw invalid()
  const visited = new Set(), visiting = new Set()
  function visit(id) {
    if (visited.has(id)) return
    const task = byId.get(id)
    if (visiting.has(id)) {
      const path=[...visiting]
      throw error('PLAN_INVALID','逐节研究依赖成环，需核对这些确认任务的前置关系。'+[...path.slice(path.indexOf(id)),id].join(' → '),400)
    }
    if (!task || new Set(task.dependsOn).size !== task.dependsOn.length) throw invalid()
    visiting.add(id)
    for (const dep of task.dependsOn) visit(dep)
    visiting.delete(id)
    visited.add(id)
  }
  for (const task of tasks) visit(task.id)
  return tasks
}

// Freeze the same JSON that PostgreSQL receives, including the normal JSON omission of optional fields.
function jsonObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error('RESULT_INVALID', '逐节候选及执行收执需要 JSON 对象。', 400)
  try {
    const obj = JSON.parse(JSON.stringify(value))
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  } catch { /* Invalid or circular input. */ }
  throw error('RESULT_INVALID', '逐节结果无法保存为 JSON 对象。', 400)
}

const migration = `
  ${projectAgentSlotSchema}
  ${agentActivitySchema}
  CREATE TABLE IF NOT EXISTS pd_section_agent_runs (
    job_id uuid PRIMARY KEY REFERENCES jobs(id), project_id uuid NOT NULL REFERENCES projects(id),
    owner_id text NOT NULL, outline_version integer NOT NULL, input_hash text NOT NULL,
    policy_revision integer NOT NULL, plan_hash text NOT NULL, resume_from uuid REFERENCES pd_section_agent_runs(job_id),
    continuation_id uuid, sequence_id bigint GENERATED ALWAYS AS IDENTITY,
    status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','partial','blocked','cancelled','interrupted')),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS pd_section_agent_latest ON pd_section_agent_runs(project_id,sequence_id DESC);
  CREATE INDEX IF NOT EXISTS pd_section_agent_approved ON pd_section_agent_runs(project_id,input_hash,sequence_id DESC)
    WHERE status='completed';
  CREATE TABLE IF NOT EXISTS pd_section_agent_attempts (
    id uuid PRIMARY KEY, job_id uuid NOT NULL REFERENCES pd_section_agent_runs(job_id), task_id text NOT NULL,
    role text NOT NULL CHECK(role IN ('research','review')), revision integer NOT NULL,
    state text NOT NULL DEFAULT 'running' CHECK(state IN ('running','saved','failed','uncertain','interrupted')),
    result jsonb, receipt jsonb, failure jsonb, completion_hash text,
    started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
  );
  ALTER TABLE pd_section_agent_attempts ADD COLUMN IF NOT EXISTS instance_id uuid REFERENCES pd_agent_instances(id);
  CREATE INDEX IF NOT EXISTS pd_section_agent_legacy_finished ON pd_section_agent_attempts(job_id,finished_at DESC,id DESC)
    WHERE instance_id IS NULL AND state<>'running' AND finished_at IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS pd_section_agent_inflight ON pd_section_agent_attempts(job_id,task_id) WHERE state='running';
  CREATE TABLE IF NOT EXISTS pd_section_agent_tasks (
    job_id uuid NOT NULL REFERENCES pd_section_agent_runs(job_id), task_id text NOT NULL, position integer NOT NULL,
    spec jsonb NOT NULL, dependencies text[] NOT NULL,
    state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','researching','awaiting_review','reviewing','approved','blocked')),
    research_count integer NOT NULL DEFAULT 0, review_count integer NOT NULL DEFAULT 0, revision integer NOT NULL DEFAULT 0,
    candidate_id uuid REFERENCES pd_section_agent_attempts(id), review_id uuid REFERENCES pd_section_agent_attempts(id),
    feedback text[] NOT NULL DEFAULT '{}', feedback_hashes text[] NOT NULL DEFAULT '{}', block_reason text,
    PRIMARY KEY(job_id,task_id), UNIQUE(job_id,position)
  );
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS repair_attempt_id uuid REFERENCES pd_section_agent_attempts(id);
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS repair_reply_attempt_id uuid REFERENCES pd_section_agent_attempts(id);
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS scope_review_attempt_id uuid REFERENCES pd_section_agent_attempts(id);
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS final_grounding_replay_attempt_id uuid REFERENCES pd_section_agent_attempts(id);
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS authorized_review_revision jsonb;
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS authorized_revision_replay_attempt_id uuid REFERENCES pd_section_agent_attempts(id);
  ALTER TABLE pd_section_agent_tasks ADD COLUMN IF NOT EXISTS review_replay_attempt_id uuid REFERENCES pd_section_agent_attempts(id);
`

const rows = async (c, sql, args) => (await c.query(sql, args)).rows
async function transaction(db, operation) {
  const c = await db.connect()
  try {
    await c.query('BEGIN')
    const result = await operation(c)
    await c.query('COMMIT')
    return result
  } catch (cause) {
    await c.query('ROLLBACK').catch(() => {})
    throw cause
  } finally { c.release() }
}

// Only state transitions hold this brief lock. Workers run after their dispatch reservation commits.
// The shared parent-job lock serializes its cancellation with accepting a result.
async function lockRun(c, jobId) {
  const [run] = await rows(c, `SELECT r.*,j.payload#>'{sectionRecovery,scopedAnswer}' AS scoped_answer,j.status AS parent_status
    FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id
    WHERE r.job_id=$1 FOR SHARE OF j FOR UPDATE OF r`, [jobId])
  return run
}

async function refresh(c, jobId) {
  // A blocked dependency propagates through the graph even if no worker is available to claim again.
  await c.query(`WITH RECURSIVE blocked(task_id) AS (
    SELECT task_id FROM pd_section_agent_tasks WHERE job_id=$1 AND state='blocked'
    UNION
    SELECT t.task_id FROM pd_section_agent_tasks t JOIN blocked b ON b.task_id=ANY(t.dependencies)
    WHERE t.job_id=$1 AND t.state='pending'
  ) UPDATE pd_section_agent_tasks SET state='blocked',block_reason='dependency'
    WHERE job_id=$1 AND state='pending' AND task_id IN (SELECT task_id FROM blocked)`, [jobId])
  await c.query(`UPDATE pd_section_agent_runs SET status=s.status FROM (
      SELECT CASE WHEN bool_and(state='approved') THEN 'completed'
        WHEN bool_and(state='blocked') THEN 'blocked'
        WHEN bool_and(state IN ('approved','blocked')) THEN 'partial' ELSE 'running' END AS status
      FROM pd_section_agent_tasks WHERE job_id=$1
    ) s WHERE job_id=$1 AND pd_section_agent_runs.status='running'`, [jobId])
}

async function freeze(c, jobId, reason) {
  await c.query(`UPDATE pd_agent_activity a SET status=$2,stage=$2,updated_at=clock_timestamp()
    FROM pd_section_agent_attempts s WHERE s.id=a.attempt_id AND s.job_id=$1 AND s.state='running'
      AND a.status IN ('running','waiting')`, [jobId,reason])
  await c.query(`UPDATE pd_section_agent_attempts SET state='interrupted',finished_at=now()
    WHERE job_id=$1 AND state='running'`, [jobId])
  await c.query(`UPDATE pd_section_agent_tasks SET state='blocked',block_reason='uncertain'
    WHERE job_id=$1 AND state IN ('researching','reviewing')`, [jobId])
  await c.query("UPDATE pd_section_agent_runs SET status=$2 WHERE job_id=$1 AND status='running'", [jobId, reason])
  await refresh(c, jobId)
}

const stopReason = parent => ['cancelled','cancelling'].includes(parent) ? 'cancelled' : 'interrupted'
const parentAlive = status => ['queued','running'].includes(status)
const blockMessages = {
  uncertain: '上一次执行结果待核实，已停止自动调用。',
  research_failed: '本节研究执行失败。', review_failed: '本节审核执行失败。', review_replay_failed:'原独立审核未通过会话或候选版本校验。',
  field_repair_failed:'本节字段返修未通过技术校验，原回复与失败原因已保留。',
  field_choice_exhausted:'本节最后一次专业字段选择未通过，原答、两次选择及错误均已保留。',
  field_choice_deferred:'专业研究员暂缓采用，已记录本次原始意见。',
  scope_conflict:'独立审核已通过，研究卡仍标为资料不足。已暂停交接，需复核本节可交付范围。',
  insufficient_gate:'研究卡资料不足，当前不能交接已采用结论。',scope_review_failed:'独立范围复核未通过执行校验。',
  dependency: '上游研究未通过，本节暂缓。',
  repeated_feedback: '审核意见重复，本节已停止返工。', retry_limit: '本节已用完返工次数。',
}

function sameBaseline(run, params, planHash) {
  return run.project_id === params.projectId && run.owner_id === params.ownerId
    && run.outline_version === params.outlineVersion && run.input_hash === params.inputHash
    && run.policy_revision === params.policyRevision && run.plan_hash === planHash
}

async function copyCheckpoint(c, from, to, projectId, explicitRecovery=false, recheckTask,stopped,scopedAnswer,newReview) {
  const inherited=explicitRecovery?await listSectionAncestorRecoveries(c,projectId,from):[]
  const completedFinals=explicitRecovery?await listFinalGroundingArchives(c,projectId,from):[]
  // A known failed call can use another original role slot only on explicit continuation.
  // Unknown charges, exhausted attempts and final reviewer blocks survive every successor.
  await c.query(`${sectionCheckpointStatesSql} INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,
        revision,candidate_id,review_id,feedback,feedback_hashes,block_reason,repair_attempt_id,repair_reply_attempt_id,scope_review_attempt_id,review_replay_attempt_id)
    SELECT $2,task_id,position,spec,dependencies,next_state,research_count,review_count,revision,candidate_id,
        review_id,feedback,feedback_hashes,CASE WHEN next_state='blocked' THEN block_reason END,
        CASE WHEN next_state='pending' THEN CASE WHEN previous_format='invalid_json' THEN source_attempt ELSE coalesce(repair_attempt_id,source_attempt) END END,
        CASE WHEN next_state='pending' AND block_reason='field_repair_failed' AND previous_format IS DISTINCT FROM 'invalid_json' THEN source_attempt END,
        CASE WHEN $4 AND next_state='awaiting_review' AND block_reason IN ('review','scope_conflict') THEN review_id END,
        CASE WHEN $4 AND next_state='awaiting_review' AND block_reason IN ('review_failed','review_replay_failed') THEN failed_review_attempt END FROM checkpoint`,
  [from, to, MAX_ROLE_ATTEMPTS,explicitRecovery])
  if(inherited.length)await c.query(`UPDATE pd_section_agent_tasks t SET state='pending',block_reason=NULL,repair_attempt_id=a."sourceAttemptId",repair_reply_attempt_id=NULL
     FROM jsonb_to_recordset($2::jsonb) AS a("taskId" text,"sourceAttemptId" uuid)
     WHERE t.job_id=$1 AND t.task_id=a."taskId" AND t.state='blocked' AND t.block_reason='field_repair_failed'`,[to,JSON.stringify(inherited)])
  if(explicitRecovery)for(const pair of await unusedGroundingPairs(c,projectId,from)){
    await c.query("UPDATE pd_section_agent_tasks SET state='pending',block_reason=NULL,repair_attempt_id=$3,repair_reply_attempt_id=$4 WHERE job_id=$1 AND task_id=$2 AND state='blocked'",[to,pair.taskId,pair.original,pair.second])
  }
  if(completedFinals.length)await c.query(`UPDATE pd_section_agent_tasks t SET state='pending',block_reason=NULL,repair_attempt_id=a."sourceAttemptId",
     repair_reply_attempt_id=a."paidAttemptId",final_grounding_replay_attempt_id=a."finalAttemptId"
     FROM jsonb_to_recordset($2::jsonb) AS a("taskId" text,"sourceAttemptId" uuid,"paidAttemptId" uuid,"finalAttemptId" uuid)
     WHERE t.job_id=$1 AND t.task_id=a."taskId" AND t.state='blocked' AND t.block_reason IN ('grounding_final_failed','grounding_replay_failed') `,
    [to,JSON.stringify(completedFinals)])
  if(explicitRecovery)for(const item of await authorizedReviewReplaySources(c,projectId,from)){
   await c.query("UPDATE pd_section_agent_tasks SET state='pending',block_reason=NULL,authorized_revision_replay_attempt_id=$3,authorized_review_revision=$4 WHERE job_id=$1 AND task_id=$2 AND state='blocked'",
    [to,item.taskId,item.attemptId,item.grant])
  }
  if(explicitRecovery)for(const item of await unstartedReviewRevisions(c,projectId,from)){
    await c.query(`UPDATE pd_section_agent_tasks SET state='pending',block_reason=NULL,research_count=$3,
      authorized_review_revision=$4 WHERE job_id=$1 AND task_id=$2 AND state='blocked'`,[to,item.taskId,item.grant.sourceResearchCount,JSON.stringify(item.grant)])
  }
  if(newReview){
    const paid=await incompleteReviewSource(c,projectId,from)
    if(!paid||paid.attemptId!==newReview.attemptId||paid.candidateId!==newReview.candidateId||paid.failure.responseHash!==newReview.proof.responseHash||
      paid.failure.promptHash!==newReview.proof.promptHash||newReview.proof.projectId!==projectId)throw error('RESUME_MISMATCH','残缺审核未绑定当前原稿。')
    await c.query("UPDATE pd_section_agent_tasks SET state='awaiting_review',block_reason=NULL,review_replay_attempt_id=NULL WHERE job_id=$1 AND task_id=$2 AND candidate_id=$3 AND review_count<$4",
      [to,paid.taskId,paid.candidateId,MAX_ROLE_ATTEMPTS])
  }
  if(scopedAnswer){
    const paid=await scopedAnswerSource(c,projectId,from)
    if(!paid||paid.attemptId!==scopedAnswer.attemptId||paid.taskId!==scopedAnswer.taskId||paid.revision!==scopedAnswer.revision)throw error('RESUME_MISMATCH','原逐项核证回执不匹配。')
    await c.query("UPDATE pd_section_agent_tasks SET state='pending',block_reason=NULL,repair_attempt_id=NULL WHERE job_id=$1 AND task_id=$2 AND candidate_id IS NULL",[to,paid.taskId])
  }
  if(stopped){
    const {rowCount}=await c.query(`UPDATE pd_section_agent_tasks dst SET state='pending',block_reason=NULL,repair_attempt_id=src.repair_attempt_id
      FROM pd_section_agent_tasks src WHERE dst.job_id=$1 AND src.job_id=$2 AND src.task_id=dst.task_id AND dst.task_id=$3
       AND dst.state='blocked' AND dst.block_reason='uncertain'`,[to,from,stopped.taskId])
    if(rowCount!==1)throw error('RESUME_MISMATCH','中止章节的原候选状态已改变。')
  }
  if(recheckTask){
    const {rowCount}=await c.query(`UPDATE pd_section_agent_tasks SET state='pending',block_reason=NULL,revision=revision+1,
      candidate_id=NULL,review_id=NULL,feedback='{}',authorized_review_revision=NULL,repair_attempt_id=NULL,repair_reply_attempt_id=NULL,final_grounding_replay_attempt_id=NULL
      WHERE job_id=$1 AND task_id=$2 AND state='blocked' AND block_reason IN ('grounding_replay_failed','research_failed','field_repair_failed','review')`,[to,recheckTask])
    if(rowCount!==1)throw error('RECHECK_SOURCE','原待核章节已变更。')
  }
  await refresh(c, to)
}

async function copyAuthorizedReviewCheckpoint(c,from,to,grant){
  // Only the named rejected section is reopened. Selected dependants keep waiting until that section passes independent review.
  await c.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies,state,research_count,review_count,revision,
      candidate_id,review_id,feedback,feedback_hashes,block_reason,authorized_review_revision)
    SELECT $2,task_id,position,spec,dependencies,
      CASE WHEN task_id=$3 OR block_reason='dependency' THEN 'pending' ELSE state END,research_count,review_count,
      revision+CASE WHEN task_id=$3 THEN 1 ELSE 0 END,candidate_id,review_id,feedback,feedback_hashes,
      CASE WHEN task_id=$3 OR block_reason='dependency' THEN NULL ELSE block_reason END,
      CASE WHEN task_id=$3 THEN $4::jsonb ELSE authorized_review_revision END
    FROM pd_section_agent_tasks WHERE job_id=$1`,[from,to,grant.taskId,JSON.stringify(grant)])
  await refresh(c,to)
}

function validGroundingHash(value){return typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value)}
async function verifyFinalGrounding(c,run,task,attemptId,value,receipt,failed){
  const replay=receipt.scope==='section-replay'
  const record=replay?receipt:receipt.formatRetry,second=record.previousGrounding,proof=second?.proof
  const mismatch=()=>error('RECEIPT_MISMATCH','最终来源核对必须绑定本节原研究、已付的来源重核和同一冻结版本。')
  const [previous]=await rows(c,`WITH RECURSIVE chain AS (
     SELECT job_id,resume_from FROM pd_section_agent_runs WHERE job_id=$1
     UNION SELECT r.job_id,r.resume_from FROM pd_section_agent_runs r JOIN chain n ON r.job_id=n.resume_from
       WHERE r.project_id=$2 AND r.owner_id=$3 AND r.outline_version=$4 AND r.policy_revision=$5 AND r.plan_hash=$6
   ) SELECT a.job_id,a.receipt FROM pd_section_agent_attempts a JOIN chain n ON n.job_id=a.job_id
     WHERE a.id=$7 AND a.task_id=$8 AND a.revision=$9 AND a.role='research' AND a.state='failed' AND a.failure->>'uncertain'='false'
       AND a.finished_at IS NOT NULL AND EXISTS(SELECT 1 FROM chain WHERE job_id=$10)`,
   [run.job_id,run.project_id,run.owner_id,run.outline_version,run.policy_revision,run.plan_hash,task.repair_reply_attempt_id,task.task_id,task.revision,record.sourceJobId])
  const prior=previous?.receipt,ground=prior?.formatRetry
  const proofKeys=['projectId','attemptId','sessionId','role','policyRevision','eventCount','transcriptHash','promptHash','responseHash']
  if(!second||!ground||ground.reason!=='grounding'||!Number.isSafeInteger(ground.originalCount)||ground.originalCount<1||
     ground.sourceJobId!==record.sourceJobId||ground.sourceAttemptId!==task.repair_attempt_id||!proofKeys.every(k=>ground.proof?.[k]===record.proof?.[k])||
     previous.job_id!==second.sourceJobId||second.sourceAttemptId!==task.repair_reply_attempt_id||second.sourceAttemptId===record.sourceAttemptId||
     prior.scope!=='section-agent'||prior.role!=='research'||prior.outcome!=='completed'||prior.attemptId!==second.sourceAttemptId||
     prior.sessionId!=='section-research-'+second.sourceAttemptId||prior.requestedPolicyRevision!==run.policy_revision||
     !prior.actualRoute?.provider||!prior.actualRoute?.model||!prior.parent?.requests?.length||!prior.calls?.length||
     proof?.projectId!==run.project_id||proof?.attemptId!==second.sourceAttemptId||proof?.role!=='research'||proof?.sessionId!==prior.sessionId||
     proof?.policyRevision!==run.policy_revision||proof?.promptHash!==ground.requestHash||proof?.responseHash!==ground.responseHash||prior.eventCount!=null&&proof?.eventCount!==prior.eventCount||
     ![proof?.transcriptHash,proof?.promptHash,proof?.responseHash].every(validGroundingHash)||
     (!failed&&(!Array.isArray(value.finding?.conclusions)||value.finding.conclusions.length!==ground.originalCount)))throw mismatch()
  if(replay){
    if(receipt.formatRetry||receipt.fieldRepair||receipt.replayedRepair||receipt.semanticRepair||receipt.fieldChoiceCorrection)throw mismatch()
  }else if(record.reason!=='grounding_final'||task.research_count!==await groundingRoleLimit(c,run.job_id,task.task_id)||record.originalCount!==ground.originalCount||
     receipt.scope!=='section-agent'||receipt.role!=='research'||receipt.outcome!=='completed'||receipt.attemptId!==attemptId||
     receipt.sessionId!=='section-research-'+attemptId||receipt.sessionId===prior.sessionId||receipt.sessionId===record.proof.sessionId||
     receipt.requestedPolicyRevision!==run.policy_revision||!receipt.parent?.requests?.length||!receipt.actualRoute?.provider||!receipt.actualRoute?.model||
     ![record.requestHash,record.responseHash,record.evidenceTableHash].every(validGroundingHash))throw mismatch()
}

async function frozenDependencies(c,jobId,dependencies){
  return dependencies.length ? await rows(c, `SELECT t.task_id AS "taskId",coalesce(r.result->'adoptedCandidate',a.result) AS candidate
        FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
        JOIN pd_section_agent_attempts r ON r.id=t.review_id
        WHERE t.job_id=$1 AND t.task_id=ANY($2::text[]) AND t.state='approved'
        ORDER BY array_position($2::text[],t.task_id)`, [jobId, dependencies]) : []
}

async function verifyReviewReplay(c,run,task,value,receipt,failed){
  const replay=receipt?.scope==='section-review-replay'
  if(!replay&&(!task.review_replay_attempt_id||failed&&!receipt))return
  const mismatch=()=>error('RECEIPT_MISMATCH','独立审核回放与原失败尝试、候选或原审核决定不符。')
  if(!replay||!task.review_replay_attempt_id||task.role!=='review'||receipt.role!=='review'||receipt.parent||receipt.actualRoute||receipt.attemptId||
    receipt.sourceAttemptId!==task.review_replay_attempt_id)throw mismatch()
  const [source]=await rows(c,`SELECT a.job_id,a.receipt AS execution,a.failure,card.result AS candidate
    FROM pd_section_agent_attempts a JOIN pd_section_agent_runs r ON r.job_id=a.job_id
    JOIN pd_section_agent_tasks t ON t.job_id=a.job_id AND t.task_id=a.task_id AND t.revision=a.revision
    JOIN pd_section_agent_attempts card ON card.id=t.candidate_id AND card.id=$5 AND card.task_id=a.task_id AND card.revision=a.revision AND card.role='research' AND card.state='saved'
    WHERE (a.job_id=$7 OR EXISTS(SELECT 1 FROM pd_section_agent_runs mid JOIN pd_section_agent_tasks old_task ON old_task.job_id=mid.job_id
       WHERE mid.job_id=$7 AND mid.resume_from=a.job_id AND mid.project_id=r.project_id AND mid.owner_id=r.owner_id AND mid.plan_hash=r.plan_hash
       AND mid.outline_version=r.outline_version AND mid.policy_revision=r.policy_revision AND old_task.task_id=t.task_id
       AND old_task.candidate_id=t.candidate_id AND old_task.revision=t.revision AND old_task.review_replay_attempt_id=a.id AND old_task.block_reason='review_replay_failed'))
      AND a.id=$1 AND a.job_id=$2 AND r.project_id=$3 AND a.task_id=$4 AND a.revision=$6 AND a.role='review' AND a.state='failed'
      AND a.failure->>'code'='SECTION_INVALID' AND a.failure->>'uncertain'='false' AND a.receipt->>'outcome'='completed'
      AND a.receipt->>'scope'='section-agent' AND a.receipt->>'attemptId'=a.id::text AND a.receipt->>'role'='review'`,
  [task.review_replay_attempt_id,receipt.sourceJobId,run.project_id,task.task_id,task.candidate_id,task.revision,run.resume_from])
  const proof=receipt.proof
  if(!source||source.candidate?.candidateHash!==receipt.candidateHash||proof?.attemptId!==receipt.sourceAttemptId||proof?.role!=='review'||proof.projectId!==run.project_id||
    proof.policyRevision!==run.policy_revision||proof.sessionId!==source.execution.sessionId||proof.sessionId!=='section-review-'+proof.attemptId||
    ![proof.promptHash,proof.responseHash,proof.transcriptHash].every(h=>/^[a-f0-9]{64}$/u.test(h??''))||
    source.failure.promptHash&&source.failure.promptHash!==proof.promptHash||source.failure.responseHash&&source.failure.responseHash!==proof.responseHash||
    typeof receipt.sourceResponse!=='string'||digest(receipt.sourceResponse)!==proof.responseHash)throw mismatch()
  if(!failed){
    const dependencies=await frozenDependencies(c,source.job_id,task.dependencies)
    const original=sectionReview(receipt.sourceResponse,task.spec,source.candidate,sectionReviewEvidence(source.candidate,dependencies),sectionReviewEcho(source.candidate,dependencies,task.feedback))
    if(!isDeepStrictEqual(value,original))throw mismatch()
  }
}

async function verifyAuthorizedRevision(c,run,task,attemptId,value,receipt,failed){
  const grant=task.authorized_review_revision,trace=receipt?.authorizedReviewRevision
  if(!trace&&(!grant||task.role!=='research'||failed))return
  const mismatch=()=>error('RECEIPT_MISMATCH','限定返修须沿用管理员确认的原候选、审核、字段和一次实际研究会话。')
  const replay=!!task.authorized_revision_replay_attempt_id
  let native=receipt,nativeAttemptId=attemptId,baseline=run.resume_from
  if(replay){
   const source=(await authorizedReviewReplaySources(c,run.project_id,run.resume_from)).find(item=>item.taskId===task.task_id)
   if(!source||receipt.scope!=='authorized-review-replay'||receipt.sourceAttemptId!==task.authorized_revision_replay_attempt_id||
      receipt.sourceAttemptId!==source.attemptId||receipt.sourceJobId!==source.sourceJobId||
      !isDeepStrictEqual(source.grant,grant)||receipt.attemptId||receipt.actualRoute||receipt.parent)throw mismatch()
   const [paid]=await rows(c,"SELECT a.receipt,r.resume_from FROM pd_section_agent_attempts a JOIN pd_section_agent_runs r ON r.job_id=a.job_id WHERE a.id=$1 AND a.job_id=$2 AND r.project_id=$3 AND a.task_id=$4 AND a.revision=$5 AND a.role='research' AND a.state='failed'",
    [receipt.sourceAttemptId,source.sourceJobId,run.project_id,task.task_id,task.revision])
   const proof=receipt.proof
   if(!paid||!isDeepStrictEqual(trace,paid.receipt?.authorizedReviewRevision)||proof?.attemptId!==receipt.sourceAttemptId||
      proof.sessionId!==paid.receipt.sessionId||proof.role!=='research'||proof.projectId!==run.project_id||proof.policyRevision!==run.policy_revision||
      proof.promptHash!==trace.promptHash||proof.responseHash!==trace.responseHash||!validGroundingHash(proof.transcriptHash))throw mismatch()
   native=paid.receipt;nativeAttemptId=receipt.sourceAttemptId;baseline=paid.resume_from
  }else if(receipt.scope==='authorized-review-replay')throw mismatch()
  if(!grant||!trace||task.role!=='research'||task.task_id!==grant.taskId||task.review_id!==grant.reviewAttemptId||task.candidate_id!==grant.sourceCandidateId||
     task.revision!==grant.sourceRevision+1||task.research_count!==(grant.sourceResearchCount??MAX_ROLE_ATTEMPTS)+1||
     native.scope!=='section-agent'||native.role!=='research'||native.outcome!=='completed'||native.attemptId!==nativeAttemptId||native.sessionId!=='section-research-'+nativeAttemptId||
     native.requestedPolicyRevision!==run.policy_revision||!native.actualRoute?.model||!native.actualRoute?.provider||!native.parent?.requests?.length||
     native.calculations?.length||native.webFetches?.length||trace.reviewAttemptId!==grant.reviewAttemptId||trace.sourceCandidateHash!==grant.sourceCandidateHash||
     ![trace.promptHash,trace.responseHash].every(validGroundingHash))throw mismatch()
  const unused=(await unstartedReviewRevisions(c,run.project_id,baseline)).find(item=>item.taskId===task.task_id&&isDeepStrictEqual(item.grant,grant))
  if(unused)baseline=unused.reviewJob
  const [prior]=await rows(c,`SELECT a.result AS candidate,v.result AS review FROM pd_section_agent_tasks t
    JOIN pd_section_agent_attempts a ON a.id=t.candidate_id JOIN pd_section_agent_attempts v ON v.id=t.review_id
    WHERE t.job_id=$1 AND t.task_id=$2 AND t.candidate_id=$3 AND t.review_id=$4 AND t.revision=$5`,
    [baseline,task.task_id,grant.sourceCandidateId,grant.reviewAttemptId,grant.sourceRevision])
  if(prior?.candidate?.candidateHash!==grant.sourceCandidateHash)throw mismatch()
  const scope=sectionReviewRevisionScope(prior.candidate,prior.review,!!grant.consistency,!!grant.gapTargets,false,!!grant.allowAppendGaps)
  const scopeKeys=['targets','allowAnswer','answerLine','answerLines','gapTargets','sourceMaterialIds','allowAppendGaps']
  if(scopeKeys.some(key=>!isDeepStrictEqual(scope[key],grant[key])||!isDeepStrictEqual(scope[key],trace[key]))||
     !!trace.allowOriginalRead!==!!grant.allowOriginalRead)throw mismatch()
  if(failed)return
  const before=prior.candidate.finding,after=value.finding
  const {candidateHash,...body}=value,allowed=sectionReviewEvidence(prior.candidate,await frozenDependencies(c,run.job_id,task.dependencies))
  const added=value.evidence?.slice(allowed.length)??[], oldGaps=before.gaps??[], newGaps=after?.gaps??[]
  if(!after||candidateHash!==digest(body)||!isDeepStrictEqual(value.evidence?.slice(0,allowed.length),allowed)||
     added.some(entry=>!grant.allowOriginalRead||entry.kind!=='content'||!scope.sourceMaterialIds?.includes(entry.materialId)||
       !entry.quote||!validGroundingHash(entry.contentHash))||!isDeepStrictEqual(before.skillIds,after.skillIds)||
     (scope.allowAppendGaps?newGaps.length<oldGaps.length:oldGaps.length!==newGaps.length)||oldGaps.some((gap,i)=>!scope.gapTargets?.includes(i)&&gap!==newGaps[i])||
     before.conclusions.length!==after.conclusions.length||value.calculations?.length||
     !isDeepStrictEqual(prior.candidate.contextualReferences,value.contextualReferences)||
     before.conclusions.some((old,i)=>!scope.targets.includes(i)&&!isDeepStrictEqual(old,after.conclusions[i]))||
     before.status!==after.status&&!(before.status==='supported'&&after.status==='conditional')||!scope.allowAnswer&&before.answer!==after.answer)throw mismatch()
  const answerLines=scope.answerLines??(scope.answerLine!==undefined?[scope.answerLine]:null)
  if(answerLines){
    const a=before.answer.split('\n'),b=after.answer.split('\n')
    if(a.length!==b.length||a.some((line,i)=>!answerLines.includes(i)&&line!==b[i]))throw mismatch()
  }
}

function reviewerOutcome(review, task) {
  if(review.platformGate)return {state:'blocked',reason:review.platformGate.scopeReviewEligible?'scope_conflict':'insufficient_gate'}
  if(review.scopeReview&&review.decision==='blocked')return {state:'blocked',reason:'scope_declined'}
  if (review.decision === 'pass') return { state: 'approved', reason: null }
  if (review.decision === 'blocked') return { state: 'blocked', reason: 'review' }
  const normalized = review.issues.map(issue => issue.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase())
  const signature = digest([...new Set(normalized)].sort())
  if (task.feedback_hashes.includes(signature)) return { state: 'blocked', reason: 'repeated_feedback' }
  if (task.revision >= MAX_REVISIONS || task.research_count >= MAX_ROLE_ATTEMPTS || task.review_count >= MAX_ROLE_ATTEMPTS) {
    return { state: 'blocked', reason: 'retry_limit' }
  }
  return { state: 'pending', reason: null, signature }
}

function publicFinding(finding) {
  if (!finding || typeof finding.answer !== 'string') return null
  return publicBusinessData({
    answer: finding.answer, status: ['supported','conditional','insufficient'].includes(finding.status) ? finding.status : null,
    conclusions: (Array.isArray(finding.conclusions) ? finding.conclusions : [])
      .filter(item => ['fact','inference','proposal'].includes(item?.kind) && typeof item.text === 'string')
      .map(({ kind, text }) => ({ kind, text })),
    gaps: (Array.isArray(finding.gaps) ? finding.gaps : []).filter(gap => typeof gap === 'string'),
  })
}

function publicCalculations(candidates, receipts) {
  if (!Array.isArray(candidates) || !Array.isArray(receipts)) return []
  const result = []
  for (const saved of candidates) {
    if (!saved?.callId || !receipts.some(r => isDeepStrictEqual(r, saved))) continue
    const { callId, ...record } = saved
    if (!verifiedCalculation(record)) continue
    const inputs = record.inputs.map(({ id, label, literal, value, unit, basis }) => ({ id, label, literal, value, unit, basis }))
    const steps = record.steps.map(({ id, label, operation, operands, weights, value, unit, basis }) =>
      ({ id, label, operation, operands, ...(weights ? { weights } : {}), value, unit, basis }))
    result.push({ title: record.title, inputs, steps })
  }
  return publicBusinessData(result)
}

const roles = { pending: 'research', researching: 'research', awaiting_review: 'review', reviewing: 'review' }
function requestSequence(calls) {
  const sequence=[]
  for(const call of calls??[]){
    if(typeof call?.provider!=='string'||typeof call.model!=='string')continue
    const previous=sequence.at(-1)
    if(previous?.provider===call.provider&&previous.model===call.model)previous.count++
    else sequence.push({provider:call.provider,model:call.model,count:1})
  }
  return sequence
}
function sectionSummary(row) {
  const stopped = ['cancelled','interrupted'].includes(row.run_status)
  const status = stopped && roles[row.state] ? row.run_status : row.state
  const note = blockMessages[row.block_reason]
  const gate=row.platform_gate??(row.legacy_ambiguous?{reason:'legacy_review_origin_unverified',gaps:row.legacy_gaps}:null)
  const calculations = status === 'approved' ? publicCalculations(row.candidate_calculations, row.tool_calculations) : []
  return {
    taskId: row.task_id, chapterId: row.chapter_id, title: publicBusinessData(row.title),
    status, role: roles[status] ?? null, attempts: row.research_count + row.review_count,
    ...(status==='blocked'?{blockReason:row.block_reason,blockKind:row.legacy_ambiguous?'unverified_review':row.block_reason==='dependency'?'dependency':
      row.block_reason==='field_choice_deferred'?'professional_defer':['scope_conflict','insufficient_gate'].includes(row.block_reason)?'platform_gate':['review','scope_declined','repeated_feedback','retry_limit'].includes(row.block_reason)?'review':'execution'}:{}),
    revision: row.revision, issues: publicBusinessData(gate?[]:note ? [...row.feedback, note] : row.feedback),
    allowedSkillIds:row.skill_ids, skillIds:row.used_skills??[],
    ...(row.issue_details?.length?{issueDetails:publicBusinessData(row.issue_details)}:{}),
    ...(row.review_details?{reviewDetails:publicBusinessData(row.review_details)}:{}),
    ...(row.model_decision?{modelDecision:row.model_decision,modelIssues:publicBusinessData(row.model_issues??[])}:{}),
    ...(gate?{platformGate:publicBusinessData(gate)}:{}),
    ...(row.scope_review?{scopeReview:publicBusinessData(row.scope_review)}:{}),
    ...(status === 'approved' ? { finding: publicFinding(row.finding) } : {}),
    ...(calculations.length ? { calculations } : {}),
  }
}

async function statusFor(c, projectId, jobId) {
  // One snapshot for counters and sections. Raw evidence and execution receipts stay in the audit table.
  const snapshot = await rows(c, `SELECT r.job_id,r.outline_version,r.input_hash,r.status AS run_status,
      t.task_id,t.spec->>'chapterId' AS chapter_id,t.spec->>'title' AS title,t.spec->'skillIds' AS skill_ids,
      t.state,t.revision,t.research_count,t.review_count,t.feedback,t.block_reason,
      a.result->'finding'->'skillIds' AS used_skills,CASE WHEN t.state='approved' THEN coalesce(rev.result->'adoptedCandidate',a.result)->'finding' END AS finding,
      rev.result->>'modelDecision' AS model_decision,rev.result->'modelIssues' AS model_issues,rev.result->'issueDetails' AS issue_details,rev.result->'reviewDetails' AS review_details,rev.result->'platformGate' AS platform_gate,rev.result->'scopeReview' AS scope_review,
      t.block_reason='review' AND rev.result->>'decision'='blocked' AND NOT (rev.result?'modelDecision') AND a.result->'finding'->>'status'='insufficient'
        AND rev.result->'issues'=a.result->'finding'->'gaps' AS legacy_ambiguous,a.result->'finding'->'gaps' AS legacy_gaps,
      CASE WHEN t.state='approved' THEN coalesce(rev.result->'adoptedCandidate',a.result)->'calculations' END AS candidate_calculations,
      CASE WHEN t.state='approved' THEN coalesce(original.receipt->'calculations',a.receipt->'calculations') END AS tool_calculations
    FROM (SELECT job_id,outline_version,input_hash,status FROM pd_section_agent_runs
      WHERE project_id=$1 AND ($2::uuid IS NULL OR job_id=$2) ORDER BY sequence_id DESC LIMIT 1) r
    JOIN pd_section_agent_tasks t ON t.job_id=r.job_id
    LEFT JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
    LEFT JOIN pd_section_agent_attempts rev ON rev.id=t.review_id
    LEFT JOIN pd_section_agent_attempts original ON original.id::text=coalesce(a.receipt#>>'{previousGrounding,sourceAttemptId}',a.receipt->>'sourceAttemptId',a.receipt->'fieldRepair'->>'sourceAttemptId',a.receipt->'semanticRepair'->>'sourceAttemptId',a.receipt->'fieldChoiceCorrection'->>'sourceAttemptId')
      AND original.task_id=t.task_id AND original.role='research' AND original.state='failed'
    ORDER BY t.position`, [projectId, jobId ?? null])
  if (!snapshot.length) return null
  const first = snapshot[0], sections = snapshot.map(sectionSummary)
  const counts = { total: sections.length, approved: 0, blocked: 0, active: 0 }
  for (const section of sections) {
    if (section.status === 'approved') counts.approved++
    if (section.status === 'blocked') counts.blocked++
    if (['researching','reviewing'].includes(section.status)) counts.active++
  }
  return { jobId: first.job_id, outlineVersion: first.outline_version, inputHash: first.input_hash,
    status: first.run_status, counts, sections }
}

export async function createSectionAgentStore(db, { getInstanceLimits = async () => ({}) } = {}) {
  await transaction(db, async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext(current_database() || ':' || current_schema() || ':section-agent-init'))")
    await c.query(migration)
    const staleRuns = await rows(c, `SELECT r.job_id,j.status FROM pd_section_agent_runs r JOIN jobs j ON j.id=r.job_id
      WHERE r.status='running' AND j.status NOT IN ('running','queued') FOR SHARE OF j FOR UPDATE OF r`)
    for (const run of staleRuns) await freeze(c, run.job_id, stopReason(run.status))
  })

  async function open(input) {
    const params = parsed(runSchema, input, 'PLAN_INVALID', '逐节任务缺少项目、父任务或冻结版本。')
    const tasks = validatePlan(input.tasks)
    const planHash = digest(JSON.parse(JSON.stringify(tasks)))
    const { jobId, projectId, ownerId, outlineVersion, policyRevision, inputHash, resumeFromJobId = null } = params
    return transaction(db, async c => {
      const [parent] = await rows(c, 'SELECT status,payload FROM jobs WHERE id=$1 AND project_id=$2 FOR UPDATE', [jobId, projectId])
      if (!parent) throw error('RUN_PARENT', '逐节任务的项目与父任务不匹配。', 404)
      const grant=params.authorizedReviewRevision,stored=parent.payload?.sectionRecovery?.authorizedReviewRevision
      if(!isDeepStrictEqual(grant,stored)||grant&&(!params.sourceInputHash||!resumeFromJobId||parent.payload.sectionRecovery.jobId!==resumeFromJobId||
         parent.payload.recoverSectionRunJobId!==resumeFromJobId||parent.payload.authorizeReviewRevision!==grant.taskId)){
        throw error('REVIEW_REVISION_SOURCE','限定返修只有已留档的管理员授权才能领取。')
      }
      const [old] = await rows(c, 'SELECT * FROM pd_section_agent_runs WHERE job_id=$1 FOR UPDATE', [jobId])
      if (old) {
        if (!sameBaseline(old, params, planHash) || old.resume_from !== resumeFromJobId) {
          throw error('RUN_CONFLICT', '此父任务已经绑定另一份逐节编排。')
        }
        return statusFor(c, projectId, jobId)
      }
      if (!parentAlive(parent.status)) throw error('RUN_INACTIVE', '父任务已停止，无法启动逐节研究。')
      if (resumeFromJobId) {
        const source = await lockRun(c, resumeFromJobId)
        if (!source || !sameBaseline(source, {...params,inputHash:params.sourceInputHash??params.inputHash}, planHash)) throw error('RESUME_MISMATCH', '原任务与当前项目、版本或冻结编排不一致。')
        const stopped=parent.payload?.sectionRecovery?.stopped
        if(stopped){
         const verified=await stoppedResearchSource(c,projectId,resumeFromJobId,stopped.attemptId)
         if(!verified||verified.taskId!==stopped.taskId||stopped.reason!=='aborted'||!validGroundingHash(stopped.transcriptHash)||
          stopped.attemptId!==parent.payload.resumeStoppedAttempt||!stopped.authorizedBy)throw error('RESUME_MISMATCH','原中止回执已变化。')
        }
        const recheck=parent.payload?.sectionRecovery?.recheckTask
        if(recheck){
          const scoped=parent.payload.scopedResearch?.[recheck],request=parent.payload.recheckScope
          const sourceRecord=await scopeRecheckSource(c,projectId,resumeFromJobId,recheck)
          if(!sourceRecord||request?.taskId!==recheck||request.instruction!==scoped?.instruction||
             scoped.sourceJobId!==resumeFromJobId||sourceRecord.review_id&&(scoped.supplement?.reviewAttemptId!==sourceRecord.review_id||
               scoped.supplement.priorCandidateHash!==sourceRecord.candidate_hash||!scoped.supplement.newPassageCount)||
              (sourceRecord.previous?
               scoped.reconciliation?.attemptId!==sourceRecord.retry_id||!isDeepStrictEqual(scoped.claims,sourceRecord.previous.claims):
               scoped.archiveAttemptId!==sourceRecord.archive.finalAttemptId||scoped.archivePromptHash!==sourceRecord.archive.finalIdentity.promptHash||scoped.claims.length!==sourceRecord.archive.originalCount)||
             
             request.count!==scoped.claims.length||!scoped.authorizedBy||grant)throw error('RECHECK_SOURCE','核对范围与原会话不一致。')
        }
        if(grant){
          const checked=await authorizedSectionReviewRevisionSource(c,projectId,resumeFromJobId,grant.taskId,!!grant.consistency)
          const {authorizedBy,...binding}=grant
          if(!checked||!isDeepStrictEqual(binding,checked.authorizedReviewRevision))throw error('REVIEW_REVISION_SOURCE','限定返修对应的原研究、审核或剩余次数已变化。')
        }
        if (source.status === 'running') {
          if (parentAlive(source.parent_status)) throw error('RESUME_ACTIVE', '原逐节任务仍在执行。')
          await freeze(c, resumeFromJobId, stopReason(source.parent_status))
        }
        if (source.status !== 'completed') {
          if (source.continuation_id) throw error('RESUME_CONFLICT', '该阶段已有后续任务承接原有预算。')
          await c.query('UPDATE pd_section_agent_runs SET continuation_id=$2 WHERE job_id=$1', [resumeFromJobId, jobId])
        }
      }
      await c.query(`INSERT INTO pd_section_agent_runs(job_id,project_id,owner_id,outline_version,input_hash,policy_revision,plan_hash,resume_from)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [jobId, projectId, ownerId, outlineVersion, inputHash, policyRevision, planHash, resumeFromJobId])
      if(grant)await copyAuthorizedReviewCheckpoint(c,resumeFromJobId,jobId,grant)
      else if (resumeFromJobId){
        const target=parent.payload?.sectionRecovery?.recheckTask
        await copyCheckpoint(c,resumeFromJobId,jobId,projectId,!!params.sourceInputHash&&!target,target,parent.payload?.sectionRecovery?.stopped,parent.payload?.sectionRecovery?.scopedAnswer,parent.payload?.sectionRecovery?.newReview)
      }
      else await c.query(`INSERT INTO pd_section_agent_tasks(job_id,task_id,position,spec,dependencies)
        SELECT $1,spec->>'id',position,spec,ARRAY(SELECT jsonb_array_elements_text(spec->'dependsOn'))
        FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS plan(spec,position)`, [jobId, JSON.stringify(tasks)])
      return statusFor(c, projectId, jobId)
    })
  }

  async function claim(jobId) {
    return transaction(db, async c => {
      const run = await lockRun(c, jobId)
      if (!run || run.status !== 'running' || run.parent_status !== 'running') return null
      const ready = await rows(c, `SELECT t.task_id,t.spec,t.state FROM pd_section_agent_tasks t
        WHERE t.job_id=$1 AND t.state IN ('pending','awaiting_review') AND (t.state<>'pending' OR t.authorized_review_revision IS NULL OR t.authorized_revision_replay_attempt_id IS NOT NULL OR t.research_count=COALESCE((t.authorized_review_revision->>'sourceResearchCount')::integer,3)) AND NOT EXISTS (
          SELECT 1 FROM pd_section_agent_tasks dep WHERE dep.job_id=t.job_id
          AND dep.task_id=ANY(t.dependencies) AND dep.state<>'approved'
        ) ORDER BY (t.state='awaiting_review') DESC,t.position`, [jobId])
      if (!ready.length) return null

      // Dispatch decisions share a lock within the project. Counts are separate for each Agent.
      await lockProjectAgents(c,run.project_id)
      const limits = await getInstanceLimits(c)
      const occupied = await countProjectAgents(c,run.project_id)
      const next = ready.find(task=>agentHasCapacity(limits,occupied,sectionAgentRoleId(task.spec,roles[task.state])))
      if (!next) return { waitingForCapacity: true }

      const [task] = await rows(c, `SELECT t.*,a.result AS candidate,s.receipt AS source_receipt,s.failure AS source_failure,s.job_id AS source_job,
          b.receipt AS reply_receipt,b.failure AS reply_failure,b.job_id AS reply_job,v.receipt AS prior_review,v.job_id AS prior_review_job,broken.receipt AS failed_review_receipt,broken.failure AS failed_review_error,broken.job_id AS failed_review_job,
          last.receipt AS final_receipt,last.failure AS final_error,last.job_id AS final_job,prior_feedback.result AS authorized_feedback,
          paid_revision.receipt AS authorized_replay_receipt,paid_revision.failure AS authorized_replay_failure,paid_revision.job_id AS authorized_replay_job
        FROM pd_section_agent_tasks t LEFT JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
        LEFT JOIN pd_section_agent_attempts s ON s.id=t.repair_attempt_id AND s.task_id=t.task_id AND s.revision=t.revision AND s.role='research' AND s.state='failed'
        LEFT JOIN pd_section_agent_attempts b ON b.id=t.repair_reply_attempt_id AND b.task_id=t.task_id AND b.revision=t.revision AND b.role='research' AND b.state='failed'
        LEFT JOIN pd_section_agent_attempts last ON last.id=t.final_grounding_replay_attempt_id AND last.task_id=t.task_id AND last.revision=t.revision AND last.role='research' AND last.state='failed'
        LEFT JOIN pd_section_agent_attempts prior_feedback ON prior_feedback.id=t.review_id AND prior_feedback.role='review' AND prior_feedback.state='saved'
        LEFT JOIN pd_section_agent_attempts v ON v.id=t.scope_review_attempt_id AND v.task_id=t.task_id AND v.revision=t.revision AND v.role='review' AND v.state='saved'
        LEFT JOIN pd_section_agent_attempts broken ON broken.id=t.review_replay_attempt_id AND broken.role='review' AND broken.state='failed'
          AND broken.task_id=t.task_id AND broken.revision=t.revision
        LEFT JOIN pd_section_agent_attempts paid_revision ON paid_revision.id=t.authorized_revision_replay_attempt_id
         AND paid_revision.task_id=t.task_id AND paid_revision.revision=t.revision AND paid_revision.role='research' AND paid_revision.state='failed'
        WHERE t.job_id=$1 AND t.task_id=$2`, [jobId,next.task_id])
      const role = roles[task.state], attemptId = randomUUID()
      const archive=run.scoped_answer
      const scopedReplay=role==='research'&&!task.candidate_id&&archive?.taskId===task.task_id&&archive.revision===task.revision?await scopedAnswerSource(c,run.project_id,run.resume_from):null
      if(scopedReplay&&scopedReplay.attemptId!==archive.attemptId)throw error('RECEIPT_MISMATCH','已付核证原档已变更。')
      const identity=await assignAgentInstance(c,{projectId:run.project_id,role:sectionAgentRoleId(task.spec,role),
        jobId,attemptId,taskId:task.task_id,target:{kind:'section',id:task.task_id,version:run.outline_version,title:task.spec.title,...(task.spec.publishedSection?{draftId:task.spec.publishedSection.draftId}:{})},
        stage:'preparing'})
      await c.query('INSERT INTO pd_section_agent_attempts(id,job_id,task_id,role,revision,instance_id) VALUES($1,$2,$3,$4,$5,$6)',
        [attemptId, jobId, task.task_id, role, task.revision,identity.instanceId])
      await c.query(`UPDATE pd_section_agent_tasks SET state=$3,
        research_count=research_count+CASE WHEN $3='researching' AND final_grounding_replay_attempt_id IS NULL AND authorized_revision_replay_attempt_id IS NULL AND NOT $4 THEN 1 ELSE 0 END,
        review_count=review_count+CASE WHEN $3='reviewing' AND review_replay_attempt_id IS NULL THEN 1 ELSE 0 END
        WHERE job_id=$1 AND task_id=$2`, [jobId, task.task_id, role === 'research' ? 'researching' : 'reviewing',!!scopedReplay])
      const dependencies=await frozenDependencies(c,jobId,task.dependencies)
      return { ...identity,attemptId, taskId: task.task_id, role, spec: task.spec, candidate: task.candidate, feedback: task.feedback, dependencies,
        ...(scopedReplay?{scopedReplay,replayOnly:true}:{}),
        ...(role==='research'&&task.authorized_revision_replay_attempt_id?{replayOnly:true,authorizedReviewRevisionReplay:{
          attemptId:task.authorized_revision_replay_attempt_id,jobId:task.authorized_replay_job,
          execution:task.authorized_replay_receipt,error:task.authorized_replay_failure}}:{}),
        ...(role==='research'&&task.authorized_review_revision?{authorizedReviewRevision:{...task.authorized_review_revision,review:task.authorized_feedback}}:{}),
        ...(role==='review'&&task.review_replay_attempt_id?{reviewReplaySource:{attemptId:task.review_replay_attempt_id,jobId:task.failed_review_job,
          execution:task.failed_review_receipt,error:task.failed_review_error,candidateId:task.candidate_id}}:{}),
        ...(role==='review'&&task.scope_review_attempt_id?{scopeReviewSource:{attemptId:task.scope_review_attempt_id,jobId:task.prior_review_job,execution:task.prior_review,candidateId:task.candidate_id}}:{}),
        ...(task.repair_reply_attempt_id?{qualificationBudget:task.research_count<MAX_ROLE_ATTEMPTS,lastFieldChoiceSlot:task.research_count===MAX_ROLE_ATTEMPTS-1,
          lastGroundingSlot:task.reply_receipt?.formatRetry?.reason==='grounding'&&task.research_count===await groundingRoleLimit(c,jobId,task.task_id)-1}:{}),
        ...(role==='research'&&task.final_grounding_replay_attempt_id?{replayOnly:true}:{}),
        ...(role==='research'&&task.repair_attempt_id?{formatRetryBudget:task.research_count<MAX_ROLE_ATTEMPTS,repairSource:{attemptId:task.repair_attempt_id,jobId:task.source_job,execution:task.source_receipt,error:task.source_failure,
          ...(task.final_grounding_replay_attempt_id?{finalGrounding:{attemptId:task.final_grounding_replay_attempt_id,jobId:task.final_job,execution:task.final_receipt,error:task.final_error}}:{}),
          ...(task.repair_reply_attempt_id?{paidReply:{attemptId:task.repair_reply_attempt_id,jobId:task.reply_job,execution:task.reply_receipt,error:task.reply_failure}}:{})}}:{}) }
    })
  }

  async function finish(jobId, attemptId, operation, value, receipt, {canReplayReview=false,canReplayGrounding=false}={}) {
    const signature = digest({ operation, value, receipt })
    return transaction(db, async c => {
      const run = await lockRun(c, jobId)
      if (!run) throw stale()
      const [task] = await rows(c, `SELECT t.*,a.role,a.state AS attempt_state,a.completion_hash
        FROM pd_section_agent_attempts a JOIN pd_section_agent_tasks t ON t.job_id=a.job_id AND t.task_id=a.task_id
        WHERE a.job_id=$1 AND a.id=$2`, [jobId, attemptId])
      if (!task || (operation !== 'failure' && task.role !== operation)) throw stale()
      if (task.completion_hash === signature) return
      if (task.attempt_state !== 'running') {
        if (task.completion_hash) throw error('ATTEMPT_CONFLICT', '该次执行已保存不同结果或收执。')
        throw stale()
      }
      if (run.status !== 'running' || run.parent_status !== 'running' || !['researching','reviewing'].includes(task.state)) throw stale()
      const failed = operation === 'failure'
      if (operation === 'research' && value.finding?.taskId != null && value.finding.taskId !== task.task_id) {
        throw error('RESULT_INVALID', '研究候选与领取的逐节任务不匹配。', 400)
      }
      const execution = receipt?.execution ?? receipt
      if(receipt?.scope==='scoped-answer-replay'||run.scoped_answer?.taskId===task.task_id&&task.role==='research'&&!task.candidate_id){
        if(!failed||receipt){
         const paid=await scopedAnswerSource(c,run.project_id,run.resume_from),proof=receipt?.proof
         if(!paid||paid.attemptId!==run.scoped_answer?.attemptId||receipt?.scope!=='scoped-answer-replay'||receipt.sourceAttemptId!==paid.attemptId||
          receipt.sourceJobId!==paid.jobId||proof?.projectId!==run.project_id||proof?.policyRevision!==run.policy_revision||proof?.attemptId!==paid.attemptId||
          proof.sessionId!==paid.receipt.sessionId||receipt.parent||receipt.calls||receipt.actualRoute||!validGroundingHash(proof.transcriptHash)||
          typeof receipt.sourceResponse!=='string'||proof.responseHash!==digest(receipt.sourceResponse)||task.research_count!==paid.count)throw error('RECEIPT_MISMATCH','本次只可采用先前的逐项核证原答。')
         if(!failed){
          const [j]=await rows(c,"SELECT payload->'scopedResearch' AS scopes FROM jobs WHERE id=$1",[run.job_id])
          const scope=j.scopes[task.task_id],{finding}=reconciledScopeFinding(decodeLayoutResponse(receipt.sourceResponse),scope)
          const expected=sectionCandidate(JSON.stringify({finding}),{task:task.spec,baseEvidence:scope.groundingEvidence??scope.publicEvidence,
           materials:[],materialReads:[],webReads:[],upstreamFindings:(await frozenDependencies(c,run.job_id,task.dependencies)).map(x=>x.candidate.finding)})
          if(!isDeepStrictEqual(value,expected))throw error('RECEIPT_MISMATCH','核证卡与原回复的判断、备注或依据不一致。')
         }
        }
      }
      await verifyAuthorizedRevision(c,run,task,attemptId,value,receipt,failed)
      if(task.final_grounding_replay_attempt_id||receipt?.finalGrounding){
        if(!failed||receipt){
          const frozen=(await listFinalGroundingArchives(c,run.project_id,run.resume_from)).find(s=>s.taskId===task.task_id&&s.revision===task.revision)
          const middle=receipt?.previousGrounding,last=receipt?.finalGrounding
          if(!frozen||task.research_count!==await groundingRoleLimit(c,jobId,task.task_id)||task.final_grounding_replay_attempt_id!==frozen.finalAttemptId||
             receipt?.scope!=='section-replay'||receipt.role!=='research'||receipt.parent||receipt.calls||receipt.actualRoute||receipt.attemptId||
             receipt.sourceAttemptId!==frozen.sourceAttemptId||receipt.sourceJobId!==frozen.sourceJobId||
             middle?.sourceAttemptId!==frozen.paidAttemptId||middle?.sourceJobId!==frozen.paidJobId||
             last?.sourceAttemptId!==frozen.finalAttemptId||last?.sourceJobId!==frozen.finalJobId||receipt.evidenceTableHash!==frozen.evidenceTableHash||
             !matchesGroundingArchiveProof(receipt.proof,frozen.originalIdentity)||!matchesGroundingArchiveProof(middle?.proof,frozen.paidIdentity)||
             !matchesGroundingArchiveProof(last?.proof,frozen.finalIdentity)||!failed&&value.finding?.conclusions?.length!==frozen.originalCount){
            throw error('RECEIPT_MISMATCH','第三份已付来源核证只可按原三份会话和原证据表回放。')
          }
        }
      }
      await verifyReviewReplay(c,run,task,value,receipt,failed)
      if(value.platformGate){
        const [card]=await rows(c,'SELECT result FROM pd_section_agent_attempts WHERE id=$1 AND state=\'saved\' AND role=\'research\'',[task.candidate_id])
        if(task.role!=='review'||value.decision!=='blocked'||value.modelDecision!=='pass'||value.modelIssues?.length!==0||value.issues?.length!==0||
           card?.result?.finding?.status!=='insufficient'||!isDeepStrictEqual(value.platformGate.gaps,card.result.finding.gaps)){
          throw error('RECEIPT_MISMATCH','资料不足门禁与原研究卡或原审核意见不同。')
        }
      }
      const scopeTrace=receipt?.scopeReview
      if(scopeTrace||!failed&&(task.scope_review_attempt_id||value.scopeReview||value.adoptedCandidate)){
        const [origin]=await rows(c,`SELECT a.job_id,a.receipt->>'sessionId' AS session,card.result AS candidate
          FROM pd_section_agent_attempts a JOIN pd_section_agent_runs r ON r.job_id=a.job_id
          JOIN pd_section_agent_attempts card ON card.id=$2 AND card.state='saved' AND card.role='research' AND card.task_id=a.task_id
          WHERE a.id=$1 AND a.state='saved' AND a.role='review' AND a.task_id=$3 AND a.revision=$4 AND r.project_id=$5`,
          [task.scope_review_attempt_id,task.candidate_id,task.task_id,task.revision,run.project_id])
        const proof=scopeTrace?.proof
        if(task.role!=='review'||!origin||scopeTrace?.sourceJobId!==origin.job_id||scopeTrace.sourceAttemptId!==task.scope_review_attempt_id||
          scopeTrace.sourceCandidateId!==task.candidate_id||scopeTrace.sourceCandidateHash!==origin.candidate?.candidateHash||
          proof?.role!=='review'||proof?.attemptId!==task.scope_review_attempt_id||proof?.sessionId!==origin.session||proof?.projectId!==run.project_id||
          proof?.policyRevision!==run.policy_revision||![proof?.promptHash,proof?.responseHash,proof?.transcriptHash,scopeTrace.decisionResponseHash].every(h=>/^[a-f0-9]{64}$/u.test(h??''))||
          task.review_count>MAX_ROLE_ATTEMPTS||execution.scope!=='section-agent'||execution.outcome!=='completed'||execution.attemptId!==attemptId||execution.role!=='review'||
          !execution.parent?.requests?.length||!execution.actualRoute?.provider||!execution.actualRoute?.model||scopeTrace.originalModelDecision!=='pass'||scopeTrace.originalModelIssues?.length!==0){
          throw error('RECEIPT_MISMATCH','范围复核没有同时绑定原研究、真实旧审核和本次独立审核收执。')
        }
        const basis=sectionScopeBasis(task.spec,origin.candidate,proof)
        if(scopeTrace.scopeHash!==digest(basis)||!isDeepStrictEqual(scopeTrace.basis,basis)||
          !failed&&!isDeepStrictEqual(value,applySectionScopeReview(basis,origin.candidate,scopeTrace.reply))){
          throw error('RECEIPT_MISMATCH','范围复核采用的结论、原文、保留条件或门禁与冻结决定不一致。')
        }
      }
      const replay=receipt?.scope==='section-replay',semantic=receipt?.semanticRepair,fieldChoice=receipt?.fieldChoiceCorrection,recovery=replay?receipt:fieldChoice??semantic??receipt?.formatRetry??receipt?.fieldRepair
      if(recovery){
        const [origin]=await rows(c,`SELECT a.job_id,a.receipt->>'sessionId' AS session FROM pd_section_agent_attempts a
          JOIN pd_section_agent_runs r ON r.job_id=a.job_id WHERE a.id=$1 AND r.project_id=$2 AND a.task_id=$3 AND a.revision=$4
          AND a.role='research' AND a.state='failed' AND a.receipt->>'outcome'='completed' AND a.failure->>'uncertain'='false'`,
          [task.repair_attempt_id,run.project_id,task.task_id,task.revision])
        if(task.role!=='research'||!task.repair_attempt_id||task.repair_attempt_id!==recovery.sourceAttemptId||
          recovery.proof?.attemptId!==task.repair_attempt_id||recovery.proof?.projectId!==run.project_id||recovery.proof?.role!=='research'||
          !origin||origin.job_id!==recovery.sourceJobId||origin.session!==recovery.proof?.sessionId||
          ![recovery.proof?.promptHash,recovery.proof?.responseHash,recovery.proof?.transcriptHash].every(h=>/^[a-f0-9]{64}$/u.test(h??''))||
          recovery.proof?.policyRevision!==run.policy_revision||replay&&(receipt.parent||receipt.actualRoute||receipt.attemptId)){
          throw error('RECEIPT_MISMATCH','返修或回放没有绑定本节已记录的原始失败尝试。')
        }
        const groundingFinal=receipt.formatRetry?.reason==='grounding_final'||replay&&receipt.previousGrounding
        if(groundingFinal)await verifyFinalGrounding(c,run,task,attemptId,value,receipt,failed)
        if(receipt.formatRetry&&!groundingFinal&&(replay||semantic||task.repair_reply_attempt_id||task.research_count>MAX_ROLE_ATTEMPTS||
           !['invalid_json','grounding'].includes(receipt.formatRetry.reason)||
           receipt.formatRetry.reason==='grounding'&&(!Number.isSafeInteger(receipt.formatRetry.originalCount)||receipt.formatRetry.originalCount<1||
             !failed&&value.finding?.conclusions?.length<receipt.formatRetry.originalCount)||execution.scope!=='section-agent'||execution.outcome!=='completed'||
           execution.attemptId!==attemptId||execution.role!=='research'||execution.sessionId===origin.session||
           !execution.actualRoute?.provider||!execution.actualRoute?.model||!execution.parent?.requests?.length||
           ![receipt.formatRetry.requestHash,receipt.formatRetry.responseHash].every(h=>/^[a-f0-9]{64}$/u.test(h??'')))){
          throw error('RECEIPT_MISMATCH','研究员重新提交的卡须对应原语法失败、新的模型会话及原有研究次数。')
        }
        if(!groundingFinal&&(task.repair_reply_attempt_id||receipt.replayedRepair||semantic||fieldChoice)){
          const second=fieldChoice?fieldChoice.rejectedChoice:recovery.replayedRepair,proof=second?.proof
          const [paid]=await rows(c,`SELECT job_id,receipt->>'sessionId' AS session,receipt?'formatRetry' AS format_retry FROM pd_section_agent_attempts
              WHERE id=$1 AND task_id=$2 AND revision=$3 AND state='failed' AND role='research' AND receipt->>'outcome'='completed'`,
            [task.repair_reply_attempt_id,task.task_id,task.revision])
          if(!replay&&!semantic&&!fieldChoice||!paid||paid.format_retry||second?.sourceAttemptId!==task.repair_reply_attempt_id||second?.sourceJobId!==paid.job_id||
             proof?.attemptId!==task.repair_reply_attempt_id||proof?.sessionId!==paid.session||proof?.projectId!==run.project_id||
             proof?.role!=='research'||proof?.policyRevision!==run.policy_revision||!fieldChoice&&second.patch?.responseHash!==recovery.proof.responseHash||
             ![proof?.promptHash,proof?.responseHash,proof?.transcriptHash].every(h=>/^[a-f0-9]{64}$/u.test(h??''))){
            throw error('RECEIPT_MISMATCH','第二份已付字段会话未绑定原答和本节冻结范围。')
          }
        }
        if(fieldChoice&&(replay||semantic||task.research_count!==MAX_ROLE_ATTEMPTS||execution.scope!=='section-agent'||execution.outcome!=='completed'||
           execution.attemptId!==attemptId||execution.role!=='research'||!execution.parent?.requests?.length||!execution.actualRoute?.model||!execution.actualRoute?.provider||
           !fieldChoice.violations?.length||fieldChoice.constraintsHash!==digest(fieldChoice.fieldRepair)||fieldChoice.fieldRepair?.taskId!==task.task_id||
           fieldChoice.fieldRepair?.responseHash!==recovery.proof.responseHash||fieldChoice.rejectedResponseHash!==fieldChoice.rejectedChoice?.proof?.responseHash||
           !/^[a-f0-9]{64}$/u.test(fieldChoice.decisionResponseHash??'')||!failed&&(!fieldChoice.patch||fieldChoice.patch.responseHash!==recovery.proof.responseHash||fieldChoice.defer))){
          throw error('RECEIPT_MISMATCH','最后一次专业选择须绑定两份原生会话、真实本次调用和原始预算。')
        }
        if(semantic&&(replay||task.research_count>MAX_ROLE_ATTEMPTS||execution.scope!=='section-agent'||execution.outcome!=='completed'||execution.attemptId!==attemptId||
           execution.role!=='research'||!execution.parent?.requests?.length||!execution.actualRoute?.model||!execution.actualRoute?.provider||
           semantic.qualificationHash!==digest(semantic.basis)||semantic.basis?.sourceResponseHash!==recovery.proof.responseHash||
           semantic.basis?.fieldResponseHash!==semantic.replayedRepair?.proof?.responseHash||semantic.basis?.taskId!==task.task_id||
           !failed&&(!isDeepStrictEqual(value.qualification?.decisions,semantic.decisions)||value.qualification?.qualificationHash!==semantic.qualificationHash))){
          throw error('RECEIPT_MISMATCH','专业分类决定与两份原会话、原有任务预算或本次模型收执不一致。')
        }
      }else if(!failed&&task.role==='research'&&task.repair_attempt_id){
        throw error('RECEIPT_MISMATCH','原答恢复必须保留来源回执。')
      }
      if ((execution?.attemptId != null && execution.attemptId !== attemptId)
        || (execution?.role != null && execution.role !== task.role)
        || (execution?.requestedPolicyRevision != null && execution.requestedPolicyRevision !== run.policy_revision)
        || (!failed && execution?.outcome != null && execution.outcome !== 'completed')) {
        throw error('RECEIPT_MISMATCH', '逐节执行收执与本次尝试、角色、策略或终态不匹配。')
      }
      const state = failed ? (value.uncertain ? 'uncertain' : 'failed') : 'saved'
      const outcome=failed?(execution?.outcome==='cancelled'?'cancelled':value.uncertain?'interrupted':'failed'):'completed'
      const publicStage=failed?(outcome==='interrupted'?'outcome_unknown':outcome):operation==='research'?'candidate_saved':
        ({pass:'review_passed',revise:'review_revision',blocked:'review_blocked'})[value.decision]
      await finishAgentActivity(c,attemptId,outcome,publicStage)
      await c.query(`UPDATE pd_section_agent_attempts SET state=$2,result=$3,receipt=$4,failure=$5,completion_hash=$6,finished_at=now()
        WHERE id=$1`, [attemptId, state, failed ? null : value, receipt, failed ? value : null, signature])
      if (failed) {
        if(canReplayGrounding&&receipt?.formatRetry?.reason==='grounding'&&task.role==='research'&&task.repair_attempt_id&&!task.repair_reply_attempt_id&&
           !value.uncertain&&['SECTION_INVALID','WORKFLOW_RESEARCH_INVALID','DOSSIER_SOURCE','DOSSIER_QUOTE','DOSSIER_LOCATOR'].includes(value.code)&&
           task.research_count===MAX_ROLE_ATTEMPTS-1&&task.review_count<MAX_ROLE_ATTEMPTS){
          await c.query("UPDATE pd_section_agent_tasks SET state='pending',repair_reply_attempt_id=$3 WHERE job_id=$1 AND task_id=$2",[jobId,task.task_id,attemptId])
          return
        }
        if(receipt?.formatRetry?.reason==='grounding_final'){
          await c.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason='grounding_final_failed' WHERE job_id=$1 AND task_id=$2",[jobId,task.task_id])
          await refresh(c,jobId);return
        }
        if(receipt?.fieldRepair?.invalidChoice&&!value.uncertain&&execution.outcome==='completed'&&task.role==='research'&&task.repair_attempt_id&&
           !task.repair_reply_attempt_id&&task.research_count===MAX_ROLE_ATTEMPTS-1&&task.review_count<MAX_ROLE_ATTEMPTS){
          await c.query("UPDATE pd_section_agent_tasks SET state='pending',repair_reply_attempt_id=$3 WHERE job_id=$1 AND task_id=$2",[jobId,task.task_id,attemptId])
          return
        }
        if(fieldChoice||receipt?.fieldRepair?.defer){
          const decision=fieldChoice??receipt.fieldRepair
          const deferred=!!decision.defer&&value.code==='SECTION_FIELD_CHOICE_DEFERRED'
          await c.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason=$3,feedback=CASE WHEN $4::text IS NULL THEN feedback ELSE array_append(feedback,$4) END WHERE job_id=$1 AND task_id=$2",
            [jobId,task.task_id,deferred?'field_choice_deferred':'field_choice_exhausted',deferred?decision.defer:null])
          await refresh(c,jobId)
          return
        }
        if(value.repairable&&!value.uncertain&&execution?.outcome==='completed'&&task.role==='research'&&!task.repair_attempt_id&&task.research_count<MAX_ROLE_ATTEMPTS&&task.review_count<MAX_ROLE_ATTEMPTS){
          await c.query("UPDATE pd_section_agent_tasks SET state='pending',repair_attempt_id=$3 WHERE job_id=$1 AND task_id=$2",[jobId,task.task_id,attemptId])
        }else await c.query("UPDATE pd_section_agent_tasks SET state='blocked',block_reason=$3,research_count=research_count-CASE WHEN $4 THEN 1 ELSE 0 END,review_count=review_count-CASE WHEN $5 THEN 1 ELSE 0 END WHERE job_id=$1 AND task_id=$2",
          [jobId, task.task_id, value.uncertain ? 'uncertain' : task.final_grounding_replay_attempt_id?'grounding_replay_failed':task.review_replay_attempt_id?'review_replay_failed':task.scope_review_attempt_id?'scope_review_failed':task.repair_attempt_id?'field_repair_failed':task.role + '_failed',
           !!task.repair_attempt_id&&!task.final_grounding_replay_attempt_id&&!value.uncertain&&!receipt,!!task.scope_review_attempt_id&&!value.uncertain&&!receipt])
      } else if (operation === 'research') {
        await c.query(`UPDATE pd_section_agent_tasks SET candidate_id=$3,review_id=NULL,state='awaiting_review',repair_attempt_id=NULL,repair_reply_attempt_id=NULL,final_grounding_replay_attempt_id=NULL,
          research_count=research_count-CASE WHEN $4 THEN 1 ELSE 0 END WHERE job_id=$1 AND task_id=$2`, [jobId, task.task_id, attemptId,receipt?.scope==='section-replay'&&!task.final_grounding_replay_attempt_id])
        return
      } else {
        const next = reviewerOutcome(value, task)
        const askScopeReview=canReplayReview&&!task.authorized_review_revision&&next.reason==='scope_conflict'&&value.modelDecision==='pass'&&value.modelIssues?.length===0&&
          !task.scope_review_attempt_id&&task.review_count<MAX_ROLE_ATTEMPTS&&execution?.scope==='section-agent'&&
          execution.attemptId===attemptId&&execution.outcome==='completed'&&execution.sessionId&&
          execution.actualRoute?.provider&&execution.actualRoute?.model&&execution.parent?.requests?.length>0
        await c.query(`UPDATE pd_section_agent_tasks SET state=$3,review_id=$4,feedback=$5,block_reason=$6,review_replay_attempt_id=NULL,
            scope_review_attempt_id=CASE WHEN $8 THEN $4 ELSE scope_review_attempt_id END,
            revision=revision+CASE WHEN $7::text IS NULL THEN 0 ELSE 1 END,
            feedback_hashes=CASE WHEN $7::text IS NULL THEN feedback_hashes ELSE array_append(feedback_hashes,$7::text) END
          WHERE job_id=$1 AND task_id=$2`, [jobId, task.task_id, askScopeReview?'awaiting_review':next.state, attemptId, value.issues, askScopeReview?null:next.reason, next.signature ?? null,!!askScopeReview])
      }
      await refresh(c, jobId)
    })
  }

  return {
    open, claim,
    reportActivity:(jobId,attemptId,event)=>updateAgentStage(db,attemptId,null,jobId,event),
    async reportReplay(jobId,sourceAttemptId){
      // Archived calls can precede this job. Only the active assignment for the same
      // section, role and project may report that it is reading that archive.
      const [attempt]=await rows(db,`SELECT current.id FROM pd_section_agent_attempts archived
        JOIN pd_section_agent_runs source ON source.job_id=archived.job_id
        JOIN pd_section_agent_runs run ON run.project_id=source.project_id AND run.job_id=$1
        JOIN pd_section_agent_attempts current ON current.job_id=run.job_id AND current.task_id=archived.task_id
          AND current.role=archived.role AND current.state='running'
        WHERE archived.id=$2`,[jobId,sourceAttemptId])
      if(attempt)await updateAgentStage(db,attempt.id,null,jobId,{stage:'replaying_section'})
    },
    async saveResearch(jobId, attemptId, candidate, receipt) {
      await finish(jobId, attemptId, 'research', jsonObject(candidate), jsonObject(receipt))
    },
    async saveReview(jobId, attemptId, review, receipt, options) {
      const value = parsed(reviewSchema, review, 'RESULT_INVALID', '审核须给出有效决定和具体问题。')
      await finish(jobId, attemptId, 'review', value, jsonObject(receipt), options)
    },
    async failAttempt(jobId, attemptId, failure, receipt = null, options) {
      const value = parsed(failureSchema, failure, 'RESULT_INVALID', '本次失败执行缺少错误类型或说明。')
      const saved = receipt == null ? null : jsonObject(receipt)
      if (['uncertain','cancelled'].includes((saved?.execution ?? saved)?.outcome)) value.uncertain = true
      await finish(jobId, attemptId, 'failure', value, saved, options)
    },
    async stop(jobId, reason) {
      if (!['cancelled','interrupted'].includes(reason)) throw error('STOP_INVALID', '任务停止原因无效。', 400)
      await transaction(db, async c => {
        const run = await lockRun(c, jobId)
        if (run?.status === 'running') await freeze(c, jobId, reason)
      })
    },
    status: (projectId, jobId) => statusFor(db, projectId, jobId),
    approved: jobId => rows(db, `SELECT t.task_id AS "taskId", coalesce(r.result->'adoptedCandidate',a.result) AS candidate, r.result AS review
      FROM pd_section_agent_tasks t JOIN pd_section_agent_attempts a ON a.id=t.candidate_id
      JOIN pd_section_agent_attempts r ON r.id=t.review_id
      WHERE t.job_id=$1 AND t.state='approved' ORDER BY t.position`, [jobId]),
    async audits(ids) {
      const records=await rows(db,`SELECT r.job_id,r.resume_from,a.id,a.task_id,a.role,a.state,a.receipt->>'scope' AS scope,
        a.receipt->>'sourceJobId' AS source_job,a.receipt->>'sourceAttemptId' AS source_attempt,a.receipt->>'candidateHash' AS candidate_hash,
        a.receipt->'actualRoute'->>'provider' AS provider,a.receipt->'actualRoute'->>'model' AS model,
        CASE WHEN jsonb_typeof(a.receipt->'calls')='array' THEN a.receipt->'calls' END AS calls
        FROM pd_section_agent_runs r LEFT JOIN pd_section_agent_attempts a ON a.job_id=r.job_id
        WHERE r.job_id=ANY($1::uuid[]) ORDER BY a.started_at,a.id`,[ids])
      const result=new Map()
      for(const r of records){
        if(!result.has(r.job_id))result.set(r.job_id,{sourceJobId:r.resume_from,attempts:[]})
        if(r.id)result.get(r.job_id).attempts.push({taskId:r.task_id,attemptId:r.id,role:r.role,status:r.state,
          actualRoute:r.provider&&r.model?{provider:r.provider,model:r.model}:null,
          callCount:['section-review-replay','scoped-answer-replay'].includes(r.scope)?0:r.calls?.length??null,requestRoutes:requestSequence(r.calls),
          ...(r.scope==='section-review-replay'?{scope:r.scope,sourceJobId:r.source_job,sourceAttemptId:r.source_attempt,candidateHash:r.candidate_hash}:{})})
      }
      return result
    },
    async latestUnfinished(projectId,inputHash) {
      const [run]=await rows(db,`SELECT job_id FROM pd_section_agent_runs
        WHERE project_id=$1 AND input_hash=$2 AND status IN ('partial','blocked','interrupted','cancelled')
        AND continuation_id IS NULL ORDER BY sequence_id DESC LIMIT 1`,[projectId,inputHash])
      return run?.job_id??null
    },
    async findApprovedRun(projectId, inputHash, { outlineVersion = null, policyRevision = null, tasks } = {}) {
      const planHash = tasks ? digest(JSON.parse(JSON.stringify(validatePlan(tasks)))) : null
      const [run] = await rows(db, `SELECT job_id FROM pd_section_agent_runs WHERE project_id=$1 AND input_hash=$2 AND status='completed'
        AND ($3::int IS NULL OR outline_version=$3) AND ($4::int IS NULL OR policy_revision=$4)
        AND ($5::text IS NULL OR plan_hash=$5) ORDER BY
        EXISTS(SELECT 1 FROM pd_section_agent_attempts a WHERE a.job_id=pd_section_agent_runs.job_id) DESC,
        sequence_id DESC LIMIT 1`, [projectId, inputHash, outlineVersion, policyRevision, planHash])
      return run?.job_id ?? null
    },
  }
}
