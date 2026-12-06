import assert from 'node:assert/strict'
import test from 'node:test'
import {decodeSectionResearchResponse} from '../src/section-response.mjs'
const printed=v=>'\x60\x60\x60json\n'+JSON.stringify(v,null,2)+'\n\x60\x60\x60'
test('完整逐节回复重复呈现同一对象时按内容核对，保留唯一结果',()=>{
 const a={finding:{taskId:'outline-09-1',conclusions:['调查甲','调查乙']},materials:[]}
 const copy={materials:[],finding:{conclusions:['调查甲','调查乙'],taskId:'outline-09-1'}}
 const raw='核对结束。\n'+printed(a)+'\n说明。\n</think>'+printed(copy)
 assert.deepEqual(decodeSectionResearchResponse(raw),a)
 assert.deepEqual(decodeSectionResearchResponse(printed(a)),a)
 assert.throws(()=>decodeSectionResearchResponse(raw.replace('调查乙','改写结论')))
 assert.throws(()=>decodeSectionResearchResponse(raw+'\n{"另有结果":true}'))
 assert.throws(()=>decodeSectionResearchResponse('{"之前的候选":true}\n'+raw))
 assert.throws(()=>decodeSectionResearchResponse(raw.slice(0,-4)))
})

test('唯一研究卡之后可解释数组下标，第二份数据仍然拒绝',()=>{
 const card={finding:{conclusions:[]}},raw=printed(card)+'\n- conclusion[0]（fact）：assumptions = []'
 assert.deepEqual(decodeSectionResearchResponse(raw),card)
 assert.throws(()=>decodeSectionResearchResponse(raw+'\n[0]'))
 assert.throws(()=>decodeSectionResearchResponse(raw+'\n{"finding":{}}'))
})
