import {runSectionAgents as runFrozenSectionContract} from './section-agents.mjs'
import {createInstanceReporter} from './agent-activity.mjs'

// Keep display instrumentation outside the hashed research/replay contract so a UI
// release cannot invalidate an already frozen prompt, archived answer or paid recovery.
export function runSectionAgents(options){
 const {workers,store,job}=options
 const observed={
  async runSectionAgent(project,input){
   const reporter=createInstanceReporter(event=>store.reportActivity(job.id,input.attemptId,event))
   try{
    await reporter.report({stage:input.role==='review'?'reviewing_section':'research_running'})
    return await workers.runSectionAgent(project,{...input,onEvent(event){
     input.onEvent?.(event)
     return reporter.report(event)
    }})
   }finally{await reporter.close()}
  },
 }
 if(typeof workers.replaySectionAttempt==='function'){
  observed.replaySectionAttempt=async(project,input)=>{
   try{await store.reportReplay(job.id,input.attemptId)}catch{ /* Display updates do not decide archive validity. */ }
   return workers.replaySectionAttempt(project,input)
  }
 }
 return runFrozenSectionContract({...options,workers:observed})
}
