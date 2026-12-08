import {isDeepStrictEqual} from 'node:util'
import {digest} from './dossier/contract.mjs'

const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const fields=['scopedResearch','researchContinuationVersion','inputFingerprint','researchPlan','text','publicResearch','policyResearch','publicEvidence']
// Match the canonical persisted input hash: absent and explicitly empty text mean no instruction.
const immutable=p=>Object.fromEntries(fields.map(k=>[k,k==='text'?(p[k]??''):p[k]]))
export function restoredSectionInputHash(row,contract=row?.payload?.sectionContractHash){
 const p=row.payload
 return digest(JSON.parse(JSON.stringify({contract,...(p.scopedResearch?{scopedResearch:p.scopedResearch}:{}),
  ...(Object.hasOwn(p,'researchContinuationVersion')?{researchContinuationVersion:p.researchContinuationVersion}:{}),confirmed:p.inputFingerprint,plan:p.researchPlan,
  dossier:row.dossier.snapshotHash,dossierState:row.dossier.state??null,policy:row.policy.revision,
  web:!!(p.publicResearch||p.policyResearch),instruction:p.text??'',archivedEvidence:(p.publicEvidence??[]).map(e=>[e.sourceId,e.contentHash])})))
}

export function verifyArchivedResearchLineage(rows,{projectId,head,source,continuation=null}){
 if(!Array.isArray(rows)||!rows.length||rows.length>33||rows[0].jobId!==head||rows.at(-1).jobId!==source||rows[0].continuation!==continuation)return false
 const baseline=rows[0], seen=new Set()
 try{
  for(const [i,row] of rows.entries()){
   if(row.depth!==i||seen.has(row.jobId)||row.projectId!==projectId||row.ownerId!==baseline.ownerId||row.outline!==baseline.outline||
     row.plan!==baseline.plan||row.revision!==baseline.revision||row.revision!==row.policy?.revision||row.kind!=='workflow'||
     !['partial','failed'].includes(row.jobState)||!['partial','blocked'].includes(row.runState)||
     row.dossier?.projectId!==projectId||!sha(row.dossier.snapshotHash)||row.dossier.snapshotHash!==baseline.dossier.snapshotHash||
     !isDeepStrictEqual(row.dossier.state,baseline.dossier.state)||!isDeepStrictEqual(row.policy,baseline.policy)||
     !isDeepStrictEqual(immutable(row.payload),immutable(baseline.payload))||!sha(row.payload.sectionContractHash)||
     !sha(row.inputHash)||restoredSectionInputHash(row)!==row.inputHash)return false
   seen.add(row.jobId)
   if(i===0)continue
   const child=rows[i-1], recovery=child.payload.sectionRecovery
   if(child.resume!==row.jobId||row.continuation!==child.jobId)return false
   if(child.inputHash!==row.inputHash&&(
    recovery?.jobId!==row.jobId||recovery.contractHash!==row.payload.sectionContractHash||
    recovery.recheckTask||recovery.confirmedTask||recovery.previousScopes||restoredSectionInputHash(child,recovery.contractHash)!==row.inputHash
   ))return false
  }
 }catch{return false}
 return true
}

export async function checkArchivedResearchLineage(db,projectId,head,source,continuation=null){
 const {rows}=await db.query(`WITH RECURSIVE lineage(job_id,resume_from,depth,path) AS(
  SELECT job_id,resume_from,0,ARRAY[job_id] FROM pd_section_agent_runs WHERE project_id=$1 AND job_id=$2
  UNION ALL
  SELECT p.job_id,p.resume_from,c.depth+1,c.path||p.job_id FROM lineage c JOIN pd_section_agent_runs p ON p.job_id=c.resume_from
   WHERE p.project_id=$1 AND c.job_id<>$3 AND c.depth<32 AND NOT p.job_id=ANY(c.path)
 )
 SELECT l.depth,r.job_id AS "jobId",r.resume_from AS resume,r.continuation_id AS continuation,r.project_id AS "projectId",
  r.owner_id AS "ownerId",r.outline_version AS outline,r.plan_hash AS plan,r.policy_revision AS revision,r.input_hash AS "inputHash",
  r.status AS "runState",j.status AS "jobState",j.kind,j.payload,j.policy_snapshot AS policy,
  jsonb_build_object('projectId',d.project_id,'snapshotHash',d.payload->'snapshotHash','state',d.payload->'state') AS dossier
 FROM lineage l JOIN pd_section_agent_runs r ON r.job_id=l.job_id AND r.project_id=$1
 JOIN jobs j ON j.id=r.job_id AND j.project_id=r.project_id
 JOIN pd_dossier_tasks d ON d.job_id=j.id AND d.project_id=r.project_id
 ORDER BY l.depth`,[projectId,head,source])
 return verifyArchivedResearchLineage(rows,{projectId,head,source,continuation})
}
