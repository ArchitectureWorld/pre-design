import {visibleCaption,workflowIllustrations} from './layout-library/composition-render.mjs'
import {visualAnchorIssues} from './presentation-page-policy.mjs'
import {nativeFigureSchema} from './layout-library/contract.mjs'
import {decodeLayoutResponse} from './layout-library/response.mjs'

function parseJson(text){
 try{return JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}
 catch{return null}
}

export function planPresentationRepair(response,feedback,{allowPartial=false,reviewed,attempts}={}){
 const source=parseJson(response)
 if(!Array.isArray(source?.blocks)||!feedback?.length)return null
 const ids=new Set(source.blocks.map(block=>block.id)),selected=new Set(),issues=[]
 let title=false,editorial=false
 const visits=issue=>attempts?.get(String(issue.target??'').replace(/-item-\d+$/u,''))??0
 const ordered=allowPartial&&attempts?.size?[...feedback].sort((a,b)=>visits(a)-visits(b)):feedback
 for(const issue of ordered){
  if(allowPartial&&visits(issue)>=4)continue
  if(issue.field==='汇报结构'&&issue.target==='标题'){editorial=true;issues.push(issue);continue}
  if(issue.field==='报告标题'||issue.target==='标题'){title=true;issues.push(issue);continue}
  const id=String(issue.target??'').replace(/-item-\d+$/u,'')
  if(!ids.has(id))return null
  if(!selected.has(id)&&selected.size>=3){
   if(!allowPartial)return null
   continue
  }
  selected.add(id)
  issues.push(issue)
 }
 if(!selected.size&&!title&&!editorial)return null
 const blockIds=[...selected]
 const blocks=source.blocks.filter(block=>selected.has(block.id))
 const findings=reviewed?.findings??(Array.isArray(source.researchFindings)?source.researchFindings:[])
 const taskIds=new Set(findings.map(finding=>finding?.taskId))
 const sourceIds=new Map(reviewed?.targets.map(t=>[t.id,t.sourceTaskId]))
 const affectedTasks=new Set(blockIds.map(id=>sourceIds.get(id)??(taskIds.has(id)?id:id.replace(/-2$/u,'-1'))))
 const researchFindings=findings.filter(finding=>affectedTasks.has(finding?.taskId))
 return {source,title,editorial,blockIds,blocks,researchFindings,issues}
}

export function applyPresentationRepair(plan,response){
 const patch=parseJson(response),invalid=()=>Object.assign(new Error('局部汇报改写超出返修范围，成果未发布。'),{code:'WORKFLOW_INVALID',statusCode:409})
 if(!patch||!Array.isArray(patch.blocks)||Object.keys(patch).some(key=>key!=='blocks'&&!(plan.title&&key==='reportTitle')&&!(plan.editorial&&key==='editorial'))
  ||plan.title&&(typeof patch.reportTitle!=='string'||!patch.reportTitle.trim())||plan.editorial&&!patch.editorial)throw invalid()
 const replacements=new Map(patch.blocks.map(block=>[block?.id,block]))
 if(replacements.size!==patch.blocks.length||replacements.size!==plan.blockIds.length||plan.blockIds.some(id=>!replacements.has(id)))throw invalid()
 return JSON.stringify({...plan.source,...(plan.title?{reportTitle:patch.reportTitle}:{}),...(plan.editorial?{editorial:patch.editorial}:{}),blocks:plan.source.blocks.map(block=>replacements.get(block.id)??block)})
}

export function planWebsiteFigureRepair(response,issues){
 const source=parseJson(response)
 if(!Array.isArray(source?.blocks)||!issues?.length)return null
 const entries=new Map()
 for(const issue of issues){
  const match=/^(outline-\d{2}-\d+)-item-([1-9]\d*)$/u.exec(issue.target)
  const item=source.blocks.find(block=>block.id===match?.[1])?.items?.[Number(match?.[2])-1]
  const figures=item?.figures??(item?.figure?[item.figure]:[])
  const figure=figures[issue.figureIndex]
  if(!figure?.publicationUrl)return null
  entries.set(issue.target+':'+issue.figureIndex,{id:issue.target,index:issue.figureIndex,item,figure,figures})
 }
 return {source,entries,pages:[...entries.values()].map(({id,index,item,figure})=>
  ({id,index,title:item.title,paragraphs:item.paragraphs,points:item.points,original:figure}))}
}

export function applyWebsiteFigureRepair(plan,response){
 const patch=decodeLayoutResponse(response)
 const reject=()=>Object.assign(new Error('案例图片修订范围不匹配，成果未保存。'),{code:'WORKFLOW_INVALID',statusCode:409})
 if(!Array.isArray(patch?.figures)||Object.keys(patch).length!==1||patch.figures.length!==plan.entries.size)throw reject()
 const replacements=new Map(patch.figures.map(row=>[row?.id+':'+row?.index,row]))
 for(const [key,target] of plan.entries){
  const row=replacements.get(key)
  if(!row||Object.keys(row).some(key=>!['id','index','figure'].includes(key)))throw reject()
  const next=nativeFigureSchema.parse(row.figure)
  if(next.source!=='web'||next.publicationUrl!==target.figure.publicationUrl)throw reject()
  target.figures[target.index]=next
  if(target.item.figures)target.item.figures=target.figures
  else target.item.figure=next
 }
 return JSON.stringify(plan.source)
}

export function planPresentationAnchorRepair(response,feedback){
 const source=parseJson(response)
 if(!Array.isArray(source?.blocks)||!feedback?.length||feedback.length>3)return null
 const entries=[]
 for(const issue of feedback){
  if(issue.category!=='page-visual'||!Object.values(visualAnchorIssues).includes(issue.instruction))return null
  const position=/^(outline-\d{2}-\d+)-item-([1-9]\d*)$/u.exec(issue.target)
  if(!position)return null
  const item=source.blocks.find(block=>block.id===position[1])?.items?.[Number(position[2])-1]
  if(!item?.presentation)return null
  const pictures=[...(item.figures??(item.figure?[item.figure]:[])),...workflowIllustrations(item)]
  const anchored=pictures.filter(picture=>picture.textAnchor||picture.nodeId)
  const repairFigure=[visualAnchorIssues.figureBody,visualAnchorIssues.figureCaption].includes(issue.instruction)
  const nodeLabel=picture=>item.diagram?.nodes.find(node=>node.id===picture.nodeId)?.label
  entries.push({item,anchored:repairFigure?anchored:[],data:{
   id:issue.target,issue:issue.instruction,title:item.title,body:[...item.paragraphs,...item.points,...(item.textBlocks??[]).map(b=>b.text)],
   visualAnchor:item.presentation.visualAnchor,
   figures:pictures.map(picture=>({caption:visibleCaption(picture,true),description:picture.description??picture.prompt,node:nodeLabel(picture)})),
   diagrams:item.diagram&&[item.diagram.title,...item.diagram.nodes.map(n=>n.label),...item.diagram.edges.map(e=>e.label)].filter(Boolean),
   timeline:item.timeline,
   chart:item.chart&&{title:item.chart.title,categories:item.chart.categories,series:item.chart.series.map(series=>series.name)},
   ...(repairFigure?{textAnchors:anchored.map(picture=>({current:picture.textAnchor,caption:visibleCaption(picture,true),node:nodeLabel(picture)}))}:{}),
  }})
 }
 return {source,entries}
}

export function applyPresentationAnchorRepair(plan,response){
 const patch=parseJson(response)
 const invalid=()=>Object.assign(new Error('图文关联返修只能改动指定页面的关联词。'),{code:'WORKFLOW_INVALID',statusCode:409})
 if(!Array.isArray(patch?.pages)||Object.keys(patch).length!==1||patch.pages.length!==plan.entries.length)throw invalid()
 const repairs=new Map(patch.pages.map(page=>[page?.id,page]))
 const valid=(value,max)=>typeof value==='string'&&value.trim()===value&&[...value].length>=2&&[...value].length<=max
 for(const {item,anchored,data} of plan.entries){
  const page=repairs.get(data.id)
  if(!page||Object.keys(page).some(key=>!['id','visualAnchor',...(anchored.length?['textAnchors']:[])].includes(key))
   ||!valid(page.visualAnchor,48))throw invalid()
  if(anchored.length&&(!Array.isArray(page.textAnchors)||page.textAnchors.length!==anchored.length||!page.textAnchors.every(value=>valid(value,32))))throw invalid()
  item.presentation.visualAnchor=page.visualAnchor
  anchored.forEach((picture,index)=>{picture.textAnchor=page.textAnchors[index]})
 }
 return JSON.stringify(plan.source)
}

export function planCaseCoverageRepair(response,issues){
 const source=parseJson(response)
 if(!source?.editorial||!Array.isArray(source.blocks)||!issues?.some(i=>i.field==='案例展开'||i.field==='研究依据'&&String(i.target).startsWith('outline-05-')))return null
 const blocks=source.blocks.filter(b=>b.id.startsWith('outline-05-')),ids=new Set(blocks.map(b=>b.id))
 if(!blocks.length)return null
 const relevant=issues.filter(i=>ids.has(String(i.target).replace(/-item-\d+$/u,''))||i.field==='汇报结构'&&i.instruction?.includes('caseCoverage'))
 return {source,blocks,blockIds:[...ids],issues:relevant,title:false,editorial:false}
}

export function applyCaseCoverageRepair(plan,response){
 const patch=parseJson(response)
 if(!patch||Object.keys(patch).some(k=>!['blocks','caseCoverage'].includes(k))||!Array.isArray(patch.caseCoverage)||
   !patch.blocks?.some(b=>b.items?.length))throw Object.assign(new Error('案例修订须保留公开比较内容并提交案例目录。'),{code:'WORKFLOW_INVALID',statusCode:409})
 const updated=JSON.parse(applyPresentationRepair(plan,JSON.stringify({blocks:patch.blocks})))
 return JSON.stringify({...updated,editorial:{...updated.editorial,caseCoverage:patch.caseCoverage}})
}

export function planCaseMediaChoices(response,issues,publications){
 const source=parseJson(response),map=new Map()
 if(!source||!issues?.length)return null
 for(const issue of issues){
  const match=/^(outline-05-\d+)-item-([1-9]\d*)$/u.exec(issue.target)
  const lead=issue.category==='report-structure'&&issue.instruction?.includes('首个内容页')
  if(!match||!lead&&(issue.category!=='page-visual'||issue.field==='案例展开'))return null
  const block=source.blocks.find(b=>b.id===match[1]),position=Number(match[2])-1,item=block?.items?.[position]
  if(!item)return null
  const e=map.get(issue.target)??{id:issue.target,blockId:block.id,position,item,issues:[],needsMedia:false}
  if(lead)e.lead=source.editorial.chapters.find(c=>c.id==='05')?.lead
  else e.needsMedia=true
  e.issues.push(issue.instruction);map.set(e.id,e)
 }
 const options=publications.flatMap(p=>p.imageUrls.map(imageUrl=>({index:p.index,publicationUrl:p.publicationUrl,imageUrl,evidenceExcerpt:p.evidenceExcerpt})))
 return options.length?{source,options,entries:[...map.values()]}:null
}

export function applyCaseMediaChoices(plan,raw){
 const patch=decodeLayoutResponse(raw),fail=()=>{throw Object.assign(new Error('案例配图须选择当前来源表中的原图，图注与本页正文逐字对应。'),{code:'WORKFLOW_INVALID',statusCode:409})}
 if(!Array.isArray(patch?.pages)||Object.keys(patch).some(k=>k!=='pages')||patch.pages.length!==plan.entries.length)fail()
 const ids=new Map(patch.pages.map(p=>[p.id,p])),next=structuredClone(plan.source)
 for(const e of plan.entries){
  const row=ids.get(e.id),item=next.blocks.find(b=>b.id===e.blockId).items[e.position]
  if(!row||Object.keys(row).some(k=>!['id','photos','visualAnchor'].includes(k)))fail()
  if(e.lead&&item.paragraphs[0]!==e.lead)item.paragraphs=[e.lead,...item.paragraphs]
  if(!e.needsMedia){if(row.photos?.length||row.visualAnchor)fail();continue}
  if(typeof row.visualAnchor!=='string'||!row.visualAnchor.trim()||!Array.isArray(row.photos)||!row.photos.length||row.photos.length>6)fail()
  const body=[item.title,...item.paragraphs,...item.points]
  const figures=row.photos.map(photo=>{
   const source=plan.options[photo.option]
   if(!Number.isSafeInteger(photo.option)||!source||Object.keys(photo).some(k=>!['option','caption','textAnchor'].includes(k))||
     typeof photo.textAnchor!=='string'||!photo.textAnchor.trim()||!body.some(t=>t.includes(photo.textAnchor))||!photo.caption?.includes(photo.textAnchor))fail()
   return nativeFigureSchema.parse({source:'web',publicationUrl:source.publicationUrl,imageUrl:source.imageUrl,evidenceExcerpt:source.evidenceExcerpt,caption:photo.caption,textAnchor:photo.textAnchor})
  })
  if(!body.some(t=>t.includes(row.visualAnchor))||!figures.some(f=>f.caption.includes(row.visualAnchor)))fail()
  delete item.figure;item.figures=figures
  item.presentation={...item.presentation,visualAnchor:row.visualAnchor}
 }
 return JSON.stringify(next)
}
