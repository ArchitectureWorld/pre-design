import {publicWebReceipts} from './material-read-receipts.mjs'

// A source can travel across sections. Only the native call/result pair identifies the attempt that fetched it.
export function sectionWebFetches(events,attemptId,sessionId){
 const reads=[],receipts=[],pending=new Map()
 for(const event of events){
  const data=event.data
  if(event.type==='tool/call'&&data?.name==='web_fetch'&&typeof data.callId==='string'&&data.callId)pending.set(data.callId,event)
  if(event.type!=='tool/result')continue
  const callId=data?.message?.toolCallId,call=pending.get(callId)
  if(!call)continue
  pending.delete(callId)
  if(!Number.isSafeInteger(call.seq)||!Number.isSafeInteger(event.seq)||call.seq>=event.seq||!Number.isSafeInteger(event.time))continue
  for(const read of publicWebReceipts([call,event])){
   const retrievedAt=new Date(event.time).toISOString()
   reads.push({...read,retrievedAt})
   receipts.push({tool:'web_fetch',attemptId,sessionId,callId,requestSeq:call.seq,resultSeq:event.seq,
    url:read.url,contentHash:read.contentHash,retrievedAt})
  }
 }
 return {reads,receipts}
}
