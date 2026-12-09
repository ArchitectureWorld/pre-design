import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recoverArchivedCopy} from './field-archive-copy.mjs'
const previous='背景文件于2024年5月编制完成。'
const plan={source:{text:previous,scope:'权属尚未确认。',unchanged:'原件原貌存档'},edits:[
 {slot:'s1',path:['text'],previous},{slot:'s2',path:['scope'],previous:'权属尚未确认。'}
]}
const op=(s,t)=>JSON.stringify({edits:[{slot:'s1',value:s},{slot:'s2',value:t}]})
test('remove repeated attribution year and production-only tail, retain historical qualification and scope condition',()=>{
 const raw=op('管理背景为2024年5月编制完成的文件；上述均为2024年编制的历史记载。策划依据限定于本项目四份初始原件，区分材料事实、可行方向与未验证条件，不沿用旧稿或其他项目成果。','权属尚未确认，以用地确权或批复原件为准。')
 assert.deepEqual(JSON.parse(recoverArchivedCopy(plan,raw)),{text:'管理背景为2024年5月编制完成的文件；上述为编制时的历史记载。',scope:'权属尚未确认，以正式用地确权文件或批复文件为准。',unchanged:'原件原貌存档'})
})
test('reject different dates, magnitude changes, new fields or unrelated source originals',()=>{
 for(const x of [
    op('管理背景文件于2024年5月编完；上述均为2025年编制的历史记载。','以用地确权或批复原件为前提。'),
    op('管理背景文件于2024年5月编完，维护预算100万元。','以用地确权或批复原件为前提。'),
    op('档案馆保存1962年原件。','其他项目原件。'),
    JSON.stringify({edits:[{slot:'s1',value:'2024年5月完成。'},{slot:'s2',value:'正式文件'},{slot:'s3',value:'不能改'}]})])
    assert.throws(()=>recoverArchivedCopy(plan,x))
})
test('does not replace or remove a substantive requirement to inspect physical originals',()=>{
 const x=op('背景文件于2024年5月编制完成，办理时须验收批复原件。','权属尚未确认。')
 assert.throws(()=>recoverArchivedCopy(plan,x))
})
