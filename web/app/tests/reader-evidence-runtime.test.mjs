import test from 'node:test'
import assert from 'node:assert/strict'
import {sectionCandidate,sectionPrompt,sectionReview} from '../src/section-agents.mjs'

const spec={id:'outline-06-2',chapterId:'06',title:'公共空间与雨季使用条件',depth:'conditional',discipline:'场地',skillIds:['C06.01'],dependsOn:[],materialIds:[]}
const project={name:'河谷节点演示'}
const job={payload:{researchPlan:{skillCatalog:[{id:'C06.01',name:'场地'}]}}}
const outline={draft:{conditions:[]}}
const plan='可优先比较分时进入及分区引导。'
const gap='雨季积水范围待现场复核，影响路线是否开放。'
const answer=plan+' 暂交交通小节处理。'
const reviewText='暂交交通小节处理。'
const raw={finding:{taskId:spec.id,skillIds:spec.skillIds,status:'conditional',answer,conclusions:[{kind:'proposal',text:plan,evidenceIndexes:[],assumptions:['须核实适用范围。']}],gaps:[gap+reviewText]},materials:[],policySources:[],externalSources:[]}
const candidate=sectionCandidate(JSON.stringify(raw),{task:spec,baseEvidence:[],materials:[],materialReads:[],webReads:[]})

test('实际生产提示保持来源范围、上一版候选、专业核查与审核字段',()=>{
 const study=sectionPrompt({spec,role:'research'},project,outline,job,[],{baseEvidence:[],upstream:[],fileReadiness:[]},'',false)
 const review=sectionPrompt({spec,role:'review',candidate},project,outline,job,[],null,'',false)
 assert.match(study,/本次仅可使用已核验资料和可读项目原件/)
 assert.match(study,/真实引用.*有证据.*照常保留/)
 assert.match(study,/待核对象、影响和具体核查动作/)
 assert.match(review,/每个受影响字段各列一条 issues/)
 assert.match(review,/finding\.answer、finding\.conclusions\[下标\] 或 finding\.gaps\[下标\]/)
 const data=JSON.parse(review.split('任务数据：').at(-1))
 assert.equal(data.candidateHash,candidate.candidateHash)
 assert.equal(data.finding.answer,answer)
 assert.deepEqual(data.finding.gaps,[gap+reviewText])
 const result=sectionReview(JSON.stringify({taskId:spec.id,candidateHash:candidate.candidateHash,decision:'revise',issues:[
  {target:'finding.answer',original:reviewText,problem:'此处是制作分工，不是策划判断。'},
  {target:'finding.gaps[0]',original:reviewText,problem:'保留现场复核和路线影响，仅去制作分工。'}]}),spec,candidate)
 assert.equal(result.modelDecision,'revise')
 assert.deepEqual(result.issueDetails.map(x=>x.target),['finding.answer','finding.gaps[0]'])
})
