import test from 'node:test'
import assert from 'node:assert/strict'
import {readOutputLimitedReview} from '../src/section-output-limit-retry.mjs'
test('the frozen project-only retry excludes only terminal blocked peers from the sibling conflict check',async()=>{
 let queried
 const db={query:async(sql,args)=>{queried=sql;assert.deepEqual(args,['p','j','t',3,null]);return {rows:[]}}}
 assert.equal(await readOutputLimitedReview(db,'p','j','t',3),null)
 const at=queried.indexOf("AND NOT EXISTS(SELECT 1 FROM pd_section_agent_tasks other WHERE")
 const sibling=queried.slice(at,queried.indexOf("AND NOT EXISTS(SELECT 1 FROM pd_section_agent_attempts newer",at))
 assert.match(sibling,/r\.status='partial' AND j\.status='partial'/)
 assert.match(sibling,/projectSourceOnly.*sectionResearchOnly/)
 assert.match(sibling,/NOT \(j\.payload \? 'publishedReview'\)/)
 assert.match(sibling,/other\.state='blocked'/)
 assert.match(sibling,/other\.block_reason IN \('research_failed','review_failed','retry_limit','review','scope_conflict','dependency'\)/)
 assert.match(sibling,/other\.research_count=0 AND other\.review_count=0/)
 assert.match(queried,/a\.failure->>'uncertain'='false'/)
 assert.match(queried,/j\.payload#>'\{sectionRecovery,outputLimitReview\}' IS NULL/)
})
