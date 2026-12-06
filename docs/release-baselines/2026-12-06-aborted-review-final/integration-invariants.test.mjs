import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
const a=n=>readFileSync(new URL('./candidate/web/app/src/'+n+'.mjs',import.meta.url),'utf8')
const w=n=>readFileSync(new URL('./candidate/web/worker/'+n+'.mjs',import.meta.url),'utf8')
test('admin strict route only, explicit uncertainty admission and frozen policy',()=>{
 const s=a('server'),n=s.slice(s.indexOf("app.post('/api/projects/:id/workflow/review-after-abort'"),s.indexOf("app.post('/api/projects/:id/workflow/site-design'"))
 assert.match(n,/requireAdmin\(req\)/)
 assert.match(n,/acknowledgePriorUsageUncertain:z\.literal\(true\)/)
 assert.match(n,/\.strict\(\)/)
 assert.match(s,/if\(abortedReview&&!abortedReviewProof\)throw fail\(409/)
 assert.match(s,/sectionRecovery\?\.stoppedReview.*?!isDeepStrictEqual\(policy,sourcePolicy\)/)
})
test('only one explicitly named uncertain candidate is eligible at exact budget',()=>{
 const s=a('section-recovery-source').split('export async function stoppedReviewSource')[1].split('export async function stoppedResearchSource')[0]
 for(const field of ["j.status='cancelled'","a.state='interrupted'","t.block_reason='uncertain'","t.review_count=2","r.continuation_id IS NULL","other.state<>'approved'","c.revision=t.revision","a.result IS NULL","publicResearch"])
  assert.ok(s.includes(field),field)
})
test('verifies aborted archive, never reuses old approval, and keeps all other task states',()=>{
 const s=a('section-agent-store')
 assert.match(s,/stoppedReview.outcome!=='aborted_without_verdict'/)
 assert.match(s,/stoppedReview.reviewCount!==MAX_ROLE_ATTEMPTS-1/)
 const t=s.split('else if(parent.payload?.sectionRecovery?.stoppedReview){')[1].split('else if(parent.payload?.sectionRecovery?.frozenReview)')[0]
 assert.match(t,/CASE WHEN task_id=\$3 THEN 'awaiting_review' ELSE state END/)
 assert.match(t,/research_count,review_count/)
 assert.match(s,/SET continuation_id=\$2/)
 assert.match(w('section-attempt-replay'),/archiveHash:transcriptHash/)
})
test('genuinely different compact prompt leaves original evidence packet in place',()=>{
 const s=a('section-agents')
 assert.match(s,/prompt.slice\(0,boundary\).*prompt.slice\(boundary\)/)
 assert.match(s,/digest\(prompt\)===restart.promptHash/)
 assert.match(s,/sectionReview\(result.response,claim.spec,claim.candidate,/)
})
