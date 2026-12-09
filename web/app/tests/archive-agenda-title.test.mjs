import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {proveArchivedAgendaTitle} from '../src/archive-agenda-title.mjs'
const sha=x=>createHash('sha256').update(x).digest('hex')
const item=title=>({id:'outline-01-4-item-1',title,paragraphs:['山谷开发暂不具备条件；既有路长300米。'],points:[],evidenceIndexes:[1],presentation:{layout:'points',note:'concept assumptions'}})
const blockId='outline-01-4',itemId=item('').id
const source={blocks:[{id:blockId,items:[item('本次策划要回答的三个问题')],internalNotes:['内部对照材料']} ]}
const title='山谷方向的取舍前提'
const output={blocks:[{id:blockId,items:[item(title)],internalNotes:[]}]}
const proof=(candidate,extra={})=>{
 const response=typeof candidate==='string'?candidate:JSON.stringify(candidate)
 return proveArchivedAgendaTitle({response,expectedHash:sha(response),webReads:[],source,blockId,itemId,...extra})
}
test('only a complete local title correction can be replayed',()=>{
 const result=proof(output)
 assert.equal(result.title,title)
 assert.equal(result.response,JSON.stringify(output))
})
test('wrong archive hash, inaccessible web provenance and transport wrappers all fail',()=>{
 for(const v of [
  proof(output,{expectedHash:sha('wrong')}),
  proof(output,{webReads:[{url:'https://example.com/'}]}),
  proof(output,{webReads:undefined}),proof('Explanation '+JSON.stringify(output)),
  proof({...output,unrelated:'text'}),proof({blocks:[...output.blocks,{id:'foreign'}]})
 ])assert.equal(v,null)
})
test('all non-title fields, protected quantities and normative claims remain frozen',()=>{
 const base=item(title)
 for (const v of [
  {...base,title:'还有两个方向'},
  {...base,title:'已获得建设许可'},
  {...base,title:'本轮设计要回答的两个问题'},
  {...base,evidenceIndexes:[2]},
  {...base,paragraphs:['山谷开发暂不具备条件；道路变为400米。']},
  {...base,presentation:{layout:'focus'}},
  {...base,id:'another'}
 ]) assert.equal(proof({blocks:[{id:blockId,items:[v],internalNotes:[]}]}),null)
 assert.equal(proof({blocks:[{id:blockId,items:[base],internalNotes:['注入的备注']}]}),null)
 assert.equal(proof(output,{source:{blocks:[{id:blockId,items:[item('三个候选方向')],internalNotes:[] }]}}),null)
})
