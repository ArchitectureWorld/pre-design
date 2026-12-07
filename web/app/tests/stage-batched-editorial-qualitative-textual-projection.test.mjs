import test from 'node:test'
import a from 'node:assert/strict'
import {exactConditionalTextProjection as project} from '../src/stage-batched-editorial/qualitative-textual-projection.mjs'
const p=()=>({title:'运行前提与场地使用',paragraphs:['保留既有维护工作流。'],points:[],
 evidenceIndexes:[3,8],researchRefs:[{taskId:'outline-03-1',conclusionIndexes:[0],findingHash:'3'.repeat(64)}],
 presentation:{layout:'composition',note:'保持限制与对象成对',qualitativeBasis:{version:1,kind:'dependencies'}},
 pageIntent:{purpose:'阅读选择条件',relationship:'explanation',visualPriority:'balanced'}})
const r=()=>[{taskId:'outline-03-1',conclusionIndex:0,findingHash:'3'.repeat(64),status:'conditional',kind:'proposal',
 text:'拟将200米缓冲段分为开放区与管理区。',assumptions:['以真实勘测结果为准','旧管理界址不得当作项目红线'],evidenceIndexes:[3,8]}]
const issue={code:'WORKFLOW_INVALID',message:'定性图件不能承载数量、比例、日期或测算值；量化内容仍须走实际依据或获准情景演算。'}
test('keeps exact number, proposal, both conditions, references and previous paragraphs',()=>{
 const before=p(),rows=r(),after=project(before,rows,issue)
 a.deepEqual(after.paragraphs,[before.paragraphs[0],rows[0].text,'成立前提：'+rows[0].assumptions.join('；')])
 a.deepEqual(after.researchRefs,before.researchRefs);a.deepEqual(after.evidenceIndexes,before.evidenceIndexes)
 a.equal(after.presentation.layout,'columns');a.equal(after.pageIntent.visualPriority,'text')
 a.ok(before.presentation.qualitativeBasis);a.ok(!after.presentation.qualitativeBasis)
})
test('does not replace a real image, existing diagram or mismatched research or unsupported issue',()=>{
 for(const field of ['figure','diagram','table','textBlocks'])a.equal(project({...p(),[field]:{}},r(),issue),null)
 a.equal(project(p(),r().map(x=>({...x,findingHash:'0'.repeat(64)})),issue),null)
 a.equal(project(p(),r().map(x=>({...x,evidenceIndexes:[4]})),issue),null)
 a.equal(project(p(),r(),{...issue,message:'other'}),null)
})
test('does not truncate very long approved conditions, or accept an extra card',()=>{
 a.equal(project(p(),r().map(x=>({...x,assumptions:['例'.repeat(1000)]})),issue),null)
 a.equal(project(p(),[...r(),{...r()[0],conclusionIndex:1}],issue),null)
})
