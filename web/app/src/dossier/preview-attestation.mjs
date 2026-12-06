import {createHash} from 'node:crypto'
// The caller passes administrator-verified dispositions, never model output or request-body flags.
export function excludeInternalPreview(projectId,job,attestations){
 if(job?.archived!==false||job.kind!=='chat'||job.status!=='completed'||job.payload?.discussionOnly!==true||
    job.payload.planningMode||typeof job.payload.text!=='string'||!job.payload.text.trim()||!Array.isArray(attestations))return false
 const matches=attestations.filter(x=>x?.projectId===projectId&&x.jobId===job.id);
 if(matches.length!==1)return false
 const entry=matches[0];
 if(entry.purpose!=='workflow-preview'||!(/^[a-f0-9]{64}$/u).test(entry.sourceHash))return false
 return createHash('sha256').update(job.payload.text).digest('hex')===entry.sourceHash
}

export function parsePreviewAttestations(raw){
 if(typeof raw!=='string'||raw.length>65536)return [];
 try {
  const records=JSON.parse(raw)
  return Array.isArray(records)&&records.length<=100?records:[]
 } catch { return [] }
}

