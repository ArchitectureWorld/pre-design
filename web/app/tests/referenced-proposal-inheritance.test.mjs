import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {compileResearchPlan,referencedProposalCatalog,validateResearchFindings} from '../src/research-matrix.mjs'
import {buildSectionTasks,sectionCandidate,sectionPrompt} from '../src/section-agents.mjs'

const registry=JSON.parse(readFileSync(new URL('../src/dossier/capability-registry.json',import.meta.url)))
const section=id=>registry.sections.find(s=>s.id===id)
const evidence=[{kind:'content',materialId:'original-case',quote:'案例沿街保留可进入的公共院落。'}]
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

function fixture(){
 const outline={version:8,flow:['03','05'],draft:{evidence,conditions:[],chapters:[
  {id:'03',tasks:[section('S03.02').title],dependsOn:[],assessment:{level:'conditional'}},
  {id:'05',tasks:[section('S05.05').title],dependsOn:[],assessment:{level:'conditional'}},
 ]}}
 const plan=compileResearchPlan(outline),[reference,producer]=buildSectionTasks(plan,outline)
 const finding={taskId:producer.id,skillIds:['C05.03'],status:'conditional',answer:'可比较周末市集与日常社区课堂的组织方式。',
  conclusions:[
   {kind:'fact',text:evidence[0].quote,evidenceIndexes:[0],assumptions:[]},
   {kind:'proposal',text:'拟比较周末市集与工作日社区课堂，分别检验短时集聚与持续使用的组织方式。',evidenceIndexes:[],
    assumptions:['仅作为功能组织设想，实际使用需求尚待核实。','两种使用均以取得合适的场地及运行主体为前提。']},
  ],gaps:['本轮尚缺需求与运行主体的核实结果。']}
 const candidate={finding,evidence};candidate.candidateHash=hash(candidate)
 const upstream={...structuredClone(finding),candidateHash:candidate.candidateHash}
 const ref={taskId:producer.id,conclusionIndex:1,candidateHash:candidate.candidateHash}
 const inherited={taskId:reference.id,skillIds:[],status:'supported',answer:finding.conclusions[1].text,
  conclusions:[{...structuredClone(finding.conclusions[1]),upstreamRef:ref}],gaps:[...finding.gaps]}
 const validate=(value=inherited,available=[upstream])=>validateResearchFindings([value],{tasks:[reference]},evidence,{upstreamFindings:available})[0]
 return {outline,plan,reference,producer,candidate,upstream,inherited,validate}
}

test('引用型综述按真实候选版本和原结论位置继承无引文方案，不篡改原卡或前提',()=>{
 const {reference,upstream,inherited,validate}=fixture(),before=structuredClone(upstream)
 assert.deepEqual(referencedProposalCatalog(reference,[upstream]),[{
  taskId:upstream.taskId,conclusionIndex:1,candidateHash:upstream.candidateHash,kind:'proposal',
  text:upstream.conclusions[1].text,assumptions:upstream.conclusions[1].assumptions,
 }])
 inherited.conclusions[0].assumptions.reverse()
 const accepted=validate()
 assert.equal(accepted.status,'conditional')
 assert.equal(accepted.conclusions[0].kind,'proposal')
 assert.deepEqual(accepted.conclusions[0].evidenceIndexes,[])
 assert.deepEqual(accepted.conclusions[0].upstreamRef,inherited.conclusions[0].upstreamRef)
 assert.deepEqual(upstream,before)
 assert.equal(inherited.status,'supported','validation must not mutate the caller\'s candidate')
 const catalog=referencedProposalCatalog(reference,[upstream]);catalog[0].assumptions.push('外部修改')
 assert.deepEqual(upstream,before)
})

test('缺版本、未知上游、错误专业、资料不足和重复来源都不能生成可继承目录',()=>{
 const {reference,upstream,validate}=fixture()
 const invalid=[
  ({candidateHash,...source})=>source,
  source=>({...source,candidateHash:'not-a-version'}),
  source=>({...source,taskId:reference.id}),
  source=>({...source,skillIds:['C02.01']}),
  source=>({...source,status:'insufficient'}),
  source=>({...source,status:'supported'}),
  source=>({...source,conclusions:[source.conclusions[0],{...source.conclusions[1],kind:'inference'}]}),
  source=>({...source,conclusions:[source.conclusions[0],{...source.conclusions[1],assumptions:[]}]}),
  source=>({...source,conclusions:[source.conclusions[0],{...source.conclusions[1],evidenceIndexes:[0]}]}),
 ]
 for(const change of invalid){
  const available=[change(structuredClone(upstream))]
  assert.deepEqual(referencedProposalCatalog(reference,available),[])
  assert.throws(()=>validate(undefined,available),/已审候选版本|结论身份/)
 }
 assert.deepEqual(referencedProposalCatalog(reference,[upstream,structuredClone(upstream)]),[])
 assert.throws(()=>validate(undefined,[upstream,structuredClone(upstream)]),/已审候选版本/)
 assert.throws(()=>validate(undefined,[]),/已审候选版本/)
})

test('伪造哈希、未知任务和错误下标不能借同一份原文或换 kind 进入综述',()=>{
 const {inherited,validate}=fixture()
 for(const replacement of [
  {candidateHash:'f'.repeat(64)},{taskId:'outline-05-12'},{conclusionIndex:0},{conclusionIndex:2},
 ]){
  const value=structuredClone(inherited)
  Object.assign(value.conclusions[0].upstreamRef,replacement)
  assert.throws(()=>validate(value),/已审候选版本/)
  value.conclusions[0].evidenceIndexes=[0]
  assert.throws(()=>validate(value),/已审候选版本/,'adding an existing source must not bypass a bad identity')
 }
 for(const kind of ['fact','inference','internal_note']){
  const value=structuredClone(inherited);value.conclusions[0].kind=kind
  if(kind==='internal_note')value.status='insufficient'
  assert.throws(()=>validate(value),/结论身份/)
 }
 const insufficient=structuredClone(inherited);insufficient.status='insufficient'
 assert.throws(()=>validate(insufficient),/资料不足/)
})

test('继承必须保持同一条提案原文和完整前提，不接收改写、增删、换义或重复假设',()=>{
 const {inherited,validate}=fixture()
 const changes=[
  c=>{c.text='已批准建设市集并由运营方承担全部成本。'},
  c=>{c.assumptions.pop()},
  c=>{c.assumptions[0]='需求与运营均已得到验证。'},
  c=>{c.assumptions.push('补充一个未经上游审核的新前提。')},
  c=>{c.assumptions=[c.assumptions[0],c.assumptions[0]]},
  c=>{c.assumptions=[]},
 ]
 for(const change of changes){
  const value=structuredClone(inherited);change(value.conclusions[0])
  assert.throws(()=>validate(value),/原结论文本和全部适用前提/)
 }
})

test('受限审核的全卡条件进入继承前提，不能在引用时洗掉',()=>{
 const {reference,upstream,inherited,validate}=fixture()
 upstream.scopeReview={conditions:['仅讨论功能组织，不形成开放或建设许可判断。'],remainingGaps:[...upstream.gaps]}
 const {candidateHash,scopeReview,...finding}=upstream
 upstream.candidateHash=hash({finding,evidence,scopeReview})
 inherited.conclusions[0].upstreamRef.candidateHash=upstream.candidateHash
 const [entry]=referencedProposalCatalog(reference,[upstream])
 assert.deepEqual(entry.assumptions,[...upstream.conclusions[1].assumptions,...upstream.scopeReview.conditions])
 assert.throws(()=>validate(inherited,[upstream]),/受限审核条件/)
 inherited.conclusions[0].assumptions=[...entry.assumptions]
 assert.equal(validate(inherited,[upstream]).status,'conditional')
})

test('采用版裁剪或重排必须同时更新候选哈希和该版本的结论下标',()=>{
 const {upstream,inherited,validate}=fixture()
 const current={...structuredClone(upstream),conclusions:[structuredClone(upstream.conclusions[1])]}
 const {candidateHash,...finding}=current
 current.candidateHash=hash({finding,evidence:[]})
 assert.throws(()=>validate(inherited,[current]),/已审候选版本/)
 const repaired=structuredClone(inherited)
 repaired.conclusions[0].upstreamRef.candidateHash=current.candidateHash
 assert.throws(()=>validate(repaired,[current]),/原结论序号/)
 repaired.conclusions[0].upstreamRef.conclusionIndex=0
 assert.equal(validate(repaired,[current]).status,'conditional')
})

test('原有有引文引用和专业主责提案不变，未独立审核的组合调用不能伪造候选版本',()=>{
 const {plan,reference,producer,upstream,inherited,validate}=fixture()
 const legacy={...structuredClone(inherited),conclusions:[structuredClone(upstream.conclusions[0])],answer:upstream.conclusions[0].text}
 const {candidateHash,...unversioned}=upstream
 assert.equal(validate(legacy,[unversioned]).status,'supported')
 const withoutRef=structuredClone(inherited);delete withoutRef.conclusions[0].upstreamRef
 assert.throws(()=>validate(withoutRef),/已有研究结论的原文依据/)
 assert.equal(validateResearchFindings([unversioned],{tasks:[producer]},evidence)[0].status,'conditional')
 const fakeProducer={...structuredClone(unversioned),conclusions:[structuredClone(inherited.conclusions[0])]}
 assert.throws(()=>validateResearchFindings([fakeProducer],{tasks:[producer]},evidence,{upstreamFindings:[upstream]}),/结论身份/)
 assert.throws(()=>validateResearchFindings([inherited,unversioned],plan,evidence),/已审候选版本/)
 assert.throws(()=>validate({...inherited,candidateHash}),/研究卡结构不完整/)
 assert.deepEqual(referencedProposalCatalog({...reference,sectionBinding:undefined},[upstream]),[])
})

test('新版研究和审核目录通到 sectionCandidate；无版本任务不接入新目录',()=>{
 const {outline,plan,reference,candidate,upstream,inherited}=fixture()
 const claim={spec:reference,role:'research',feedback:[],dependencies:[{taskId:upstream.taskId,candidate}]}
 const context={baseEvidence:evidence,upstream:[upstream]},job={payload:{researchPlan:plan,researchContinuationVersion:1}}
 const prompt=sectionPrompt(claim,{name:'提案继承回归'},outline,job,[],context,'',false)
 const data=JSON.parse(prompt.split('\n任务数据：').at(-1))
 assert.deepEqual(data.referenceProposalCatalog,referencedProposalCatalog(reference,[upstream]))
 assert.match(prompt,/upstreamRef/)
 const accepted=sectionCandidate(JSON.stringify({finding:inherited}),{
  task:reference,baseEvidence:evidence,materials:[],materialReads:[],webReads:[],upstreamFindings:data.approvedDependencies,
 })
 assert.equal(accepted.finding.status,'conditional')
 assert.deepEqual(accepted.finding.conclusions[0].upstreamRef,inherited.conclusions[0].upstreamRef)
 assert.deepEqual(accepted.evidence,[],'proposal identity must not manufacture document citations')
 const review=sectionPrompt({...claim,role:'review',candidate:accepted},{name:'提案继承回归'},outline,job,[],null,'',false)
 const reviewData=JSON.parse(review.split('\n任务数据：').at(-1))
 assert.deepEqual(reviewData.referenceProposalCatalog,data.referenceProposalCatalog)
 const legacyContext={baseEvidence:evidence,upstream:[candidate.finding]}
 const legacy=sectionPrompt(claim,{name:'历史任务'},outline,{payload:{researchPlan:plan}},[],legacyContext,'',false)
 assert.equal(JSON.parse(legacy.split('\n任务数据：').at(-1)).referenceProposalCatalog,undefined)
})
