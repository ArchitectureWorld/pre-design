import assert from 'node:assert/strict'
import {test} from 'node:test'
import {preservesCopyOnlyQuantities as keeps} from '../src/copy-only-revision.mjs'
const only=x=>({title:'判断',paragraphs:[x],points:[]})
test('reordering, grouping and full width are acceptable with no new measurement',()=>assert.ok(keeps(only('占地1,200平方米，步行距离30米，坡度5–8%。'),only('步行距离３０米；占地1200平方米；坡度5至8%。'))))
test('new granular figure or year is not copy editing',()=>assert.equal(keeps(only('保留历史面积50亩。'),only('保留历史面积50亩；道路长411米，2021年完成。')),false))
test('numbers cannot be joined to fake an unstated range',()=>assert.equal(keeps(only('一项为5米，另一项为8米。'),only('此项为5–8米。')),false))
test('sign and percent cannot be removed or inverted in a quoted value',()=>{assert.equal(keeps(only('减少-10人'),only('增加10人')),false);assert.equal(keeps(only('10%'),only('10人')),false)})
test('known units cannot change when the number is unchanged',()=>assert.equal(keeps(only('面积5亩'),only('5平方米')),false))
