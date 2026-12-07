import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {splitBoundCopyArchive,residualCopyPrompt} from '../src/stage-batched-editorial/residual.mjs'
const plan={doc:{a:'记录2021年的原件。',b:'原件'},slots:[{id:'text-1',address:['a'],value:'记录2021年的原件。',field:'页结论'},{id:'text-2',address:['b'],value:'原件',field:'表格内容'}]}
const old='exact prompt',promptHash=createHash('sha256').update(old).digest('hex')
const turn={promptHash,webReads:[],response:'{"edits":[{"id":"text-1","text":"所列情况发生于2021年。"},{"id":"text-2","text":"原件"}]}'}
test('archives only exact slot changes and sends the residue',()=>{
 const s=splitBoundCopyArchive(plan,turn,old);a.deepEqual(s.accepted.map(x=>x.id),['text-1']);a.deepEqual(s.residual.map(x=>x.id),['text-2'])
 const p=residualCopyPrompt(s.residual);a.match(p,/明确禁用/);a.doesNotMatch(p,/text-1.*所列情况/u)
})
test('rejects archive not bound to exact old prompt, changed Scope, or external reads',()=>{
 for(const t of [{...turn,promptHash:'unbound'},{...turn,webReads:['unreviewed']},{...turn,response:turn.response.replace('text-2','text-3')}])
  a.throws(()=>splitBoundCopyArchive(plan,t,old),{code:'SOURCE_ONLY_EDITORIAL'})
})
