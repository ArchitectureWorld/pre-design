import assert from 'node:assert/strict'
import test from 'node:test'
import {publicCopyIssue} from '../src/workflow-public-copy.mjs'

test('real conditions on use, construction, operation and access stay in client copy without weakening evidence',()=>{
 for(const text of [
  '后续利用方向应以水质维持和污染截流为前提。',
  '已有部分设施完成整治；但污染压力仍在，后续利用方向应以水质维持和污染截流为前提。',
  '后续开放宜以消防疏散通畅和无障碍连续为前提。',
  '后续项目实施须以安全通行为基本前提。',
  '后续运营应当以应急供电和污水处理稳定为运营前提。'
 ])assert.equal(publicCopyIssue(text),null,text)
})
test('timing-based instructions, thin provenance, and work phrased as conditions remain rejected',()=>{
 for(const text of [
  '下一步应以水质维持和污染截流为前提。',
  '后续利用方向应以进一步调研为前提。',
  '后续利用方向应以补充证明材料为前提。',
  '后续建设应以控制投资为前提并对照两份资料。',
  '后续运营应以水质维持和污染截流为前提。下一步请安排现场核查。',
  '后续运营应以水质维持和污染截流为前提。会议安排另行落实。',
  '后续建设应以排水达标为前提；该结论来自原件。',
  '后续还应继续深化布局安排。',
  '后续利用方向应以水质维持和污染截流为前提，后续需安排新的评议。'
 ])assert.ok(publicCopyIssue(text),text)
})
