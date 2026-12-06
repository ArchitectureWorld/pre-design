import assert from 'node:assert/strict'

const text=value=>typeof value==='string'&&value.trim().length>0
const chapter=id=>typeof id==='string'&&/^(0[1-9]|1[01])$/.test(id)
const unique=values=>new Set(values).size===values.length
const outcomes=['delivery','research-delivery','business-hold','awaiting-decision']

export function scenarioChoice(book,runId,code){
  assert(book?.runId===runId,'授权文件对应其他批次')
  const value=book.scenarios?.[code]
  assert(value&&text(value.sourceBoundary),code+' 缺少本轮原件边界和选择')
  const deliverable=value.deliverable??'presentation'
  assert(['presentation','section-research'].includes(deliverable),'成果类型须指定 presentation 或 section-research')
  assert(Array.isArray(value.expected)&&value.expected.length&&value.expected.every(v=>outcomes.includes(v))&&unique(value.expected),'必须声明本场景预期分支')
  assert(value.flow==='recommended'||(Array.isArray(value.flow)&&value.flow.length&&value.flow.every(chapter)&&unique(value.flow)),'请明确采用推荐顺序或指定章节')
  assert(value.confirmOutline===undefined||typeof value.confirmOutline==='boolean','confirmOutline 必须是布尔值')
  const authorization=value.authorization??{kind:'scenario-test',source:'本批场景测试选择文件'}
  assert(['scenario-test','user-instruction'].includes(authorization.kind)&&text(authorization.source),'须保留测试选择或用户指示的出处')
  const taskChoices=value.taskChoices??[],deferQuestions=value.deferQuestions??[]
  const requiredToolReceipts=value.requiredToolReceipts??[]
  assert(Array.isArray(requiredToolReceipts)&&requiredToolReceipts.every(tool=>tool==='preplanning_calculate')&&unique(requiredToolReceipts),'要求核验的实际工具未登记或重复')
  assert(Array.isArray(taskChoices)&&taskChoices.every(t=>chapter(t.chapterId)&&Number.isInteger(t.index)&&t.index>=0&&t.index<12&&
    text(t.expectedText)&&['adopt','defer','restore'].includes(t.action)&&(!Object.hasOwn(t,'text')||(t.action==='adopt'&&text(t.text)&&t.text.length<=1600))),'任务选择缺少原文、位置或有效操作')
  assert(unique(taskChoices.map(t=>t.chapterId+'/'+t.index)),'任务选择重复')
  assert(Array.isArray(deferQuestions)&&deferQuestions.every(q=>text(q.questionId)&&text(q.prompt)&&text(q.reason))&&unique(deferQuestions.map(q=>q.questionId)),'暂缓问题须逐项指明原文、ID和理由')
  return {sourceBoundary:value.sourceBoundary,expected:value.expected,flow:value.flow,taskChoices,deferQuestions,confirmOutline:value.confirmOutline===true,authorization,requiredToolReceipts,deliverable}
}

export function selectedFlow(outline,choice){
  const flow=choice.flow==='recommended'?outline.flow:choice.flow
  assert(flow.every(id=>outline.draft.chapters.some(chapter=>chapter.id===id)),'所选章节不在本轮目录')
  return [...flow]
}

export function verifyTaskSelection(outline,selection){
  const row=outline.planning?.entries?.[selection.chapterId]?.[selection.index]
  assert(row?.text===selection.expectedText,'任务位置或原建议已变化，请核对选择文件')
}

export function questionActions(outline,choice){
  const questions=outline.draft.questions.filter(q=>q.blocking&&q.chapterIds.some(id=>outline.flow.includes(id)))
  const requested=choice.deferQuestions??[]
  for(const q of requested){
    assert(questions.some(item=>item.id===q.questionId&&item.prompt===q.prompt),'暂缓问题不属于当前版本的已选章节或问题原文已变')
  }
  for(const waiver of outline.waivers??[]){
    if(questions.some(q=>q.id===waiver.questionId)){
      assert(requested.some(item=>item.questionId===waiver.questionId&&item.prompt===waiver.prompt&&item.reason===waiver.reason),
        '已有问题暂缓与本批明确授权不一致')
    }
  }
  const pending=questions.filter(q=>!requested.some(item=>item.questionId===q.id))
  const deferred=requested.filter(q=>!outline.waivers?.some(w=>w.questionId===q.questionId))
  const evidenceGap=q=>q.intent==='evidence'||(!q.intent&&q.conditionId&&outline.draft.conditions?.some(c=>c.id===q.conditionId&&['missing','conflicting','unverified'].includes(c.status)))
  return {deferred,pending,outcome:pending.length?(pending.every(evidenceGap)?'business-hold':'awaiting-decision'):null}
}
