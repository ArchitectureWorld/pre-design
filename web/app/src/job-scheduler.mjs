import { STANDARD_PROJECT_LIMIT } from './account-concurrency.mjs'

/** One database lease owns this scheduler; reservations and execution state survive the process. */
export function createJobScheduler({ db, getLimits, execute }) {
  const running = new Set()
  let stopped = false, pumpPromise, rerun = false
  async function claim() {
    const conn = await db.connect()
    try {
      await conn.query('BEGIN')
      await conn.query("SELECT pg_advisory_xact_lock(hashtext(current_database() || ':' || current_schema() || ':job-dispatch'))")
      const limits = await getLimits(conn)
      const job = (await conn.query(`
        WITH active AS MATERIALIZED (
          SELECT a.project_id, a.kind, a.payload->>'pageId' AS page_id,
                 COALESCE(a.owner_id,p.owner_id) AS owner_id,
                 (u.role='admin' AND NOT u.disabled) IS TRUE AS is_admin
          FROM jobs a
          LEFT JOIN projects p ON p.id=a.project_id
          LEFT JOIN platform_users u ON u.id=COALESCE(a.owner_id,p.owner_id)
          WHERE a.status IN ('running','cancelling')
        )
        SELECT j.*, CASE WHEN u.role='admin' AND NOT u.disabled THEN 'admin' ELSE 'user' END AS account_role
        FROM jobs j
        LEFT JOIN projects p ON p.id=j.project_id
        LEFT JOIN platform_users u ON u.id=COALESCE(j.owner_id,p.owner_id)
        WHERE j.status='queued' AND NOT EXISTS (
          -- Shared project sessions require ordered execution. Page-design jobs
          -- have private sessions and artifacts, so distinct pages can overlap.
          SELECT 1 FROM active a WHERE a.project_id=j.project_id AND (
            j.kind<>'page-image-design' OR a.kind<>'page-image-design'
            OR a.page_id IS NULL OR j.payload->>'pageId' IS NULL OR a.page_id=j.payload->>'pageId'
          )
        ) AND (
          (u.role='admin' AND NOT u.disabled)
          OR (j.project_id IS NOT NULL AND (
            EXISTS (SELECT 1 FROM active a WHERE a.project_id=j.project_id AND a.owner_id=u.id)
            OR (SELECT count(DISTINCT a.project_id) FROM active a WHERE a.owner_id=COALESCE(j.owner_id,p.owner_id)) < $3
          ))
          OR (j.project_id IS NULL
            AND (SELECT count(*) FROM active a WHERE a.project_id IS NULL AND NOT a.is_admin) < $1
            AND (SELECT count(*) FROM active a WHERE a.project_id IS NULL AND a.owner_id=j.owner_id) < $2
          )
        )
        ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED
      `, [limits.globalConcurrency, limits.perUserConcurrency, limits.maxConcurrentProjectsPerUser??STANDARD_PROJECT_LIMIT])).rows[0]
      if (job) {
        await conn.query("UPDATE jobs SET status='running',started_at=now() WHERE id=$1", [job.id])
        await conn.query("UPDATE job_reservations SET status='consumed' WHERE job_id=$1", [job.id])
      }
      await conn.query('COMMIT'); return job
    } catch (error) { await conn.query('ROLLBACK'); throw error } finally { conn.release() }
  }
  function kick() {
    if (stopped) return pumpPromise
    if (pumpPromise) { rerun = true; return pumpPromise }
    pumpPromise = (async () => {
      while (!stopped) {
        const job = await claim()
        if (!job) break
        const work = execute(job).catch(async () => {
          // An unexpected executor failure must never leave a task eligible for automatic replay.
          await db.query("UPDATE jobs SET status='interrupted',error='任务执行中断，请检查已保存成果后再提交',finished_at=now() WHERE id=$1 AND status IN ('running','cancelling')", [job.id])
        })
        running.add(work)
        work.finally(() => { running.delete(work); void kick() }).catch(() => {})
      }
    })().finally(() => {
      pumpPromise = undefined
      if (rerun && !stopped) { rerun = false; void kick() }
    })
    pumpPromise.catch(() => {})
    return pumpPromise
  }
  async function wait() {
    while (pumpPromise || running.size) {
      if (pumpPromise) await pumpPromise
      if (running.size) await Promise.allSettled([...running])
      if (!stopped) await kick()
    }
  }
  return { kick, wait, stop() { stopped = true } }
}
