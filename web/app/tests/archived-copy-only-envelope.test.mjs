import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {extractCopyOnlyEnvelope as x} from '../src/archived-copy-only-envelope.mjs'
const fence='\x60\x60\x60'
const itemId='a-item-1',blockId='a'
const body='旧城展厅与社区节点拟作为两处候选并行筹备：先组织已明确的社区项目；本页比较不改变老街修缮优先的安排。'
const pack=(p=body)=>JSON.stringify({blocks:[{id:blockId,items:[{id:itemId,paragraphs:[p],points:['原观点'],evidenceIndexes:[0]}]}]})
const wrap=(json=pack())=>'正文如下：\n'+fence+'json\n'+json+'\n'+fence+'\n内部校对提示'
const run=(s=wrap(),args={})=>x({response:s,expectedHash:createHash('sha256').update(s).digest('hex'),blockId,itemId,...args})
test('one exact envelope and audited subject only',()=>{
 const r=run(),item=JSON.parse(r.response).blocks[0].items[0]
 assert.deepEqual(r.edits,['two-candidate-project-subject-v1'])
 assert.equal(item.paragraphs[0],body.replace('本页比较','两处候选节点的筹备'))
 assert.deepEqual(item.evidenceIndexes,[0]);assert.deepEqual(item.points,['原观点'])
})
test('a clean envelope is unchanged',()=>assert.deepEqual(run(wrap(pack('这里是正常结论。'))).edits,[]))
for(const [name,s,a] of [
 ['tampering',wrap(),{expectedHash:'0'.repeat(64)}],
 ['wrong item',wrap(),{itemId:'another'}],
 ['another fence',wrap()+'\n'+wrap(),{}],
 ['unjustified alias',wrap(pack('先准备研究；本页比较不改变原安排。')),{}]
])test('rejects '+name,()=>assert.throws(()=>run(s,a),{code:'WORKFLOW_ARCHIVE_FORMAT'}))
