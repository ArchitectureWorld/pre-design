import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const source=readFileSync(process.env.SECTION_PROMPT_SOURCE??new URL('../src/section-agents.mjs',import.meta.url),'utf8')
const fn=source.slice(source.indexOf('export function sectionPrompt('),source.indexOf("const revision=context.previousCandidate"))
const [review,research]=fn.split(' const directions=')
const rule=(name)=>source.match(new RegExp("^const "+name+"='([^'\\n]+)'$",'m'))?.[1]??''

test('研究提示将内部编写分工留在大纲，同时保留真实来源和具体待核行动',()=>{
 assert.match(research,/\+readerEvidenceScope\+/)
 const instruction=rule('readerEvidenceScope')
 assert.match(instruction,/章间交接.*大纲或内部备注/)
 assert.match(instruction,/真实引用.*条款.*保留/)
 assert.match(instruction,/待核对象.*影响.*核查动作/)
 assert.match(research,/\+gapEvidenceBoundary\+/)
})
test('独立审核提示以同一规则区分真实冲突与内部制作语，按每个字段独立绑定',()=>{
 assert.match(review,/\+readerEvidenceScope\+/)
 assert.match(review,/\+fieldReviewBinding\+/)
 const binding=rule('fieldReviewBinding')
 assert.match(binding,/每个受影响字段.*各列一条/)
 assert.match(binding,/finding\.answer.*finding\.conclusions.*finding\.gaps/)
 assert.match(binding,/original.*逐字.*唯一定位/)
 assert.match(binding,/problem.*不能.*代替/)
 assert.match(review,/若实际写入主张，照常核查原文/)
 assert.match(review,/凭现有资料无法得出本节要求的答案时，用 blocked/)
 assert.match(review,/通过时 issues 为空/)
})
