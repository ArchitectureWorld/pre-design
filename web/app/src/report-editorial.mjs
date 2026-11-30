import {z} from 'zod'
import {figureAssetKey} from './layout-library/figure-source.mjs'
import {conciseChapterHeading} from './workflow-content.mjs'

const text=max=>z.string().trim().min(2).max(max)
const caseAspects=z.enum(['context','experience','operations','outcomes','transfer'])
const caseCoverageSchema=z.object({
 name:text(80),
 dimensions:z.array(z.object({aspect:caseAspects,evidenceIndexes:z.array(z.number().int().nonnegative()).min(1).max(8)}).strict()).min(1).max(5),
}).strict()
export const reportEditorialSchema=z.object({
 subtitle:text(70),
 chapters:z.array(z.object({id:z.string(),heading:text(36),lead:text(80)}).strict()).min(1).max(11),
 caseCoverage:z.array(caseCoverageSchema).max(20).optional(),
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

export function caseStudyIssues(blocks,evidence,editorial){
 const issues=[]
 const add=(target,instruction)=>issues.push({target,field:'案例展开',category:'page-visual',instruction})
 const groups=groupedCases(blocks)
 for(const block of blocks){
  for(const item of block.items??[]){
   if(item.caseStudy&&block.chapterId!=='05')add(item.id,'在竞品与案例章使用 caseStudy，其余章节只引用本项目需要的结论。')
  }
 }
 const openCaseBlock=blocks.find(block=>block.chapterId==='05'&&block.publication!=='notes-only'&&block.items?.length)
 if(!groups.length&&openCaseBlock&&!editorial?.caseCoverage?.length){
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
 const issues=[]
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
