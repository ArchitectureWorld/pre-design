// Applies only when one publicly usable approved section was wrongly parked.
// This is prompt scaffolding; the canonical draft validator remains mandatory.
export function restoredSectionPrompt(plan){
 const [id]=plan?.ids??[],block=plan?.blocks?.[0],issue=plan?.issues?.[0]
 if(!/^outline-\d{2}-[1-9]\d?$/u.test(id??'')||plan.ids.length!==1||plan.blocks.length!==1||
    plan.headerKeys?.length!==0||plan.issues.length!==1||block.id!==id||block.publication!=='notes-only'||
    block.items?.length!==0||issue.target!==id||issue.field!=='已审成果'||issue.category!=='report-structure')return ''
 const template={blocks:[{id,heading:'面向委托方的简短项目主题',sectionText:'直接写已审判断与不能跨过的条件',sectionEvidenceIndexes:[],
  items:[{id:id+'-item-1',title:'页标题',paragraphs:['用项目对象、关系和决策结果作主语'],points:[],presentation:{layout:'focus',note:'分列本页的要点和适用条件。'},evidenceIndexes:[]}],
  internalNotes:['来源时点及核验责任']}]}
 return '\n本块必须恢复为公开正文。一张有实质判断的页即可，省略 publication，也省略 missingData。items 必须是页面对象数组，不能用字符串，不能把整个页脚本塞进字符串。标题和正文不写登记名称、回归编号、委托要求、读取资料或交代制作流程；用已审结论写清项目关系与行动条件。不要扩写未审事实。证据数组填给定研究卡支持该句的原编号，不能照抄示例空数组。每个公开页面必须填写 presentation 对象，包含布局 layout 和面向版面的呈现说明 note；正文与图表说明不得混写。无可靠可比数据时可用示例中的 focus 版式。有真实需对照的证据才使用表或图；不把有限资料用多张重复页凑数。下面只示范返回字段和 ID，替换示例文字，不额外输出字段。形状：'+JSON.stringify(template)
}
