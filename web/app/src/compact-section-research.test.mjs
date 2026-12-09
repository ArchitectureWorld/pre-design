import test from 'node:test'
import assert from 'node:assert/strict'
import {compactSectionResearch} from './compact-section-research.mjs'
const frozen='{"task":{"id":"one"},"evidence":[{"index":2,"quote":"2020"}],"previousCandidate":null}'
const marker='\n任务数据：'
const prompt='证据不得伪造。'+marker+frozen
test('shorten the final wording, never the signed task data or source instructions',()=>{
 const answer=compactSectionResearch(prompt)
 assert.equal(answer.split(marker).at(-1),frozen)
 assert.ok(answer.startsWith('证据不得伪造。'))
 for(const p of [/不删减.*必要/u,/不确定.*待核/u,/年代/u,/禁止编造/u,/完整 JSON/u,/避免重复/u])assert.match(answer,p)
})
test('no implicit fallback for malformed or missing task envelope',()=>{
 for(const bad of [null,'missing',marker+'{"task":{},"evidence":[]}',marker+'{"evidence":[]}','analysis'+marker+'{"task":{"id":"a"}}']) assert.throws(()=>compactSectionResearch(bad))
})
