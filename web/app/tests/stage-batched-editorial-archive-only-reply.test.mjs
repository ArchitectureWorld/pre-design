import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {bindArchivedReply,hasScopedUncertainty} from '../src/stage-batched-editorial/archive-only-reply.mjs'
test('keeps meaningful alternate uncertainty without allowing unreviewed whole-document claims',()=>{
 a.ok(hasScopedUncertainty('当前保存状态及其保护地位现阶段无法判定。'))
 a.ok(hasScopedUncertainty('目前尚未核实。'))
 a.ok(!hasScopedUncertainty('整份文件均无记载，当前无法确认。'))
 a.ok(!hasScopedUncertainty('已经核实并获准。'))
})
test('reuses only one original untouched response bound to exact prompt, and records zero new events',()=>{
 const prompt='immutable prompt',reply={promptHash:createHash('sha256').update(prompt).digest('hex'),response:'{"v":2}',webReads:[]}
 a.deepEqual(bindArchivedReply([reply],prompt),{response:'{"v":2}',eventCount:0,webReads:[],archived:true})
 a.throws(()=>bindArchivedReply([reply],'modified prompt'),{code:'SOURCE_ONLY_EDITORIAL'})
 a.throws(()=>bindArchivedReply([reply,reply],prompt),{code:'SOURCE_ONLY_EDITORIAL'})
 a.throws(()=>bindArchivedReply([{...reply,webReads:['unverified']}],prompt),{code:'SOURCE_ONLY_EDITORIAL'})
})
