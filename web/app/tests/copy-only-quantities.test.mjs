import assert from 'node:assert/strict'
import {test} from 'node:test'
import {preservesCopyOnlyQuantities as keeps} from '../src/copy-only-revision.mjs'
const only=x=>({title:'判断',paragraphs:[x],points:[]})
test('reordering, grouping and full width are acceptable with no new measurement',()=>assert.ok(keeps(only('占地1,200平方米，步行距离30米，坡度5–8%。'),only('步行距离３０米；占地1200平方米；坡度5至8%。'))))
test('new granular figure or year is not copy editing',()=>assert.equal(keeps(only('保留历史面积50亩。'),only('保留历史面积50亩；道路长411米，2021年完成。')),false))
test('numbers cannot be joined to fake an unstated range',()=>assert.equal(keeps(only('一项为5米，另一项为8米。'),only('此项为5–8米。')),false))
test('sign and percent cannot be removed or inverted in a quoted value',()=>{assert.equal(keeps(only('减少-10人'),only('增加10人')),false);assert.equal(keeps(only('10%'),only('10人')),false)})
test('known units cannot change when the number is unchanged',()=>assert.equal(keeps(only('面积5亩'),only('5平方米')),false))
test('financial magnitudes and losses of an existing measurement are rejected',()=>{
 for(const [before,after] of [
  ['项目投入10万元。','项目投入10亿元。'],['本期投入10万元。','本期投入十万元。'],
  ['历史管理面积1071364.64平方米，边界仍待核。','历史管理边界仍待核。'],
  ['合格率100%；完成率88%。','合格率88%；完成率100%。'],
  ['2018年，水质较好；2019年，水质较差。','2018年，水质较差；2019年，水质较好。'],
  ['2018年水质Ⅲ类、轻度富营养；2019年水质Ⅱ类、中营养。','2018年水质Ⅱ类、中营养；2019年水质Ⅲ类、轻度富营养。'],
  ['原示意水面100亩；原示意水面100亩。','原示意水面100亩。'],
  ['不超过5米。','超过5米。'],
 ])assert.equal(keeps(only(before),only(after)),false,before)
})
test('safe formatting and reordering preserve complete numerical claims and allow ordinary copy elsewhere',()=>{
 assert.equal(keeps(only('2018年水质Ⅲ类；2019年水质Ⅱ类。展望另论。'),only('２０１９年水质Ⅱ类；２０１８年水质Ⅲ类。展望见后文。')),true)
})
