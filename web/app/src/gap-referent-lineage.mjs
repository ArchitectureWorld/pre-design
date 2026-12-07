import {isDeepStrictEqual as eq} from 'node:util'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const exactKey=(o,keys)=>Object.fromEntries(keys.map(k=>[k,o?.[k]]))
const frozenKeys=['projectId','ownerId','outlineVersion','outlineInputHash','inputFingerprint','planHash','policySnapshot','dossierHash','taskSpec','dependencies','taskId','candidateId','reviewId','revision','reviewCount','researchCount','feedback']
const closed=['partial','blocked']

// Rows are loaded by the host, not accepted from the client. A frozen
// ancestor may be reused only through the entire unique immutable chain.
export function bindGapReferentLineage(rows,{projectId,headId,taskId,successorId=null,deadline=false}){
 if(!Array.isArray(rows)||!rows.length||rows.length>32)return null
 const head=rows[0],seen=new Set()
 if(head.id!==headId||head.projectId!==projectId||head.taskId!==taskId||
    (head.continuationId!==null&&head.continuationId!==successorId)||
    !hash(head.dossierHash)||!hash(head.planHash)||!head.policySnapshot?.revision||
    head.reviewCount!==(deadline?1:3)||head.researchCount!==(deadline?1:3)||head.revision!==(deadline?0:2)||
    !head.candidateId||(deadline?head.reviewId!==null||head.feedback?.length!==0:!head.reviewId||head.feedback?.length!==1))return null
 const frozen=exactKey(head,frozenKeys)
 for(let i=0;i<rows.length;i++){
  const r=rows[i],child=rows[i-1],parent=rows[i+1]
  if(!r.id||seen.has(r.id)||r.kind!=='workflow'||!closed.includes(r.runStatus)||
    !['partial','failed'].includes(r.jobStatus)||r.sourceOnly!==true||r.researchOnly!==true||
    r.policyResearch!==false||r.publicResearch!==false||r.generatePresentation!==false||
    r.state!=='blocked'||r.blockReason!==(deadline?'uncertain':'retry_limit')||r.authorizedRevision!==null||
    !hash(r.contractHash)||!hash(r.inputHash)||!eq(exactKey(r,frozenKeys),frozen)||
    (child&&(r.continuationId!==child.id||child.parentId!==r.id||child.payloadParentId!==r.id||
      child.parentContractHash!==r.contractHash||r.sequence>=child.sequence))||
    (parent?(r.localTaskAttemptCount!==0||r.parentId!==parent.id):
      (r.parentId!==null||r.payloadParentId!==null||r.localTaskAttemptCount!==(deadline?2:6))))return null
  seen.add(r.id)
 }
 return {headId:head.id,ancestorId:rows.at(-1).id,taskId,candidateId:head.candidateId,reviewId:head.reviewId,
  dossierHash:head.dossierHash,planHash:head.planHash,path:rows.map(r=>[r.id,r.inputHash,r.contractHash])}
}
