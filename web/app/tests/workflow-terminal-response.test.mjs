import assert from 'node:assert/strict'
import test from 'node:test'
import {workflowTerminalResponse} from '../../worker/runtime.mjs'

const intro = '我会按 professional-research 和 report-script 编写研究卡与逐页脚本。'
const terminal = '{"reportTitle":"公共服务设施阶段稿","researchFindings":[],"blocks":[]}'
const text = value => ({type:'text', text:value})
const reasoning = {type:'reasoning', thinking:'模型的独立推理块'}

function turn(blocks, {ending = 'completed', response} = {}) {
  return {
    finalResponse: response ?? blocks.filter(block => block.type === 'text').map(block => block.text).join(''),
    events: [
      {type:'assistant/message', data:{message:{content:blocks}}},
      {type:'turn/end', data:{reason:{kind:ending}}},
    ],
  }
}

test('阶段稿从正常完成的模型回复中读取独立末块，忽略中间的推理块', () => {
  assert.equal(workflowTerminalResponse(turn([text(intro), reasoning, text(terminal)])), terminal)
  assert.equal(workflowTerminalResponse(turn([text(intro), text(terminal)])), terminal)
  assert.equal(workflowTerminalResponse(turn([reasoning, text(terminal)])), terminal)
  assert.equal(workflowTerminalResponse(turn([text('我会按「专业研究」和『汇报脚本』编写研究卡。'), reasoning, text(terminal)])), terminal)
})

test('候选冲突、工具消息、错误终态和截断响应继续由原有校验拒绝', () => {
  const cases = [
    turn([text('{"other":true}'), reasoning, text(terminal)]),
    turn([text(intro), {type:'tool-call'}, text(terminal)]),
    turn([text(intro), reasoning, text(terminal)], {ending:'error'}),
    turn([text(intro), reasoning, text(terminal.slice(0, -1))]),
    turn([text(intro), reasoning, text(terminal)], {response:'不匹配的模型回执'}),
  ]
  for (const value of cases) assert.equal(workflowTerminalResponse(value), value.finalResponse)
})

test('完成的单一文本块允许短说明后跟唯一一块显式 JSON 围栏',()=>{
 const fenced='```json\n'+terminal+'\n```'
 const live=turn([reasoning,text(intro+'\n\n'+fenced)])
 assert.equal(workflowTerminalResponse(live),terminal)
 assert.equal(workflowTerminalResponse(turn([text(intro),text(fenced)])),terminal)
 for(const invalid of [
  intro+'\n'+fenced+'\n还有未完成的内容。',
  fenced+'\n'+fenced,
  '{"other":true}\n'+fenced,
  intro+'\n'+'```json\n'+terminal.slice(0,-1)+'\n```',
 ]){
  assert.equal(workflowTerminalResponse(turn([text(invalid)])),invalid)
 }
})

test('已完成回复的短开场与唯一裸 JSON 尾块可校验，多个或残缺对象被拒绝',()=>{
 const prefix='研究已完成，externalSources.quote 已核对。'
 assert.equal(workflowTerminalResponse(turn([reasoning,text(prefix+'\n\n'+terminal)])),terminal)
 for(const value of [
  prefix+'\n'+terminal+'\n还有说明',prefix+'\n'+terminal+'\n'+terminal,
  prefix+'\n'+terminal.slice(0,-1),'示例 {} \n'+terminal,
 ]){
  assert.equal(workflowTerminalResponse(turn([text(value)])),value)
 }
})

test('模型说明含机构并列斜线时仍接收唯一的完整 JSON 围栏',()=>{
 const response='来源已核对（住房城乡建设局/市风貌办），共两幅实景。\n\n'+String.fromCharCode(96).repeat(3)+'json\n'+terminal+'\n'+String.fromCharCode(96).repeat(3)
 assert.equal(workflowTerminalResponse(turn([reasoning,text(response)])),terminal)
})
test('显式围栏后的来源核对说明不进入候选，附加结构继续拒绝',()=>{
 const fenced='\x60\x60\x60json\n'+terminal+'\n\x60\x60\x60'
 const recap='\n\n---\n\n## 校验说明\n已读取[来源页面](https://example.gov.cn/page)。'
 assert.equal(workflowTerminalResponse(turn([text(intro+'\n'+fenced+recap)])),terminal)
 for(const tail of [recap+'\n{"other":true}',recap+'\n[{"other":true}]']){
  const reply=fenced+tail
  assert.equal(workflowTerminalResponse(turn([text(reply)])),reply)
 }
})

test('英文破折号说明之后的完整结构仍按正式契约校验',()=>{
 const prefix="The first page is incomplete — only verified originals were kept."
 assert.equal(workflowTerminalResponse(turn([text(prefix+'\n\n'+terminal)])),terminal)
})

test('允许短说明中的排版符号，同时拒绝夹带标记或第二候选',()=>{
 const prefix='以下为最终成果（研究卡 + 图文 + 案例来源）。'
 const response=prefix+'\n\n'+terminal
 assert.equal(workflowTerminalResponse(turn([text(response)])),terminal)
 for(const intro of [prefix+' [example]',prefix+' <a>',prefix+' {example}',prefix+' '+String.fromCharCode(96)]){
  const invalid=intro+'\n\n'+terminal
  assert.equal(workflowTerminalResponse(turn([text(invalid)])),invalid)
 }
})
