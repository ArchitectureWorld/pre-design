import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

// Versioned methods describe professional work, not extra report sections or a
// new finding schema. They project their results into answer/conclusions/gaps.
export const professionalMethodsVersion=1
export const professionalMethodsHash=createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')
const methods=[
 {skillId:'C03.01',version:1,name:'方向候选与可检验假说',
  inputs:['项目要解决的问题及已核条件','已有需求、场地和类似项目成果；缺失部分单独标记'],
  steps:['先按本节标题识别要解决的问题和可利用的机会','本节要求方向候选时，提出有实际差异的候选并说明使用者、功能和成立条件；仅要求问题识别时不扩做方案','区分已有事实、专业推断与拟议方向，列出能够验证或否定判断的关键条件'],
  output:{type:'direction-candidates',answer:'本节的问题判断或候选方向及其差异',conclusions:'候选的依据、作用机制和实质前提',gaps:'影响取舍的待核条件'},
  acceptance:['差异来自服务对象、功能或实施机制，不仅是命名','定性设想明确标为 proposal；不编造需求量和实施资格'],consumers:['C03.02']},
 {skillId:'C03.02',version:1,name:'同口径方向比较',
  inputs:['本轮已审方向候选或明确可追溯的既有候选','需求、场地、资源和实施约束中与取舍有关的依据'],
  steps:['保持候选对象一致，选择与本项目决策相关的比较维度','逐项说明优势、代价、可行条件与关键不确定性','给出相对取舍和改变排序的条件，不用无据评分制造精确结论'],
  output:{type:'direction-comparison',answer:'方向之间的关键差异和取舍',conclusions:'可追溯的比较判断及成立条件',gaps:'尚不能比较的维度及所需成果'},
  acceptance:['实际消费候选成果；不得自行替换候选后声称已完成原比较','同一维度保持对象、时间、范围和口径可比'],consumers:['C03.03']},
 {skillId:'C03.03',version:1,name:'定位、目标与策略推导',
  inputs:['本轮已审方向比较及保留条件','项目范围、目标主体与已知约束'],
  steps:['从比较结果解释推荐与舍弃的理由','按本节标题形成定位、阶段目标或行动策略','明确触发调整的条件，定量目标区分已有依据与拟议目标'],
  output:{type:'positioning-decision',answer:'本节的推荐判断及理由',conclusions:'定位、目标或策略与比较依据的对应关系',gaps:'影响采用或实施的未定条件'},
  acceptance:['推荐可追溯到当前比较，不将候选设想写成既定决策','目标与策略回应定位，避免用口号替代对象和行动'],consumers:['C07.02','C09.01','C10.03']},
 {skillId:'C04.03',version:1,name:'客群与需求优先级',
  inputs:['人口、行为、服务缺口等已核资料','项目可服务范围与可比较的需求对象'],
  steps:['按需求和使用情境划分客群，不仅按人口标签分类','比较需求强度、服务缺口及本项目适配性','提出优先服务对象及其理由；定量规模使用可核口径'],
  output:{type:'audience-priorities',answer:'优先服务谁及解决什么需求',conclusions:'需求判断与依据、差异及限制',gaps:'改变优先级的关键待核信息'},
  acceptance:['人口数量不直接等同到访量或付费需求','优先级有比较依据，未经调查的意愿标为假说'],consumers:['C03.02','C07.02']},
 {skillId:'C05.04',version:1,name:'竞争结论与案例迁移',
  inputs:['已核竞品或案例的产品、运营与成效资料','本项目与案例的条件差异'],
  steps:['提炼对当前问题有解释力的做法和作用机制','比较客群、区位、资源、规模和运营条件的差异','明确可以借鉴、需要调整与不宜照搬的内容'],
  output:{type:'case-transfer',answer:'对本项目有用的竞争判断或借鉴方向',conclusions:'做法、机制、适用条件与迁移理由',gaps:'尚未核实的成效或适用条件'},
  acceptance:['案例自身的数字和成效不挪作本项目预测','借鉴结论说明条件，不只罗列项目名称和亮点'],consumers:['C03.02','C07.02','C08.01']},
 {skillId:'C07.02',version:1,name:'功能与服务组合',
  inputs:['定位、优先客群与需求成果','场地资源、功能条件及可借鉴机制'],
  steps:['把需求转为具体功能和服务内容','解释功能间的互补、共享、冲突与使用关系','按本节范围形成组合或项目清单，面积和占比只在依据充分时给值'],
  output:{type:'functional-program',answer:'需要配置的功能及组合逻辑',conclusions:'功能对应的需求、关系和条件',gaps:'影响规模或组合的待核参数'},
  acceptance:['每项功能能说明服务对象或项目作用','不把无依据的比例、容量写成确定指标'],consumers:['C07.03','C07.04','C08.01','C09.01']},
 {skillId:'C08.01',version:1,name:'空间与功能组织',
  inputs:['功能组合及关键使用关系','可核的场地、现状、到达和边界条件'],
  steps:['建立功能、空间和使用者之间的关系','结合已知条件比较布局与组织方式','解释主要空间选择与实施条件，区分概念示意和测绘定位'],
  output:{type:'spatial-organization',answer:'主要空间组织及理由',conclusions:'功能位置、邻接、联系与约束判断',gaps:'需要实测或进一步设计的条件'},
  acceptance:['空间安排有功能及条件依据','概念图示不得冒充法定边界或精确坐标'],consumers:['C08.02','C08.03','C08.04','C08.05']},
 {skillId:'C09.01',version:1,name:'开发运营模式比较',
  inputs:['定位、功能与服务安排','已知主体、资源、责任和资金条件'],
  steps:['区分建设、资产、运营和服务责任','比较适合本项目的组织方式及其代价','说明推荐模式的责任界面、启动条件和替代安排'],
  output:{type:'operating-model',answer:'拟议模式及选择理由',conclusions:'责任关系、运行机制与条件',gaps:'尚需确认的主体意愿或资源承诺'},
  acceptance:['拟议合作关系不写成已达成协议','模式能落实到责任与运行机制'],consumers:['C09.02','C09.03','C09.04','C10.02']},
 {skillId:'C10.01',version:1,name:'实施包与投资构成',
  inputs:['拟实施内容、规模及边界','可核工程量、单价、费用口径或经授权的情景参数'],
  steps:['按实际实施内容划分建设项目与费用构成','逐项核对参数来源、单位、时点和计取范围','需要推导数值时调用现有计算工具，保留复算关系与未计范围'],
  output:{type:'investment-basis',answer:'本节的建设内容或投资判断',conclusions:'实施项、参数依据及计算结论',gaps:'缺失参数、未计费用和精度限制'},
  acceptance:['没有量价依据时只能列构成与待核参数','不得将未经授权的情景数当成项目实际投资'],consumers:['C10.02','C10.03']},
 {skillId:'C10.03',version:1,name:'实施顺序与首期安排',
  inputs:['实施包及其必要前置条件','空间、运营、资金与已知手续条件'],
  steps:['区分必须先完成的条件与可以并行的工作','比较先后顺序对服务形成、投入和后续扩展的影响','提出首期和后续安排，标出触发条件而非编造审批时间'],
  output:{type:'implementation-sequence',answer:'本节的手续路径或实施顺序及理由',conclusions:'前置关系、阶段内容和调整条件',gaps:'尚不能确定的期限或资源条件'},
  acceptance:['顺序由依赖关系和目标决定','未知审批、资金和施工期限不写成确定承诺'],consumers:['C10.04','C11.02']},
]
const bySkill=new Map(methods.map(method=>[method.skillId,method]))
export function professionalMethodCatalog(skillIds){
 return [...new Set(skillIds)].flatMap(id=>bySkill.has(id)?[structuredClone(bySkill.get(id))]:[])
}

// Only explicit result requirements become scheduler edges. Matrix reference
// roles remain optional context; blindly promoting all references creates cycles.
const requiredResults={
 'S03.04':[{type:'direction-candidates',sectionId:'S03.03',skillId:'C03.01',title:'不同发展方向候选'}],
 'S03.05':[{type:'direction-comparison',sectionId:'S03.04',skillId:'C03.02',title:'发展方向比较'}],
 'S03.06':[{type:'direction-comparison',sectionId:'S03.04',skillId:'C03.02',title:'发展方向比较'}],
 'S03.07':[{type:'direction-comparison',sectionId:'S03.04',skillId:'C03.02',title:'发展方向比较'}],
}
export function professionalResultRequirements(task,tasks){
 if(task.publishedSection)return [] // Evidence rechecks retain their selected scope.
 return (requiredResults[task.sectionBinding?.sectionId]??[]).map(requirement=>{
  const taskIds=tasks.filter(t=>t.id!==task.id&&!t.publishedSection&&t.sectionBinding?.sectionId===requirement.sectionId
   &&t.sectionBinding.roles.owner.includes(requirement.skillId)).map(t=>t.id)
  return {...requirement,taskIds,state:taskIds.length?'scheduled':'not_selected_requires_existing_result'}
 })
}

export function requiredResultAvailability(task,upstream=[]){
 return (task.publishedSection?[]:task.requiredResults??[]).map(requirement=>{
  const sources=requirement.taskIds.map(id=>upstream.find(f=>f.taskId===id))
  const missingTaskIds=requirement.taskIds.filter((id,i)=>!sources[i]||!sources[i].skillIds.includes(requirement.skillId)||sources[i].status==='insufficient'
   ||!sources[i].conclusions.some(c=>c.kind!=='internal_note'))
  return {...requirement,available:requirement.taskIds.length>0&&missingTaskIds.length===0,missingTaskIds}
 })
}

export const professionalMethodInstruction='professionalMethods 是按任务范围选用的方法契约，输出仍写入现有 answer、conclusions、gaps，不新增报告章节或强制每节完成全部步骤。requiredResults 是本节需要消费的成果；逐节执行时，scheduled 项使用 approvedDependencies 中对应本轮已审任务及原有条件，不能自行另造候选替代。同次组合调用仅能引用本次 researchFindings 已形成的上游成果，不能声称它们已独立审核。未入选或尚无可用成果时，不声称已完成比较或推荐；保留有据部分，必要的定性设想标 conditional，写清实质 assumptions 和对应 gaps；无法回答本节主问题时填 insufficient。optionalReferenceSkillIds 仅为可选参考，不要求补跑所有专业。审核逐项检查实际主张与已审上游的关系，不因未采用无关方法而退回。'
