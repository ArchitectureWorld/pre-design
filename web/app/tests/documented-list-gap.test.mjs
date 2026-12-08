import test from 'node:test'
import a from 'node:assert/strict'
import {createHash} from 'node:crypto'
import * as api from '../src/documented-list-gap.mjs'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const original='承雨范围3村名称与行政村名录的对应关系未取得可核对依据'
const fact={kind:'fact',text:'该方案（物理页8）记载：水库承雨范围内涉及行政村共3个，为甲溪村、乙河村、丙林村（文档时点，非当前实测）。',evidenceIndexes:[0],assumptions:[]}
const f={taskId:'unit',answer:'文档所列范围包括3个村。',gaps:['文档（物理页8）记载的'+original+'，影响历史对象登记；取得行政区划名录后复核。','全区统计年份待核。'],conclusions:[fact]}
const e={kind:'content',pages:[8],materialId:'doc',quote:'水库承雨范围内涉及行政村共 3 个包括：甲溪村、乙河\n 村、丙林村，目前周边排水待察。'}
const card=(finding=f, evidence=[e])=>{const b={finding,evidence};return {...b,candidateHash:digest(b)}}
const issue={target:'finding.gaps[0]',original,problem:'原文已直接记载“水库承雨范围内涉及行政村共3个包括：甲溪村、乙河村、丙林村”，对应关系明确，不存在待核的缺口，应删除。',evidenceIndexes:[0]}
const v=(i=issue)=>({decision:'revise',modelDecision:'revise',issues:['issue'],modelIssues:['issue'],issueDetails:[i]})
const run=(candidate=card(), verdict=v())=>api.projectDocumentedListGap?.({candidate,verdict,digest})
test('delete only the redundant historical gap with exact same-source list and unchanged findings',()=>{
 const out=run()
 a.equal(out?.removedIndex,0);a.deepEqual(out?.documentedNames,['甲溪村','乙河村','丙林村'])
 a.deepEqual(out.value.finding,{...f,gaps:['全区统计年份待核。']});a.deepEqual(out.value.evidence,[e])
 a.equal(out.value.candidateHash,digest({finding:out.value.finding,evidence:[e]}))
})
const o={
 'new in-force or surveyed directory':()=>run(card({...f,gaps:[f.gaps[0].replace('影响历史对象','影响现行行政村名单对象'),f.gaps[1]]})),
 'wrong page':()=>run(card(f,[{...e,pages:[9]}])),
 'nearby names but count mismatch':()=>run(card(f,[{...e,quote:e.quote.replace('3 个','4 个')}])),
 'same count but different village':()=>run(card({...f,conclusions:[{...fact,text:fact.text.replace('丙林村','丙泉村')}]})),
 'same names different source scope':()=>run(card(f,[{...e,quote:e.quote.replace('承雨范围','水源保护范围')}])),
 'issue targets answer':()=>run(card(),v({...issue,target:'finding.answer'})),
 'first gap still cited in answer':()=>run(card({...f,answer:original+'。'})),
 'review raises risk in addition':()=>run(card(),{...v(),issues:['issue','needs field survey'],modelIssues:['issue','needs field survey']}),
 'no source-backed fact':()=>run(card({...f,conclusions:[{...fact,kind:'inference'}]})),
 'review fabricated named quotes':()=>run(card(),v({...issue,problem:issue.problem.replace('丙林村','丙泉村')})),
}
for(const [name,f] of Object.entries(o))test('blocks '+name,()=>a.equal(f(),null))
