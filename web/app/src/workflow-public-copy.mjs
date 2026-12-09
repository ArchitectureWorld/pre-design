const internalRequest=/(?:^|[。！\n])\s*(?:请问|请(?:您)?(?:提供|补充|确认|选择)|您(?:是否|希望))|(?:^|[。；\n])\s*(?:原文线索|额外假设|成立条件|推翻条件|反证标准|最小核验(?:动作)?|表单字段|本轮用户补充)\s*[：:]/u

const producerOnly=/^(?:[\s>•*-]*)(?:任务指令|分析提纲|写稿要求|制作说明|排版要求|配图要求|生图提示词|AI绘图提示词|内部讨论|设计备注|演讲备注|汇报脚本指令)(?:\s*[：:]|\s*[。！？]?\s*$)|(?:^|[。；\n])\s*(?:请|需要|下一步(?:要|请))\s*(?:在(?:本页|左栏|右栏|页脚|PPT)|把(?:这页|这段|这些文字)|用(?:PPT|图片生成模型|AI生成))[^。；\n]{0,32}(?:添加|插入|替换|配图|排版|呈现|改成|生成|缩短)/imu
// Workflow acceptance and deck-production notes are distinct from a site's
// engineering acceptance conditions or an honest simulation disclaimer.
const producerRationale=/(?:流程验收|平台验收|功能验收|测试(?:生成|导出|出图)(?:的)?链路)(?:性质|目的|编写|撰写|制作|测试|用例)|(?:验证|测试)(?:本次|本轮|平台|系统)?(?:出图效果|汇报流程|导出流程|写稿链路|排版效果)|(?:见|详见|参见|移入|留在|放入|仅列于|在)(?:范围|内部|演讲|制作|排版|编辑|设计)备注(?:中|内|说明|记录|标注|保留|另列|[。；，、！]|$)/u
const producerOnlyIssue={
 category:'制作者口吻',
 direction:'把工作指令、提纲、制作说明、内部讨论或设计备注留到内部；公开正文只写已有支持的事实、分析判断、策略和实质约束，未核实的事实保持未知。',
}

// A timing word and recommendation do not, by themselves, make a
// substantive project operating condition an internal research instruction.
const physicalCondition=/^后续(?:利用方向|开发利用|项目实施|分期实施|建设|运行|运营|开放|改造|布局|施工|利用)(?:应当|应|须|需|宜)以([^。！？；，、\n]{4,85})为(?:必要|实施|建设|运营|基本)?前提(?:[。！？；\n]|$)/u
const workingCondition=/调查|调研|查证|查验|查阅|核查|核对|核验|复核|核实|论证|踏勘|补证|取证|搜集|收集|资料|材料|台账|附件|文件|会议|讨论|排程|安排|备忘|提供|提报|问询|请示/u
const futureWorkDirective={
 test(text){
  for(const m of text.matchAll(/(?:后续|下一步|下一轮).{0,5}(?:需|应|宜|请)/gu)){
   const condition=physicalCondition.exec(text.slice(m.index))
   if(!condition||workingCondition.test(condition[1]))return true
  }
  return false
 },
}

const editorialRules=[
 {
  category:'会议共识',
  direction:'把讨论过程、会中安排和未落实的意见放入内部备注。已有依据的取舍直接写成项目判断。',
  patterns:[/(?:会议|会上|会中|会后|会商|碰头会|座谈会)(?:纪要|议程|议题|结论|反馈|形成|决定|要求|提出|明确|安排)|(?:会后|讨论后|商议后).{0,12}(?:安排|确认|再议)|(?:达成|形成)(?:了)?(?:初步|阶段性|以下|一致)?共识|发言要点|(?:进入|开展|安排|再做|继续|需要双方|拟请).{0,8}(?:集体讨论|双方讨论|双方沟通|进一步沟通|内部讨论)/u],
 },
 {
  category:'委托方操作',
  direction:'去掉给读者的选题或用稿说明，明确项目选项、适用对象及成立条件。',
  patterns:[/(?:委托方|业主方|甲方|使用者|读者)(?:可以|可用|可先|可据此|可按|请).{0,28}(?:对照|选择|查看|指认|验证|比较|安排|确认)|(?:请|建议)(?:委托方|甲方|用户).{0,12}(?:选择|确认|提供|核对)|(?:用于|供)(?:甲方|委托方|决策者|用户).{0,16}(?:判断|比较|继续研究|选择|确认)/u],
 },
 {
  category:'汇报说明',
  direction:'用项目对象、比较结论或实质限制命名并叙述页面。页序、内部框架、验收标签和图文说明留在内部。',
  patterns:[
   /(?:本页|此页|下页|前页|本节|此节)(?:为|是|将|用于|主要|先|仅|展示|呈现|列出|包含|说明|比较|安排|包括)|(?:本套|本轮|本次|本阶段)(?:成果|交付|汇报|文稿|PPT|稿件)(?:供|为|用于|回答|包括|含|仅|先|将|呈现|安排|取得|的)|(?:本轮|本次|本阶段)委托.{0,18}(?:安排|供|取得|确定调查|梳理|复查|核查材料)|(?:本轮|本次)(?:研究|调查)(?:限于|的地理尺度|目的|任务|涵盖)|委托方(?:本轮|本次|本阶段)取得的成果/u,
   /(?:构成|形成|作为)(?:本轮|本次|本阶段)(?:输出|成果|汇报|稿件)|^(?:条件性结论|资料边界)(?:与|及).*(?:核查|核对)(?:顺序|清单|图件)$|^(?:每侧|各侧|各项)条件对应的(?:核对|核查|确认)图件$/u,
   /(?:交付内容|验收口径|测试阶段|合成实例|合成案例|实案回放|汇报目的)[：:\s]|(?:是|为|位于).{0,8}(?:合成(?:案例|实例)|测试场景)(?:[。，；;：:]|设定|$)|^(?:本轮|本次|本阶段)?(?:成果范围|汇报提纲|交付清单|本节结论|本页要点)$/u,
  ],
 },
 {
  category:'资料解释',
  direction:'陈述证据能够支持的项目事实和专业判断。来源、图件说明、读图过程及待补记录进内部备注。对方案有约束的适用条件留在公开正文。',
  patterns:[
   /(?:新增|补齐|补充)(?:的)?(?:证据|依据|资料|记录).{0,16}(?:会|能|可以|决定|可改变).{0,11}(?:判断|决定|方向|结论|决策|取舍)|(?:哪些|哪项|何种)(?:新增)?(?:证据|依据|资料|记录).{0,14}(?:判断|取舍|结论|决定|决策)|(?:调查|核查|核对|补证)(?:排序|顺序).{0,22}(?:资料|依据|影响|取舍)|(?:资料|材料|图件|附件|原件)(?:信息|状态|条件|证据|证据状态)?(?:汇总|核对|待办|补齐|分级|覆盖情况)(?:表|清单|序列|状态)?$|资料引用/iu,
   /资料来源|连线依据|阅读限制|读图说明|图面精度|(?:合成|内部)(?:核对单|勘验单|调查单|登记表)|(?:权属|判断|资料|证据)(?:依据)?(?:及|与|和)?置信度/iu,
   /内部备注|疑问|参考文献|(?:原图|图件|附件|扫描件|原件|底稿|证据|附图)(?:中|上|仅|可|主要|原|的?元数据|保留|记录|标注|显示|反映|记载|为|只|来自|印有|所示|位置关系)/iu,
   /(?:公告|材料|资料)(?:中|所载|所报|所列|载明|记载|载有|显示|指出|提到)|(?:本报告|本稿)(?:所述|仅|依据|使用)|(?:根据|依据|据|引自|见|来源(?:为|于|[：:]))\s*(?:已读|引用|上传|随附|项目)?(?:原图|原件|图件|公告|附图|资料|材料|用户|文字转述|人工说明)|\b(?:JPEG|PNG|DWG)\b|像素/iu,
   /文件名|文件编号|读图|回放时点|人工转述/iu,
   /^(?:现有|资料|引用|连线|证据|原文|判断|核对)依据$|(?:尚无|尚未取得).{0,24}(?:证明|台账|核对记录)(?:[。，；：:]|$)/u,
   /(?:出图|成图|制图|收图)时.{0,10}(?:未|尚未)(?:踏勘|勘测|核实|复核|调查|确认)|(?:缺少|缺失|缺乏|缺).{0,12}(?:资料|原件|底稿|图件|证据)(?:[。，、；，：:]|$)/u,
   /现场核查判据|待补项|(?:参考|资料|证据)\s*\[\d+\]|https?:\/\//iu,
   /(?:原文依据|原文摘录|各有出处|现状出处|资料口径说明)|^(?:原件位置|所需依据|还缺的依据|改变判断所需证据|用于判断|来源口径|资料提取字段)$/u,
   /^(?:台账|备忘|校方台账|委托材料).{0,14}(?:用于识别|提供了?|分别提供|记下了?|各有出处)/u,
  ],
 },
 {
  category:'调研安排',
  direction:'把调查、取证、核对、讨论和排程放入内部备注。正文给出已有事实、项目优先项、备选方案或实际实施前提。',
  patterns:[
   /(?:下一轮|下一步|随后|接下来).{0,12}(?:研究|调研|查证|取证|现场核查|核对|踏勘)|(?:提供了?|作为|作为后续).{0,18}(?:研究|核对|查证)线索|为研究.{0,60}提供了?线索|研究范围.{0,24}待(?:划定|确定|落实|明确|划分)|建议.{0,16}(?:组织研究|并行研究|继续研究|课题并列|安排课题|列入调查)/u,
   /(?:列为|作为|列入|进入)(?:优先|优先的|后续|首要|重点|本轮|待办)?(?:调查|调研|核查|补证|进一步论证)(?:对象|方向|事项|内容|范围|环节|清单|工作|名单|[:：。；，；]|$)|(?:优先|先行)(?:调查|调研|补证|核查)(?:对象|方向|计划|方式|安排|工作|范围|[：:。；，]|$)|(?:用于|开展|安排|提出|继续)(?:后续|下一阶段|本轮|下一轮|补充|进一步)?(?:资源调查|需求调研|桌面研究|内部研究|材料收集|现场取证|具体事项核查)|(?:资源调查|权属调查|材料收集|资料核查|研究任务|取证|现场复核)(?:优先表|重点与先后次序|排程|安排表|待办表|工作清单|任务清单|记录模板)|(?:是否|能否).{0,12}(?:确认|补充|提供)(?:原件|图件|材料|证明|文件|报告|记录)/u,
   // A limit on inference is a public finding, not a research instruction.
   /后续判断宜|(?:建议|宜|应当|应)先(?:向|核实|验证|核验|厘清|补充|收集|讨论|确认|调查|了解|对照)/u,
   futureWorkDirective, /(?:待|需)(?:由委托方|向用户|用户确认|补充资料)|需(?:核实|核对|确认).{0,28}(?:是否|资料|原件|现场)/u,
   /^(?:待|尚需)(?:核实|核对|查证|考证|确认)(?:事项|清单|任务)?(?:[：:\s]|$)/u,
   /(?:提交|填报|登记|补报)记录(?:对应|记录)(?:实际|送交|报送|提交|申报).{0,10}(?:版本|内容|时间)|^[\p{L}]{2,18}(?:核对点|核查点|核对清单)$/u,
   /(?:核查|核对)先.{0,12}再.{0,18}(?:最后|最终)|^(?:[一二三四五六七八九十0-9]+步)?(?:核查|核对)(?:顺序|流程|与其回答的问题)$/u,
   /^(?:对应|待做|拟做|内部)(?:调查|核对|核实|补证|取证)(?:[：:\s]|$)|(?:[，。；]\s*|^(?:[A-Z0-9]{1,3}[、.\s]*)?)核对(?:权利人|权属资料|权属登记|管理单位陈述|核对单|登记依据|登记[，。、；]|经营使用者)|(?:并|且|分别|逐栋|逐户)核对(?:权利人|权属资料|权属登记|管理单位陈述)|(?:逐栋|逐户)权属核对结果/u,
   /点击.{0,24}(?:查看|查阅|打开)|^(?:逐户核对字段|核对事项|可安排的下一步|现场核对点|复核步骤|计数记录栏)$/u,
   /(?:逐户|逐栋|逐笔).{0,10}(?:调查表|核对表|核对栏|补证清单)|第[1-9一二三四五六七八九十]+章反馈后的修订栏|(?:哪些|何种)(?:变化|条件)(?:会|能).{0,10}改变(?:原有|当前|保留事项的)?(?:取舍|安排|判断)/u,
  ],
 },
 {
  category:'空泛工作',
  direction:'说明具体对象、影响和取舍，具备实质内容时再写入公开页。',
  patterns:[/^(?:(?:应当|建议|需|宜|要)?(?:进一步|持续|有序|切实|扎实)?(?:明确|深化|完善|优化|推进|加强|统筹)(?:相关(?:工作|条件)|后续(?:安排|工作)|各项工作)|统筹协调[，、\s]*分步推进|结合实际情况[，、\s]*(?:综合研判|稳步推进|继续推进))[\s。！？!?；;]*$/u],
 },
]

// Platform filing roles describe inputs, not the project. Keep this separate from
// generic editorial strictness so all public surfaces share the same red line.
const inputRole = /场景概念|现状航拍|原件/u
const inputRoleIssue = {
 category:'汇报用语',
 direction:'用具体空间、活动、关系或提案命名。不要把素材角色、检索方式与文件状态写到汇报内。拟议画面用“构想”或“示意”，已核实画面写其地点与视角；内部出处及依法或按许可要求的署名另行保留。',
}
const bareGraphicRole = /^(?:场景概念|(?:查看|详?见)?原件(?:图|影像)?)[。！\s]*$/u
const sourceFileLabel = /^(?:原件(?:路径|地址)?|文件路径)\s*[:：]\s*(?:(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/).+|.+\.(?:pdf|jpe?g|png|dwg|dxf|tiff?|svg))$/iu
const explicitCredit = /©|署名|摄影[：:]|版权所有|许可协议|\bCC\s+(?:BY|0)\b/iu

/**
 * Defensive visual projection for older approved decks. Never alters the
 * underlying card, evidence/copyright ledger, page IDs, or image asset.
 * No semantic fallback is invented for a technical-only caption; the renderer
 * can use its verified subject, or intentionally leave that label blank.
 */
export function publicSurfaceText(text,{field='copy',imageKind}={}){
 if(typeof text!=='string'||!inputRole.test(text))return text
 const raw=text.trim()
 const isMedia=field==='caption'||field==='alt'
 if(isMedia&&!explicitCredit.test(raw)&&(bareGraphicRole.test(raw)||sourceFileLabel.test(raw)))return ''
 if(raw==='场景概念')return '项目构想'
 if(raw==='原件')return isMedia?'':'原始记录'
 return raw
  .replace(/[（(]\s*(?:(?:申请人|用户|业主|项目方|上传|现场)(?:提供的?)?\s*)?原件(?:影像|图|照片)?\s*[）)]/gu,'')
  .replace(/场景概念/g,'构想')
  .replace(/现状航拍/g,imageKind==='proposal'?'方案鸟瞰示意':'现状鸟瞰')
  .replace(/^原件(?:没有|未)显示/u,'尚无法确认')
  .replace(/^原件(?:显示|记载|载明)[，：:\s]*/u,'')
  .replace(/((?:产权证书|批复|许可证|协议|合同|证明))原件/gu,'$1正式原本')
  .replace(/原件/g,'原始记录')
}

function mapPublicList(values,map){return Array.isArray(values)?values.map(map):values}
function publicFields(row,keys,options){
 const next={...row}
 for(const key of keys)if(typeof row[key]==='string')next[key]=publicSurfaceText(row[key],options)
 return next
}

function publicTextBlock(block){
 const projected=publicFields(block,['text'])
 if(projected.text===block.text||!Array.isArray(block.spans))return projected
 const oldChars=Array.from(block.text)
 const text=projected.text
 let previousEnd=0
 projected.spans=block.spans.flatMap(span=>{
  const quote=span?.quote
  if(!quote||oldChars.slice(span.start,span.end).join('')!==quote||inputRole.test(quote))return []
  const match=text.indexOf(quote)
  if(match<0||text.indexOf(quote,match+1)>=0)return []
  const start=Array.from(text.slice(0,match)).length
  const end=start+Array.from(quote).length
  if(start<previousEnd)return []
  previousEnd=end
  return [{...span,start,end}]
 })
 return projected
}

function publicMedia(media,kind,title){
 const next=publicFields(media,['caption','description','textAnchor'],{field:'caption',imageKind:kind})
 if(next.caption===''&&media.captionStatus==='absent'&&!next.description?.trim())next.description=kind==='proposal'?'拟议示意图':'图像'
 if(media.caption&&next.caption===''){
  next.caption=Array.from(next.textAnchor||next.description||title||'').slice(0,48).join('')
  if(!next.caption)next.caption=kind==='proposal'?'拟议空间示意':'场地图像'
 }
 return next
}

export function projectPublicVisualPage(page){
 const {item,internalNotes,...pageFields}=page
 const view=publicFields(pageFields,['chapterTitle','sectionTitle','displayTitle'])
 if(!item)return view
 const {presentation,internalNotes:_notes,...itemFields}=item
 const projected=publicFields(itemFields,['title'])
 const title=projected.title||view.displayTitle||view.sectionTitle
 if(presentation){
  const {note,...publicPresentation}=presentation
  projected.presentation=publicFields(publicPresentation,['visualAnchor'])
 }
 for(const key of ['paragraphs','points'])if(key in item)projected[key]=mapPublicList(item[key],line=>publicSurfaceText(line))
 if(item.textBlocks)projected.textBlocks=mapPublicList(item.textBlocks,publicTextBlock)
 if(item.figure)projected.figure=publicMedia(item.figure,'record',title)
 if(item.figures)projected.figures=mapPublicList(item.figures,img=>publicMedia(img,'record',title))
 if(item.illustration)projected.illustration=publicMedia(item.illustration,'proposal',title)
 if(item.illustrations)projected.illustrations=mapPublicList(item.illustrations,img=>publicMedia(img,'proposal',title))
 if(item.table)projected.table={
  ...item.table,columns:mapPublicList(item.table.columns,value=>publicSurfaceText(value)),
  rows:mapPublicList(item.table.rows,row=>mapPublicList(row,value=>publicSurfaceText(value))),
 }
 if(item.chart)projected.chart={
  ...publicFields(item.chart,['title','unit']),categories:mapPublicList(item.chart.categories,value=>publicSurfaceText(value)),
  series:mapPublicList(item.chart.series,row=>publicFields(row,['name'])),
 }
 if(item.timeline)projected.timeline={
  ...publicFields(item.timeline,['title']),events:mapPublicList(item.timeline.events,row=>publicFields(row,['label','description'])),
 }
 if(item.diagram)projected.diagram={
  ...publicFields(item.diagram,['title']),nodes:mapPublicList(item.diagram.nodes,row=>publicFields(row,['label'])),
  edges:mapPublicList(item.diagram.edges,row=>publicFields(row,['label'])),
 }
 return {...view,item:projected}
}

const requestIssue={
 category:'内部问询',
 direction:'把向用户提问、征询选择或索取资料的内容放入内部备注。公开页以项目事实和建议为主。',
}

// Reject an agenda label, not substantive questions or honest concept qualifiers.
const draftingAgendaHeading=/^本(?:次|轮|阶段)(?:策划|设计|研究|汇报)(?:工作)?(?:要|需(?:要)?|拟)(?:回答|解决|讨论)的(?:[一二三四五六七八九十两几0-9]+(?:个|项|类)|主要|核心|重点)?(?:问题|议题|事项)$/u
export const isDraftingAgendaHeading=value=>typeof value==='string'&&draftingAgendaHeading.test(value.trim())
const testBriefHeading=/^(?:合成|模拟|演示)(?:测试|验收)(?:委托|任务|用例)(?:的)?(?:由来|背景|目的|要求)(?:[与和及、](?:业主|委托方|编制|编写|测试)?(?:要求|说明|目的))?$/u
/** Findings from the editorial check are fed into the existing model revision. */
export function publicCopyIssue(text,{strict=true,transition=false,heading=false}={}){
 if(typeof text!=='string'||!text.trim())return null
 if(internalRequest.test(text)||!transition&&(strict?/[？?]/u.test(text):/[？?]\s*$/u.test(text)))return requestIssue
 if(inputRole.test(text))return inputRoleIssue
 if(producerOnly.test(text)||producerRationale.test(text))return producerOnlyIssue
 if(!strict)return null
 const value=text.trim()
 const outlineLabel=heading&&!transition&&(isDraftingAgendaHeading(value)||testBriefHeading.test(value))
 const matched=editorialRules.find(rule=>outlineLabel&&rule.category==='汇报说明'||rule.patterns.some(pattern=>pattern.test(value)))
 return matched?{category:matched.category,direction:matched.direction}:null
}

// Eligibility for archive replay after the specific future-work false-positive fix.
export function hadFutureConditionFalsePositive(text){
 return typeof text==='string'&&/(?:后续|下一步|下一轮).{0,5}(?:需|应|宜|请)/u.test(text)&&
  !futureWorkDirective.test(text)&&publicCopyIssue(text)===null
}
