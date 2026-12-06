// Only a review gets this wall-time ceiling; DSH remains the execution owner.
export const sectionReviewDeadlineMs = 12 * 60_000

export function withSectionReviewDeadline({role,signal,controller,run,asDeadlineError,ms=sectionReviewDeadlineMs}) {
  const base=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  if(role!=='review')return run(base)
  let deadlineFired=false
  const timer=setTimeout(()=>{
    if (!base.aborted) {
      deadlineFired=true
      controller.abort()
    }
  },ms)
  return Promise.resolve().then(()=>run(base)).then(
    result=>{
      // An executor may resolve after losing the abort race. Never count a late result as approved.
      if(deadlineFired&&!signal?.aborted)throw asDeadlineError(undefined)
      return result
    },
    error=>{
      if(deadlineFired&&!signal?.aborted)throw asDeadlineError(error)
      throw error
    }
  ).finally(()=>clearTimeout(timer))
}
