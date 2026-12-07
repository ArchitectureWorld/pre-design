import test from 'node:test'
import a from 'node:assert/strict'
import {projectCitationSlot,assertLabelOnlyScope} from '../src/stage-batched-editorial/page-evidence-seam.mjs'
const evidence=[{kind:'content',materialId:'record',locator:'PDF物理第 21 页',quote:'历史记载。'}]
const original='2022年版的页21引文描述历史状况，当前保存情况未核。'
const rewritten='2022年的历史段落描述既往情况，当前保存情况未核。'
test('a verified physical page locator moves to internal note; year and other numbers remain',()=>{
 const proof=projectCitationSlot({original,rewritten,evidence,indexes:[0]})
 a.deepEqual(proof.referenceIndexes,[0]);a.ok(proof.internalNote.includes(original))
 for(const invalid of ['历史段落描述既往情况。','2023年的历史段落描述既往情况。','2022年的第21页描述既往情况。'])
  a.throws(()=>projectCitationSlot({original,rewritten:invalid,evidence,indexes:[0]}),{code:'SOURCE_ONLY_EDITORIAL'})
})
test('rejects unrelated page number or absent approved locator',()=>{
 for(const args of [{original:original.replace('页21','页22'),rewritten,evidence,indexes:[0]},
  {original,rewritten,evidence,indexes:[1]}]) a.throws(()=>projectCitationSlot(args),{code:'SOURCE_ONLY_EDITORIAL'})
})
test('label-only maps can describe an unknown location, not unsupported distributions',()=>{
 const approved=[{text:'图件中可辨认的内容仅为文字标签与图例文字。'}]
 assertLabelOnlyScope({approved,visible:['村落是否沿河分布尚未确认。','图例文字不代表已确定的管控边界。']})
 a.throws(()=>assertLabelOnlyScope({approved,visible:['周边分布多个村落。']}),{code:'SOURCE_ONLY_EDITORIAL'})
 a.throws(()=>assertLabelOnlyScope({approved,visible:['图例提示库区涉及生态保护范围。']}),{code:'SOURCE_ONLY_EDITORIAL'})
})
