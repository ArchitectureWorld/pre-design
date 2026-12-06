import {join} from 'node:path'
import {readFile,readdir,stat,realpath} from 'node:fs/promises'
import {zstdDecompressSync} from 'node:zlib'
import {isDeepStrictEqual} from 'node:util'

const identity=images=>images?.map(({fileId,page,sha256})=>({fileId,page,sha256}))
const same= (left,right)=>isDeepStrictEqual(left,right)

export function pageLayoutReplay(previous,privateRoot){
 const replay=async ({kind,inputHash,alternateInputHash,images,policy})=>{
  if(!privateRoot||!(kind.startsWith('page-layout-')||kind==='deck-learn'||kind.startsWith('template-designer-')))return null
  for(const job of previous){
   const stage=job.execution_metadata?.stages?.find(s=>s.stage===kind&&[inputHash,alternateInputHash].filter(Boolean).includes(s.inputHash)&&s.execution?.outcome==='completed'&&same(identity(s.execution.referenceImages),identity(images)))
   const savedRoutes=job.policy_snapshot?.routes
   if(!stage||!savedRoutes)continue
   const effectiveRoutes=stage.configuredRouteRole==='text'?{...savedRoutes,parent:savedRoutes.text}:savedRoutes
   if(kind==='deck-learn'){
    if(!same(effectiveRoutes.parent,policy.routes.parent))continue
   }else if(kind.startsWith('template-designer-')){
    const requested=stage.execution.requestedRoute,actual=stage.execution.actualRoute
    // A global policy revision can change unrelated jobs. Within the exact
    // input and reference, keep the real response from the same named route.
    if(!same(requested,policy.routes.parent.primary)||![policy.routes.parent.primary,...policy.routes.parent.fallbacks].some(ref=>same(ref,actual)))continue
   }else if(job.policy_snapshot.revision!==policy.revision||!same(effectiveRoutes,policy.routes))continue
   const receipt=stage?.execution,session=receipt?.sessionId
   if(!/^layout-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(session??''))continue
   try{
    const root=join(privateRoot,'layout-library',session.slice(7),'dsh','sessions')
    const entries=(await readdir(root,{withFileTypes:true})).filter(entry=>entry.isDirectory())
    if(entries.length!==1)continue
    const file=join(root,entries[0].name,session,'session.v4.jsonl.zstd')
    if(await realpath(file)!==file||(await stat(file)).size>2*1024*1024)continue
    const blob=zstdDecompressSync(await readFile(file),{maxOutputLength:24*1024*1024})
    const events=blob.toString().split('\n').filter(Boolean).map(line=>JSON.parse(line))
    if(events.findLast(event=>event.type==='turn/end')?.data?.reason?.kind!=='completed')continue
    const text=events.findLast(event=>event.type==='assistant/message')?.data?.message?.content
     ?.filter(block=>block.type==='text').map(block=>block.text).join('')
    if(text)return {response:text,execution:receipt,sourceJobId:job.id}
   }catch{ /* An unavailable old receipt never stops a verified fresh request. */ }
  }
  return null
 }
 replay.resume=(images,policy)=>{
  const approved=new Map(images.map(image=>[image.page,image])),result=new Map()
  for(const job of previous){
   if(!same(job.policy_snapshot?.routes?.vision,policy.routes.vision))continue
   const proven=new Set()
   for(const stage of job.execution_metadata?.stages??[]){
    if(!stage.stage.startsWith('page-layout-')||stage.status!=='completed'||stage.execution?.outcome!=='completed')continue
    for(const image of stage.execution.referenceImages??[])if(same(identity([image]),identity([approved.get(image.page)??{}])))proven.add(image.page)
   }
   for(const plan of job.page_layouts??[])if(proven.has(plan.pageNumber)&&!result.has(plan.pageNumber))
    result.set(plan.pageNumber,{plan,sourceJobId:job.id})
  }
  return [...result.values()]
 }
 return replay
}
