import test from 'node:test'
import assert from 'node:assert/strict'
import {OPENING_COPY_VERSION,reportCoverSubtitle} from '../src/workflow-opening-copy.mjs'

const current=(subtitle,scopeNote)=>reportCoverSubtitle({subtitle,scopeNote,version:OPENING_COPY_VERSION})

test('cover drops standalone or parenthetical production-source labels',()=>{
 assert.equal(current('场地本底与管控条件（依据限定为本项目四份初始资料）','阶段成果 · 13 项已审'), '场地本底与管控条件｜阶段成果 · 13 项已审')
 assert.equal(current('岸线公共服务(素材来源：本轮上传材料)'), '岸线公共服务')
 assert.equal(current('编制依据：本次提供的三份文件','阶段成果'), '阶段成果')
})
test('cover keeps substantive constraints even near production wording',()=>{
 for(const subtitle of ['库岸利用方向（需维持防洪功能）','轨道枢纽（施工范围限定为既有站房）','地块边界（依据限定为本项目四份初始资料，不代表用地红线已核定）','依法核定的水源保护范围（2024年批复）']){
  assert.equal(current(subtitle),subtitle)
 }
})
test('a new rule does not alter historical openings or their stage status',()=>{
 const subtitle='场地本底与管控条件（依据限定为本项目四份初始资料）'
 assert.equal(reportCoverSubtitle({subtitle,scopeNote:'阶段成果',version:undefined}),subtitle+'｜阶段成果')
 assert.equal(current(undefined,'阶段成果'),'阶段成果')
})
