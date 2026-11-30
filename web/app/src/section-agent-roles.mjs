import { OUTLINE_CHAPTERS } from './outline-contract.mjs'

const specialtyNames = { '07': '产品策划', '08': '空间设计', '09': '运营策划', '10': '经济与实施' }
// Product roles follow the multi-agent handoff. Chapter methods remain task metadata.
export const SECTION_AGENT_ROLES = Object.freeze([
  {id:'project',label:'主项目 Agent',configurable:true},
  {id:'research',label:'研究 Agent',configurable:true},
  {id:'design',label:'前期设计 Agent',configurable:true},
  {id:'report',label:'汇报 Agent',configurable:true},
  {id:'image',label:'图像 Agent',configurable:true},
  {id:'layout',label:'版式 Agent',configurable:true},
  {id:'review',label:'独立质量审核 Agent',configurable:true},
].map(Object.freeze))

export const SECTION_AGENT_LIMIT_IDS = SECTION_AGENT_ROLES.filter(role=>role.configurable).map(role=>role.id)
export const LEGACY_SECTION_AGENT_LIMIT_IDS = [...OUTLINE_CHAPTERS.map(chapter=>chapter.id),'intake','reference']

export function methodChapter(task) {
  return task.sectionBinding?.roles ? task.skillIds[0]?.slice(1,3) : task.chapterId
}

export const isPreDesignMethod = method => /^C08\./u.test(method)||method==='C07.03'

export function sectionAgentRoleId(task,role) {
  if(role==='review')return 'review'
  const ownerMethods = task.sectionBinding?.roles?.owner
  // A research task can reference or use a design method without owning a design deliverable.
  const designs = ownerMethods
    ? ownerMethods.some(isPreDesignMethod)
    : task.chapterId==='08'
  return designs?'design':'research'
}

export function sectionAgentDiscipline(task) {
  const chapter = methodChapter(task)
  return specialtyNames[chapter] ??
    (task.sectionBinding?.roles
      ? OUTLINE_CHAPTERS.find(row=>row.id===chapter)?.title ?? (task.sectionBinding.roles.owner.length?'资料核对':'既有研究引用')
      : '专业研究')
}
