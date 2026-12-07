import test from 'node:test'
import assert from 'node:assert/strict'
import {approvedReportConclusionCatalog,resolveReportResearchRefs,referencedEvidenceIndexes,researchFindingHash} from '../src/report-research-refs.mjs'

const first={taskId:'outline-01-1',status:'supported',skillIds:['C01.01'],answer:'南侧入口与街道相接。',conclusions:[
 {kind:'fact',text:'南侧入口连接街道。',evidenceIndexes:[0],assumptions:[]},
 {kind:'internal_note',text:'尚需整理测绘附件。',evidenceIndexes:[],assumptions:[]},
 {kind:'fact',text:'北侧街道保留绿化带。',evidenceIndexes:[1],assumptions:[]},
],gaps:['尚需整理测绘附件。']}
const second={taskId:'outline-02-1',status:'conditional',skillIds:['C02.01'],answer:'服务可集中在南侧入口。',conclusions:[
 {kind:'proposal',text:'入口服务拟集中布置。',evidenceIndexes:[2],assumptions:['以通行条件核实为前提。']},
],gaps:['通行条件尚待核实。']}
const findings=[first,second],findingsByTask=new Map(findings.map(f=>[f.taskId,f]))
const options={findingsByTask,reviewed:true,scopedResearch:{}}
const refs=[{taskId:first.taskId,conclusionIndexes:[0]},{taskId:second.taskId,conclusionIndexes:[0]}]

test('综合判断引用两张已审卡，保留精确结论与冻结版本',()=>{
 const resolved=resolveReportResearchRefs(refs,options)
 assert.deepEqual(referencedEvidenceIndexes(resolved,findingsByTask),[0,2])
 assert.equal(resolved[0].findingHash,researchFindingHash(first))
 assert.deepEqual(findings,[first,second])
 assert.equal(refs[0].findingHash,undefined)
})
test('写作目录沿用原结论序号，保留条件并隐藏内部项',()=>{
 const catalog=approvedReportConclusionCatalog(findings,{scopedResearch:{}})
 assert.deepEqual(catalog.map(c=>[c.taskId,c.conclusionIndex]),[[first.taskId,0],[first.taskId,2],[second.taskId,0]])
 assert.deepEqual(catalog[2].assumptions,second.conclusions[0].assumptions)
 assert.ok(catalog.every(c=>c.findingHash.length===64))
})
test('未审、越界、内部项、未知任务、错误版本和重复引用都不能扩展正文依据',()=>{
 assert.throws(()=>resolveReportResearchRefs(refs,{...options,reviewed:false}),/审核/)
 for(const invalid of [
  [{taskId:first.taskId,conclusionIndexes:[1]}],
  [{taskId:first.taskId,conclusionIndexes:[99]}],
  [{taskId:'outline-03-1',conclusionIndexes:[0]}],
  [{taskId:first.taskId,conclusionIndexes:[0],findingHash:'a'.repeat(64)}],
  [{taskId:first.taskId,conclusionIndexes:[0,0]}],
  [refs[0],refs[0]],
 ])assert.throws(()=>resolveReportResearchRefs(invalid,options))
})
test('结论引用遵守用户确认的来源范围，目录与验收使用同一规则',()=>{
 const scoped={...options,scopedResearch:{[first.taskId]:{}},evidence:[{kind:'content'},{kind:'official_public'}]}
 assert.deepEqual(approvedReportConclusionCatalog([first],scoped).map(c=>c.conclusionIndex),[2])
 assert.throws(()=>resolveReportResearchRefs([refs[0]],scoped),/确认范围/)
 assert.doesNotThrow(()=>resolveReportResearchRefs([{taskId:first.taskId,conclusionIndexes:[2]}],scoped))
})
test('数据库对象键序变化不会误判研究版本，实际结论变化会',()=>{
 const reordered=Object.fromEntries(Object.entries(first).reverse())
 reordered.conclusions=first.conclusions.map(c=>Object.fromEntries(Object.entries(c).reverse()))
 assert.equal(researchFindingHash(first),researchFindingHash(reordered))
 const changed=structuredClone(first);changed.conclusions[0].text='南侧入口无法连接街道。'
 assert.notEqual(researchFindingHash(first),researchFindingHash(changed))
})
test('公开来源范围不能通过混合结论夹带本地依据',()=>{
 const mixed=structuredClone(first);mixed.conclusions[0].evidenceIndexes=[0,1]
 const scoped={reviewed:true,findingsByTask:new Map([[mixed.taskId,mixed]]),scopedResearch:{[mixed.taskId]:{}},evidence:[{kind:'content'},{kind:'official_public'}]}
 assert.deepEqual(approvedReportConclusionCatalog([mixed],scoped).map(c=>c.conclusionIndex),[2])
 assert.throws(()=>resolveReportResearchRefs([refs[0]],scoped),/确认范围/)
})
test('历史未知范围与明确无额外限制不同，缺少范围不能开放结论目录或新引用',()=>{
 for(const scopedResearch of [undefined,null,[]]){
  assert.deepEqual(approvedReportConclusionCatalog(findings,{scopedResearch}),[])
  assert.throws(()=>resolveReportResearchRefs(refs,{...options,scopedResearch}),/未保存.*来源范围/u)
  assert.equal(resolveReportResearchRefs(undefined,{...options,scopedResearch}),undefined,'旧单卡写作没有新增引用，继续兼容')
 }
 assert.equal(approvedReportConclusionCatalog(findings,{scopedResearch:{}}).length,3)
 assert.equal(resolveReportResearchRefs(refs,options).length,2)
})
test('已审结论目录连同受限审核前提交给写作者，引用哈希仍绑定原卡',()=>{
 const condition='以入口组织保留应急通行为前提。'
 const scopeReviews=[{taskId:second.taskId,conditions:[condition]}]
 const catalog=approvedReportConclusionCatalog(findings,{scopedResearch:{},scopeReviews})
 const entry=catalog.find(conclusion=>conclusion.taskId===second.taskId)
 assert.deepEqual(entry.assumptions,[...second.conclusions[0].assumptions,condition])
 assert.equal(entry.findingHash,researchFindingHash(second))
 assert.ok(!second.conclusions[0].assumptions.includes(condition),'不暗改原已审卡及其版本')
})
