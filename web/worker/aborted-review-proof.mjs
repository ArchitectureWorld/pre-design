import {createHash} from 'node:crypto'
const digest=x=>createHash('sha256').update(x).digest('hex')
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/u.test(x)
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(x)
const blocks=x=>Array.isArray(x)?x:[]
const texts=x=>blocks(x).filter(y=>y?.type==='text').map(y=>y.text)
const benign=new Set(['permission/preset','sandbox/mode','approval/policy','agent/inbox/spliced','session/title','turn/start','turn/end','step/start','step/end','system/message','user/message','request/header','request/context','assistant/attempt','assistant/message','section/model-call'])

// The caller loads the canonical DB job/candidate, protected transcript and frozen
// route. This returns accounting uncertainty even when the absence of a verdict is proven.
export function proveAbortedReview({raw,projectId,attemptId,privateRoot,candidateHash,taskId,policyRoutes}) {
 try {
  if(!Buffer.isBuffer(raw)||raw.length>4_000_000||!uuid(projectId)||!uuid(attemptId)||!hash(candidateHash)||
     typeof privateRoot!=='string'||!privateRoot.startsWith('/')||privateRoot.endsWith('/')||
     typeof taskId!=='string'||!taskId||!Array.isArray(policyRoutes))return null
  const [head,...body]=raw.toString('utf8').trim().split('\n').map(x=>JSON.parse(x))
  const sessionId='section-review-'+attemptId,folder=privateRoot+'/'+projectId+'/section-agents/'+attemptId
  if(head?.type!=='session'||head.version!==4||head.id!==sessionId||head.cwd!==folder||head.isSeeded===true||
     Number(head.delegationDepth??0)!==0||head.origin==='subagent'||body.some((e,i)=>e?.seq!==i||!Number.isSafeInteger(e.time)||!benign.has(e.type)))return null
  const starts=body.filter(e=>e.type==='turn/start'),ends=body.filter(e=>e.type==='turn/end'),end=ends[0]
  if(starts.length!==1||ends.length!==1||end!==body.at(-1)||end.data?.reason?.kind!=='aborted'||starts[0].data?.turn!==end.data?.turn)return null
  const user=body.filter(e=>e.type==='user/message'&&e.data?.role==='user'&&e.data.source?.kind==='user')
  const reqs=body.filter(e=>e.type==='section/model-call')
  if(user.length!==1||!reqs.length||reqs.length>3||user[0].seq<=starts[0].seq||reqs.some(q=>q.seq<=user[0].seq||q.seq>=end.seq||
     !policyRoutes.some(r=>r.runtimeProvider===q.data?.provider&&r.model===q.data?.model)))return null
  const src=texts(user[0].data.content).join('')
  const taskMark='"taskId":"'+taskId+'"',candidateMark='"candidateHash":"'+candidateHash+'"'
  if(!src.includes(taskMark)||!src.includes(candidateMark))return null
  const msgs=body.filter(e=>e.type==='assistant/message')
  if(msgs.some(e=>e.data?.interrupted!==true||e.data.turn!==end.data.turn||
     !Array.isArray(e.data.message?.content)||e.data.message.content.some(b=>b?.type!=='reasoning')))return null
  if(body.filter(e=>e.type==='request/header').length!==reqs.length)return null
  return {projectId,attemptId,sessionId,taskId,candidateHash,archiveHash:digest(raw),promptHash:digest(src),
    outcome:'aborted_without_verdict',dispatchCount:reqs.length,accounting:'uncertain',authorization:'none'}
 }catch{return null}
}
