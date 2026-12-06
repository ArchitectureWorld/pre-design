import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { withSectionReviewDeadline } from './section-review-deadline.mjs'
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const deadline=prior=>Object.assign(new Error('deadline'),{code:'SECTION_REVIEW_DEADLINE',prior})
test('review timeout closes the exact runner; retains interruption and never redispatches',async()=>{
  let calls=0
  let closed=false
  const run = s=>new Promise((_,reject)=>{
    calls++
    s.addEventListener('abort',()=>{closed=true;reject(new Error('closed'))},{once:true})
  })
  await assert.rejects(withSectionReviewDeadline({role:'review',controller:new AbortController(),run,asDeadlineError:deadline,ms:15}),
    {code:'SECTION_REVIEW_DEADLINE',prior:new Error('closed')})
  assert.equal(calls,1)
  assert.equal(closed,true)
})
test('an external cancel is never relabeled as a deadline',async()=>{
  const external=new AbortController()
  const run = s=>new Promise((_,reject)=>{
    s.addEventListener('abort',()=>reject(new Error('user-cancel')),{once:true})
    external.abort()
  })
  await assert.rejects(withSectionReviewDeadline({role:'review',signal:external.signal,controller:new AbortController(),run,asDeadlineError:deadline,ms:30}),/user-cancel/)
})
test('research unaffected, ordinary accepted review preserved',async()=>{
  assert.equal(await withSectionReviewDeadline({role:'research',controller:new AbortController(),run:async s=>{await wait(20);return !s.aborted},asDeadlineError:deadline,ms:1}),true)
  assert.equal(await withSectionReviewDeadline({role:'review',controller:new AbortController(),run:async ()=>'signed',asDeadlineError:deadline,ms:100}),'signed')
})
test('late result cannot be accepted',async()=>{
  await assert.rejects(withSectionReviewDeadline({role:'review',controller:new AbortController(),run:async()=>{await wait(25);return 'late'},asDeadlineError:deadline,ms:10}),{code:'SECTION_REVIEW_DEADLINE'})
})
test('integration stores uncertainty and does not repurpose successful receipts',()=>{
  const s=readFileSync(new URL('./section-agent-runner.after.mjs',import.meta.url),'utf8')
  assert.match(s,/prior\?\.execution \?\? receipt\(context, \[\], 'uncertain'\)\), outcome:'uncertain'/)
  assert.match(s,/if \(response\.sessionId !== sessionId\)/)
  assert.match(s,/signal\.addEventListener\('abort', closeHarness, \{ once: true \}\)/)
})
