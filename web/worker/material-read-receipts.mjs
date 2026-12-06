import {createHash} from 'node:crypto'
import {calculationTool,verifiedCalculation} from '../app/src/section-calculation.mjs'
export function calculationReceipts(events){
 const pending=new Set(),receipts=[]
 for(const e of events??[]){
  if(e.type==='tool/call'&&e.data?.name===calculationTool&&e.data.callId)pending.add(e.data.callId)
  if(e.type!=='tool/result')continue
  const m=e.data?.message
  if(!m||!pending.delete(m.toolCallId)||m.isError)continue
  for(const b of m.content??[]){
   if(b.type!=='text')continue
   let row;try{row=JSON.parse(b.text)}catch{continue}
   if(verifiedCalculation(row)){receipts.push({...row,callId:m.toolCallId});break}
  }
 }
 return receipts
}
// Extract trusted tool results, never model-authored text or arguments alone.
export function materialReadReceipts(events){
 const calls=new Map(),reads=[]
 for(const event of events??[]){
  if(event.type==='tool/call')calls.set(event.data?.callId,event.data?.name)
  if(event.type!=='tool/result')continue
  const message=event.data?.message
  if(message?.isError||calls.get(message?.toolCallId)!=='preplanning_read_material')continue
  for(const block of message.content??[]){
   if(block.type!=='text')continue
   let value;try{value=JSON.parse(block.text)}catch{continue}
   if(!['ok','needs_ocr'].includes(value.status)||typeof value.path!=='string'||!/^[a-f0-9]{64}$/.test(value.contentHash??''))continue
   const kind=value.image?'metadata':Array.isArray(value.pages)?'pdf':'text'
   reads.push({sourceRelativePath:value.path,contentHash:value.contentHash,status:value.status,kind,
    ...(kind==='pdf'?{pages:value.pages.filter(p=>!p.needsOcr&&p.text).map(p=>({page:p.page,text:p.text,truncated:!!p.truncated}))}:kind==='metadata'?{image:value.image,text:value.text}:{startLine:value.startLine,endLine:value.endLine,text:value.text,truncated:!!value.truncated})})
  }
 }
 return reads
}

export function publicWebReceipts(events){
 const calls=new Map(),reads=[]
 for(const event of events??[]){
  if(event.type==='tool/call')calls.set(event.data?.callId,event.data?.name)
  if(event.type!=='tool/result')continue
  const message=event.data?.message
  if(message?.isError||calls.get(message?.toolCallId)!=='web_fetch')continue
  for(const block of message.content??[]){
   if(block.type!=='text')continue
   const match=/^Fetched (https?:\/\/\S+) \(HTTP (2\d\d)\)\n\n([\s\S]+)$/u.exec(block.text)
   if(!match)continue
   const [,url,,text]=match
   reads.push({url,text,contentHash:createHash('sha256').update(text).digest('hex'),retrievedAt:new Date().toISOString()})
  }
 }
 return reads
}
