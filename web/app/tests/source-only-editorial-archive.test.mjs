import test from 'node:test'
import assert from 'node:assert/strict'
import {scopedEditorialPlan,recoverDuplicateEditorialPage,splitCertifiedLead} from '../src/source-only-editorial.mjs'

const blockId='outline-03-4',pageId=blockId+'-item-1'
function fixture(){
 const p={title:'现状',paragraphs:['原文'],evidenceIndexes:[1]},keep={title:'相邻页',paragraphs:['相邻页原文'],evidenceIndexes:[2]}
 const section={id:blockId,heading:'场地联系',sectionText:'旧节正文',items:[p,keep],internalNotes:['原始备注']}
 const src={blocks:[section],editorial:{subtitle:'旧副题',chapters:[{id:'03',lead:'原文'}]}}
 const issues=[{target:blockId,field:'节正文',category:'汇报用语'},{target:pageId,field:'页结论',category:'汇报用语'},{target:'标题',field:'副标题',category:'汇报用语'}]
 const plan=scopedEditorialPlan(JSON.stringify(src),issues)
 const body={...structuredClone(section),sectionText:'新节正文',internalNotes:['不接受的新备注']};body.items[0].paragraphs=['新正文']
 const alias={...structuredClone(body.items[0]),id:pageId}
 return {plan,src,body,alias,patch:{blocks:[body,alias],subtitle:'新副题'}}
}
test('exact duplicate root/child record may be removed while preserving all original nontext fields',()=>{
 const f=fixture(),result=JSON.parse(recoverDuplicateEditorialPage(f.plan,JSON.stringify(f.patch)))
 assert.equal(result.blocks.length,1)
 assert.equal(result.blocks[0].sectionText,'新节正文')
 assert.deepEqual(result.blocks[0].internalNotes,['原始备注'])
 assert.deepEqual(result.blocks[0].items[0],{...f.src.blocks[0].items[0],paragraphs:['新正文']})
 assert.deepEqual(result.blocks[0].items[1],f.src.blocks[0].items[1])
 assert.deepEqual(result.editorial,{...f.src.editorial,subtitle:'新副题'})
})
for(const [name,mutate] of [
 ['conflicting duplicate',f=>f.alias.paragraphs=['另外的内容']],
 ['wrong page ordinal',f=>f.alias.id=blockId+'-item-2'],
 ['duplicate identifier',f=>f.patch.blocks.push(f.alias)],
 ['no redundant row',f=>f.patch.blocks.pop()],
 ['changed citation',f=>{f.alias.evidenceIndexes=[6];f.body.items[0].evidenceIndexes=[6]}],
 ['changed untouched page',f=>f.body.items[1].paragraphs=['越界']],
 ['changed section heading',f=>f.body.heading='越界'],
 ['changed sibling structure',f=>f.body.items.reverse()],
 ['other issue category',f=>f.plan.issues[0].category='研究依据'],
 ['unauthorized result field',f=>f.patch.editorial={subtitle:'替换整章'}],
]){
 test('refuses '+name,()=>{
  const f=fixture();mutate(f)
  assert.throws(()=>recoverDuplicateEditorialPage(f.plan,JSON.stringify(f.patch)),{code:'SOURCE_ONLY_EDITORIAL'})
 })
}

test('mirror only the verified old chapter lead of the addressed first page',()=>{
 const f=fixture(),r=JSON.parse(recoverDuplicateEditorialPage(f.plan,JSON.stringify(f.patch),{mirrorChapterLead:true}))
 assert.equal(r.editorial.chapters[0].lead,r.blocks[0].items[0].paragraphs[0])
 assert.equal(r.editorial.chapters[0].lead,'新正文')
 assert.equal(r.editorial.subtitle,'新副题')
})
test('never substitute a different independent lead',()=>{
 const f=fixture();f.plan.source.editorial.chapters[0].lead='另写章首语'
 assert.throws(()=>recoverDuplicateEditorialPage(f.plan,JSON.stringify(f.patch),{mirrorChapterLead:true}),{code:'SOURCE_ONLY_EDITORIAL'})
})

test('reflow preserves every character of a long approved opening and keeps the mirror exact',()=>{
 const f=fixture(),a='这段完整的策划开头陈述有据可查的场地特点及前提'.repeat(3)+'；',
  b='另一个条件说明不能在复核之前作为正式结论。'.repeat(2)
 f.patch.blocks[0].items[0].paragraphs=[a+b];f.patch.blocks[1].paragraphs=[a+b]
 const r=JSON.parse(recoverDuplicateEditorialPage(f.plan,JSON.stringify(f.patch),{mirrorChapterLead:true,reflowChapterLead:true}))
 assert.equal(r.editorial.chapters[0].lead,a)
 assert.deepEqual(r.blocks[0].items[0].paragraphs,[a,b])
 assert.equal(r.blocks[0].items[0].paragraphs.join(''),a+b)
 assert.deepEqual(r.blocks[0].items[1],f.src.blocks[0].items[1])
})
test('does not split ambiguous copy at comma, inside quotes, or without natural boundaries',()=>{
 const text='一次核对保留完整专业判断以便复核不能删改本文字'.repeat(2)
 assert.equal(splitCertifiedLead(text+'，'+text),null)
 assert.equal(splitCertifiedLead('（'+text+'；'+text+'）'),null)
 assert.equal(splitCertifiedLead('“'+text+'；'+text+'」'),null)
 assert.equal(splitCertifiedLead(text.repeat(3)),null)
})
