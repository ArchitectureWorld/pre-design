import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {sectionPrompt,sectionCandidate,sectionReview} from '../src/section-agents.mjs'
const hash=s=>createHash('sha256').update(s).digest('hex')
const cases=[
 {name:'概念探索',title:'判断候选方向需要哪些资料',chapter:'03',no:'本轮不核定边界',quote:'生态敏感分区未提供；须保留生态待核项。',gap:'生态敏感条件影响备选方向，依据缺失。',falseClaim:'现已认定适合建设。'},
 {name:'图书馆活动',title:'评估临时活动的开放前提',chapter:'07',no:'不出无障碍验收结论',quote:'活动前需要核实无障碍通行；现无通行测量资料。',gap:'无障碍通行待核，影响活动安排。',falseClaim:'无障碍已经竣工验收。'}
]
for(const c of cases)test(c.name+'：研究和审核区别待核与暂缓，审核绑定不变',()=>{
 const spec={id:'outline-'+c.chapter+'-1',title:c.title,chapterId:c.chapter,discipline:'测试',depth:'conditional',scope:{canDo:['登记决策所需信息'],cannotDo:[c.no],knownGaps:[c.gap]},skillIds:['C06.01']}
 const file={sourceId:'original',name:'委托.txt',path:'原始资料/original',kind:'material',sha256:hash(c.quote)}
 const project={name:c.name},outline={draft:{conditions:[]}},job={payload:{researchPlan:{skillCatalog:[]},text:''}}
 const context={baseEvidence:[],upstream:[]}
 const raw={finding:{taskId:spec.id,skillIds:spec.skillIds,status:'conditional',answer:c.quote,conclusions:[{kind:'fact',text:c.quote,evidenceIndexes:[0],assumptions:[]}],gaps:[c.gap]},materials:[{materialId:'original',quote:c.quote,summary:c.quote,startLine:1,endLine:1}]}
 const params={task:spec,baseEvidence:[],materials:[file],materialReads:[{contentHash:file.sha256,sourceRelativePath:file.path,status:'ok',kind:'text',startLine:1,endLine:1,text:c.quote}],webReads:[]}
 const candidate=sectionCandidate(JSON.stringify(raw),params)
 const r=sectionPrompt({role:'research',spec},project,outline,job,[file],context,'',false)
 const a=sectionPrompt({role:'review',spec,candidate},project,outline,job,[],null,'',false)
 for(const s of [r,a]){
  assert.match(s,/登记缺证不等于开展判断/)
  assert.match(s,/明确要求登记且会影响本节判断的缺证，保留为待核/)
  assert.match(s,/后续阶段才开展的判断，明确暂缓/)
  assert.match(s,/不得从未核实推成不存在、已达标或已获批/)
 }
 const input=JSON.parse(a.split('任务数据：').at(-1))
 assert.deepEqual(input.task.scope.cannotDo,[c.no])
 assert.deepEqual(input.finding.gaps,[c.gap])
 assert.ok(input.evidence.some(x=>x.quote===c.quote))
 const falseRaw=structuredClone(raw);falseRaw.finding.conclusions[0].text=c.falseClaim
 assert.throws(()=>sectionReview(JSON.stringify({taskId:spec.id,candidateHash:'0'.repeat(64),decision:'pass',issues:[]}),spec,candidate),/候选/)
 const approved=sectionReview(JSON.stringify({taskId:spec.id,candidateHash:candidate.candidateHash,decision:'pass',issues:[]}),spec,candidate)
 assert.equal(approved.modelDecision,'pass')
 const contaminated=sectionCandidate(JSON.stringify(falseRaw),params)
 const revised=sectionReview(JSON.stringify({taskId:spec.id,candidateHash:contaminated.candidateHash,decision:'revise',issues:[{target:'finding.conclusions[0]',original:c.falseClaim,problem:'该状态没有原文支持',evidenceIndexes:[0]}]}),spec,contaminated)
 assert.equal(revised.modelDecision,'revise')
})
