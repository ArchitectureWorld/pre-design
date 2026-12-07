// Called after jobs/projects exist. This table is private to the server and
// deliberately separate from public task progress and visual documents.
export const PHOTO_REVIEW_RECEIPTS_DDL=`
CREATE TABLE IF NOT EXISTS source_photo_review_attempts(
 job_id uuid PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
 project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 scope_hash text NOT NULL CHECK(scope_hash ~ '^[0-9a-f]{64}$'),
 claimed_at timestamptz NOT NULL DEFAULT now(),
 decided_at timestamptz,
 receipt jsonb,
 UNIQUE(project_id,scope_hash),
 CHECK(receipt IS NULL OR decided_at IS NOT NULL)
)`

export function sourcePhotoReceiptStore(db){
 return {
  async claimAttempt({id,projectId,scopeHash},conn=db){
   const {rows}=await conn.query(`INSERT INTO source_photo_review_attempts(job_id,project_id,scope_hash)
      SELECT id,project_id,$3 FROM jobs
       WHERE id=$1 AND project_id=$2 AND kind='source-photo-review' AND status='running'
        AND payload->>'scopeHash'=$3
      ON CONFLICT DO NOTHING RETURNING job_id`,[id,projectId,scopeHash])
   return rows.length===1
  },
  async finishAttempt({id,projectId,scopeHash,receipt},conn=db){
   if(receipt&&(receipt.id!==id||receipt.projectId!==projectId||receipt.scopeHash!==scopeHash||
     receipt.kind!=='source-photo-review'||receipt.status!=='completed'||typeof receipt.response!=='string'||
     Buffer.byteLength(receipt.response,'utf8')>8192))return false
   const {rows}=await conn.query(`UPDATE source_photo_review_attempts AS a SET receipt=$4,decided_at=now()
     FROM jobs AS j
     WHERE a.job_id=$1 AND a.project_id=$2 AND a.scope_hash=$3 AND a.decided_at IS NULL
      AND j.id=a.job_id AND j.project_id=a.project_id AND j.kind='source-photo-review' AND j.status='running'
      AND j.payload->>'scopeHash'=a.scope_hash RETURNING a.job_id`,[id,projectId,scopeHash,receipt])
   return rows.length===1
  },
  async readCompleted({id,projectId,scopeHash},conn=db){
   const {rows}=await conn.query(`SELECT a.receipt FROM source_photo_review_attempts AS a
      JOIN jobs AS j ON j.id=a.job_id AND j.project_id=a.project_id
      WHERE a.job_id=$1 AND a.project_id=$2 AND a.scope_hash=$3 AND a.decided_at IS NOT NULL
       AND j.kind='source-photo-review' AND j.status='completed'
       AND j.payload->>'scopeHash'=a.scope_hash
       AND a.receipt IS NOT NULL`,[id,projectId,scopeHash])
   return rows[0]?.receipt??null
  }
 }
}
