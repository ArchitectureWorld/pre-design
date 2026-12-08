import {setTimeout as delay} from 'node:timers/promises'

const waitDefault=(ms,{signal})=>delay(ms,undefined,{signal})
const boundaryMismatch='原模型请求、实际调用或回合边界与平台留存收执不一致。'

// Only retry strict READS of the same archived attempt/key/receipt, never a
// provider request or caller submit; final proof strictness is unchanged.
export async function readSettledSectionArchive({replay,options,wait=waitDefault,tailWindow=false}){
 const {signal}=options
 const pauses=tailWindow?[100,350,1000,2500]:[100,350]
 for(let i=0;;i++){
  signal?.throwIfAborted()
  try{
   const proof=await replay(options)
   signal?.throwIfAborted()
   return proof
  }catch(error){
   signal?.throwIfAborted()
   if(i>=pauses.length||error?.code!=='SECTION_REPLAY_UNAVAILABLE'||error.message!==boundaryMismatch)throw error
   await wait(pauses[i],{signal})
  }
 }
}
