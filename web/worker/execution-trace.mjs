import { researchError } from '../app/src/research-contract.mjs'

export function modelRequestReceipts(events,sessionId,threshold=0){
 return (events??[]).filter(event=>event.type==='request/header'&&event.time>=threshold).flatMap(event=>{
  const config=event.data?.header?.config
  if(typeof config?.provider!=='string'||typeof config.model!=='string')return []
  return [{sessionId,seq:event.seq,time:event.time,turn:event.data.turn,step:event.data.step,provider:config.provider,model:config.model,evidence:'request/header',usage:null}]
 })
}
// DSH emits request/header when the envelope changes. On later turns the native
// streamed assistant event still identifies the model that actually responded.
function streamedModelReceipts(events,sessionId,threshold){
  const seen=new Set(),receipts=[]
  for(const event of events??[]){
    const {turn,step,stream,message,interrupted}=event.data??{}
    if(event.type!=='assistant/message'||!(event.time>=threshold)||interrupted||!Array.isArray(stream)||!stream.length||
       message?.role!=='assistant'||!Number.isSafeInteger(turn)||!Number.isSafeInteger(step))continue
    const {provider,model}=message.source??{}
    if(typeof provider!=='string'||!provider||typeof model!=='string'||!model)continue
    const position=turn+':'+step
    if(seen.has(position))continue
    seen.add(position)
    receipts.push({sessionId,seq:event.seq,time:event.time,turn,step,provider,model,evidence:'assistant/message',usage:null})
  }
  return receipts
}
export async function collectExecutionTrace(agent, classes, projectId, { since } = {}) {
  const threshold = since === undefined ? 0 : typeof since === 'number' ? since : Date.parse(since)
  if (!Number.isFinite(threshold) || threshold < 0) throw researchError('TRACE_TIME_INVALID')
  const events=agent.session?.snapshotEvents?.(),sessionId=String(agent.id)
  const headers=modelRequestReceipts(events,sessionId,threshold)
  const requests=headers.length?headers:streamedModelReceipts(events,sessionId,threshold)
  const executions = (await classes.executions(projectId, { all: true })).filter(row => row.projectId === projectId && Date.parse(row.startedAt) >= threshold).map(row => ({
    executionId: row.id, classId: row.classId, childId: row.childId ?? null, status: row.status, startedAt: row.startedAt, updatedAt: row.updatedAt,
    actual: typeof row.actual?.provider === 'string' && typeof row.actual.model === 'string' ? { provider: row.actual.provider, model: row.actual.model } : null,
    evidence: row.actual ? 'native-request-header' : 'not_recorded', usage: null,
  }))
  return { parent: { status: requests.length ? 'recorded' : 'not_recorded', requests }, executions, usage: null }
}
