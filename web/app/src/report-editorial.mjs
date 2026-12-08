import {z} from 'zod'
import {decisionIssues} from './report-decision-gate.mjs'
import {figureAssetKey} from './layout-library/figure-source.mjs'
import {conciseChapterHeading} from './workflow-content.mjs'

const text=max=>z.string().trim().min(2).max(max)
const caseAspects=z.enum(['context','experience','operations','outcomes','transfer'])
const caseCoverageSchema=z.object({
 name:text(80),
 dimensions:z.array(z.object({aspect:caseAspects,evidenceIndexes:z.array(z.number().int().nonnegative()).min(1).max(8)}).strict()).min(1).max(5),
}).strict()
const decisionRow=z.object({
 object:text(80),
 condition:text(240).optional(),
 claims:z.array(z.object({
  pageId:text(160),
  step:z.enum(['reserve','survey','design','fund','build','trial','operate']),
  condition:text(240).optional(),
  phase:text(16).nullable(),
  when:z.enum(['proposed','conditional','deferred']),
 }).strict()).min(1).max(32),
}).strict()
export const reportEditorialSchema=z.object({
 subtitle:text(70),
 chapters:z.array(z.object({id:z.string(),heading:text(36),lead:text(80)}).strict()).min(1).max(11),
 caseCoverage:z.array(caseCoverageSchema).max(20).optional(),
 decisionLedger:z.array(decisionRow).max(30).optional(),
}).strict()
export const caseStudySchema=z.object({
 name:text(80),
 aspect:caseAspects,
}).strict()

const figures=item=>item.figures??(item.figure?[item.figure]:[])
const normalized=value=>value.normalize('NFKC').replace(/[\s\p{P}]/gu,'').toLowerCase()
const caseImage=figure=>!figure.captionStatus

export function groupedCases(blocks){
 const groups=new Map()
 for(const block of blocks){
  for(const item of block.items??[]){
   if(!item.caseStudy)continue
   const key=normalized(item.caseStudy.name)
   const pages=groups.get(key)??[]
   pages.push({block,item})
   groups.set(key,pages)
  }
 }
 return [...groups.values()]
}

const allowedMarketOwners=new Set(['C05.01','C05.04'])
// Unbound custom headings can explicitly select comparison criteria, not case write-ups.
const marketMethodTitles=[
 /^(?:(?:根据|结合|依据)[^。；！?!？]{1,45})?(?:界定|确定|划定)(?:本地)?(?:竞品|竞争|市场)(?:研究|比较)?范围(?:[（(][^（）()。；！?!？]{1,24}[）)])?$/u,
 /^(?:筛选|制定)[^。；！?!？]{1,40}(?:的)?(?:纳入|比较|筛选)?标准(?:与|及)(?:补证|待核|资料核验)清单$/u,
 /^(?:登记|列明)(?:本轮)?(?:无法完成|尚待核实)的(?:对比|比较)(?:与|及)(?:成效|效果)(?:核实项|待核事项)$/u,
]
function explicitMarketMethod(task){
 const title=task.title?.normalize('NFKC').trim()
 if(!title||task.sectionBinding?.roles!=null||/[，,、；;]|实景|专页|对标案例分析|逐案|复盘|量化效果/u.test(title))return false
 return marketMethodTitles.some(pattern=>pattern.test(title))
}
// Confirmed source-only headings may scope a search before naming any cases.
// The grammar admits intent (scope + filter or a pending evidence register),
// not a named-case analysis. Non-method tasks still fail the whole chapter.
function explicitSourceOnlyMarketMethod(task){
 const title=task.title?.normalize('NFKC').trim()
 if(!title||title.length>220||task.sectionBinding?.roles!=null||
    task.sectionBinding?.basis!=='chapter_default'||/逐案|案例专页|实景|实证|实测|复盘|排名|已经核实|已采集/u.test(title))return false
 const scope=/^(?:(?:依据|结合|根据)[^,;。!?()]{1,48},)?(?:界定|确定|划定)(?:本地)?(?:竞品与案例|竞品及案例|竞品\/案例|竞品|案例|市场)的?(?:(?:三层|分层)的?)?(?:检索|研究|比较)范围(?:\([^()。!?;]{2,48}\))?(?:及|与|和)(?:筛选|纳入|比较)标准(?:\([^()。!?;]{2,60}\))?$/u
 const evidence=/^(?:登记|列明|拟定)(?:待采集|待核实|待补充)(?:的)?(?:竞品\/案例|竞品与案例|竞品及案例|竞品|案例)(?:线索|对象)?清单(?:与|及|和)(?:采集|核验)?证据要求(?:\([^()。!?;]{2,65}\))?(?:[,;](?:本轮|本阶段|本期)不(?:以外部结论替代|作案例结论|作已核案例分析))?$/u
 return scope.test(title)||evidence.test(title)
}
export function marketInventoryScope(researchPlan,{sourceOnly=false}={}){
 const planned=researchPlan?.tasks?.filter(t=>t.chapterId==='05')??[]
 if(!planned.length)return null
 const ids=new Set()
 for(const task of planned){
  const owner=task.sectionBinding?.roles?.owner
  if(!/^outline-05-[1-9]\d*$/u.test(task.id??'')||ids.has(task.id))return null
  const canonical=Array.isArray(owner)&&owner.length>0&&owner.every(method=>allowedMarketOwners.has(method))
  if(!canonical&&!explicitMarketMethod(task)&&!(sourceOnly&&explicitSourceOnlyMarketMethod(task)))return null
  ids.add(task.id)
 }
 return ids
}
function inventoryEvidenceIssue(item,evidence){
 const indexes=item.evidenceIndexes??[],sources=indexes.map(i=>evidence[i])
 if(!sources.some(e=>e?.kind==='content'&&e.materialId&&e.quote?.trim()))
  return '设施盘点页须引用本项目已读取的原件或台账对应内容。无原件支持的判断保留待核。'
 if(item.illustration||item.illustrations?.length||figures(item).some(f=>f.source==='web'||f.generated)||
  sources.some(e=>e?.kind==='official_public'&&e.topic==='benchmark'))
  return '设施盘点用本项目已核原图，或有数据与同页锚点的原生图表、确有关系的原生图；定性比较可用比较表辅以已证视觉。普通表格或无据示意不算配图，不用生成示例或网络照片冒充设施。'
}

export function caseStudyIssues(blocks,evidence,editorial,{researchPlan,sourceOnly=false}={}){
 const issues=[]
 const add=(target,instruction)=>issues.push({target,field:'案例展开',category:'page-visual',instruction})
 const groups=groupedCases(blocks)
 for(const block of blocks){
  for(const item of block.items??[]){
   if(item.caseStudy&&block.chapterId!=='05')add(item.id,'在竞品与案例章使用 caseStudy，其余章节只引用本项目需要的结论。')
  }
 }
 const openCaseBlocks=blocks.filter(block=>block.chapterId==='05'&&block.publication!=='notes-only'&&block.items?.length)
 const openCaseBlock=openCaseBlocks[0]
 const scoped=marketInventoryScope(researchPlan,{sourceOnly})
 if(!groups.length&&openCaseBlock&&!editorial?.caseCoverage?.length&&scoped&&openCaseBlocks.every(block=>scoped.has(block.sourceTaskId??block.id))){
  for(const block of openCaseBlocks)for(const item of block.items){
   const issue=inventoryEvidenceIssue(item,evidence)
   if(issue)issues.push({target:item.id,field:'设施盘点',category:'page-visual',instruction:issue})
  }
 }else if(!groups.length&&openCaseBlock&&!editorial?.caseCoverage?.length){
  add(openCaseBlock.id,'每个案例专页须填 caseStudy.name 和 caseStudy.aspect。按来源深度拆分空间、使用、运营、成效及本地适用性。缺原文或独立真实照片的候选留在内部备注。')
 }
 const casePlanIssue=instruction=>issues.push({target:'标题',field:'汇报结构',category:'report-structure',instruction})
 const toKey=entry=>normalized(entry.name)
 const coverage=new Map(editorial?.caseCoverage?.map(entry=>[toKey(entry),entry.dimensions]))
 const published=new Set(groups.map(pages=>toKey(pages[0].item.caseStudy)))
 if(editorial&&groups.length&&([...published].some(name=>!coverage.has(name))||coverage.size!==editorial.caseCoverage?.length)){
  casePlanIssue('editorial.caseCoverage 须逐个登记成稿案例，把研究中实际有依据的空间、使用、运营、成效和适用性维度及其依据编号列全。')
 }
 for(const [name,dimensions] of coverage){
  if(dimensions.some(d=>d.evidenceIndexes.some(index=>!['content','official_public'].includes(evidence[index]?.kind)))
     ||new Set(dimensions.map(d=>d.aspect)).size!==dimensions.length){
   casePlanIssue('案例分析维度不可重复，依据只引用已实际读到的项目原件或案例原文。')
  }
  if(!published.has(name)){
   const target=blocks.find(block=>block.chapterId==='05'&&block.publication!=='notes-only')?.id
   if(target){
    const entry=editorial.caseCoverage.find(candidate=>toKey(candidate)===name)
    const aspects=dimensions.map(d=>d.aspect)
    add(target,'给案例「'+entry.name+'」已有的专页补齐 caseStudy 字段。name 必须原样使用案名，aspect 用 '+[...new Set(['context',...aspects])].join('、')+' 中与当页内容对应的一值，并沿用可核对实景和研究依据。没有 context 专页时补充交代项目、空间和可比条件。不要把比较总览标作个案。')
   }
   else casePlanIssue('只在 caseCoverage 登记具备真实配图、能够进入公开汇报的案例，证据不足的候选保留到内部备注。')
  }
 }
 for(const pages of groups){

  const {item:first}=pages[0],name=first.caseStudy.name
  const aspects=new Set(pages.map(({item})=>item.caseStudy.aspect))
  const pictures=new Set(pages.flatMap(({item})=>figures(item).filter(caseImage).map(figureAssetKey)))
  const benchmark=pages.some(({item})=>item.evidenceIndexes.some(i=>evidence[i]?.kind==='content'
   ||evidence[i]?.kind==='official_public'&&evidence[i].topic==='benchmark'))
  if(pages.length<2||aspects.size<2||!aspects.has('context')){
   add(first.id,name+'须至少两页，先说明项目与空间背景，再展示实景活动、实际运营或可验证成效，再按资料深度扩展。')
  }
  if(pictures.size<2)add(first.id,name+'须有至少两张独立、可核实的真实图片，分别呈现空间和实际使用等不同内容。')
  if(!benchmark)add(first.id,name+'须有实际读取的案例原文。使用项目原件或已核验的外部案例正文。')
  for(const dimension of coverage.get(normalized(name))??[]){
   const supported=pages.some(({item})=>item.caseStudy.aspect===dimension.aspect
    &&dimension.evidenceIndexes.every(index=>item.evidenceIndexes.includes(index)))
   if(!supported)add(first.id,name+'已核实的 '+dimension.aspect+' 维度尚未充分进入正文。请增加有独立意义的案例页，绑定对应依据编号 '+dimension.evidenceIndexes.join('、')+'。')
  }
 }
 return issues
}

export function editorialIssues(editorial,flow,blocks){
 const issue=(target,instruction)=>({target,field:'汇报结构',category:'report-structure',instruction})
 if(!editorial)return [issue('标题','返回 editorial，包括整册副标题及依照已确认顺序的章节标题和首个汇报结论。')]
 if(editorial.chapters.map(c=>c.id).join()!==flow.join()){
  return [issue('标题','editorial.chapters 须与已确认章节的 ID 和顺序一一对应。')]
 }
 const issues=decisionIssues(editorial.decisionLedger,blocks)
 if(new Set(editorial.chapters.map(c=>normalized(c.heading))).size!==editorial.chapters.length){
  issues.push(issue('标题','每章标题用独有项目对象、关系或取舍，避免重复概括。'))
 }
 for(const chapter of editorial.chapters){
  if(!conciseChapterHeading(chapter.heading)||normalized(chapter.heading)===normalized(chapter.lead)){
   issues.push(issue('标题','目录第 '+chapter.id+' 章改成不超过 18 个字符的章节主题短语。省略编号、逗号串句、论据和结论段落。'))
  }
  const pages=blocks.filter(b=>b.chapterId===chapter.id).flatMap(b=>b.items??[])
  const first=pages.find(p=>p.pageRole!=='transition')
  if(first&&normalized(first.paragraphs[0]??'')!==normalized(chapter.lead)){
   issues.push(issue(first.id,'本章首个内容页的 paragraphs[0] 原样使用 editorial.chapters 中对应的 lead，让章节开头承接上一章并提出本章结论。'))
  }
 }
 return issues
}
