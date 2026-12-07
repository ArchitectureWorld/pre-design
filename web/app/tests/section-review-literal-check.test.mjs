import test from 'node:test'
import assert from 'node:assert/strict'
import {clarifyDirectoryGap,literalWhitespaceReviewConflict} from '../src/section-review-literal-check.mjs'
const review=issue=>({decision:'revise',modelDecision:'revise',issues:['审查意见'],modelIssues:['审查意见'],issueDetails:[issue]})
const word='至 南湾湿地', compressed='至南湾湿地'
const issue={target:'finding.conclusions[0]',original:compressed,problem:'原图标注「至 南湾湿地」，请保留方向词与专名间的空格。',evidenceIndexes:[0]}
const evidence=[{kind:'content',quote:'至 南湾湿地\n北入口'}]
const f=text=>({finding:{conclusions:[{kind:'fact',text,evidenceIndexes:[0]}]}})
test('detects a falsely reported joined label without granting a pass',()=>{
 const candidate=f('图中标注：'+word+'，不代表确权。'),verdict=review(issue)
 const before=structuredClone({candidate,verdict,evidence})
 assert.deepEqual(literalWhitespaceReviewConflict(candidate,verdict,evidence),{code:'SECTION_REVIEW_LITERAL_CONFLICT',target:issue.target,evidenceIndex:0})
 assert.deepEqual({candidate,verdict,evidence},before)
})
test('a genuine missing space still needs revision',()=>{
 assert.equal(literalWhitespaceReviewConflict(f('图中标注：'+compressed),review(issue),evidence),null)
})
test('never quarantines missing evidence, different claims, unbound excerpts or mixed decisions',()=>{
 const candidate=f('图中标注：'+word)
 for(const [changed,refs] of [
  [{...issue,problem:'现状不是「南湾水库」，请改地名。'},evidence],
  [issue,[{kind:'official_public',quote:word}]], [issue,[{kind:'content',quote:compressed}]],
  [{...issue,evidenceIndexes:[1]},[...evidence,evidence[0]]],[{...issue,target:'finding.gaps[0]'},evidence],
  [{...issue,problem:'空格应为「至 城北园区」。'},evidence],
 ]) assert.equal(literalWhitespaceReviewConflict(candidate,review(changed),refs),null)
 const mixed=review(issue);mixed.issueDetails.push({...issue,target:'finding.conclusions[1]'})
 assert.equal(literalWhitespaceReviewConflict(candidate,mixed,evidence),null)
})
test('proposes only the explicitly requested directory wording, preserving consequences and next action',()=>{
 const before='早期报告记载的3社区名称的实际对应关系及行政区划名录未核实，影响统计口径；取得名录后核对。'
 const candidate={finding:{answer:'已按原件转述。',gaps:[before],conclusions:[]}}
 const gap={target:'finding.gaps[0]',original:'实际对应关系及行政区划名录未核实',
  problem:'不要暗示未核图件；应改为不指定具体图件，如“3社区名称与行政区划名录的对应关系未取得可核对依据”。'}
 assert.equal(clarifyDirectoryGap(candidate,review(gap))?.after,
 '早期报告记载的3社区名称与行政区划名录的对应关系未取得可核对依据，影响统计口径；取得名录后核对。')
 assert.equal(candidate.finding.gaps[0],before)
 assert.equal(clarifyDirectoryGap(candidate,review({...gap,problem:gap.problem.replace('3社区','4社区')})),null)
 assert.equal(clarifyDirectoryGap({finding:{gaps:[before,before]}},review(gap)),null)
})
