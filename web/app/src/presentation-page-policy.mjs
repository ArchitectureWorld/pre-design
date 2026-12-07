import {nativeFigures,workflowIllustrations,visibleCaption} from './layout-library/composition-render.mjs'
import {isQualitativePresentationTable} from './layout-library/table-structure.mjs'
export {isQualitativePresentationTable}

const clean=value=>String(value??'').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu,'').toLowerCase()
const generic=new Set(['方案','规划','分析','研究','项目','空间','图示','示意图','效果图','现状','可视化','场地'])
const numberCell=/^[+-]?(?:[¥￥$€])?(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:\s*(?:%|‰|万元|亿元|元|元\/(?:平方米|㎡|年|月)|万|千|平方米|㎡|m²|km|m|人次|人|年|月|日|倍|吨|套|台))?$/iu
const formulaCell=/^[\d.,()\s+\-*/×÷=％%]+$/u
const isNumber=value=>{
 const text=String(value??'').normalize('NFKC').replaceAll('−','-').trim()
 return numberCell.test(text)||(formulaCell.test(text)&&/\d/.test(text)&&/[×÷*/=]/u.test(text))
}

export function isCalculationOnly(table){
 const rows=table?.rows
 if(!Array.isArray(rows)||rows.length<4||!rows.every(row=>Array.isArray(row)&&row.length>=3))return false
 const values=rows.flatMap(row=>row.slice(1)).filter(value=>String(value??'').trim())
 const calculation=/计算|测算|估算|核算|工程量|投资|折现|成本|费用|收益|支出|单价|财务|现金流|回收期|合计|年化|门槛|计租|收支|租金|出租率/u.test((table.columns??[]).join(' '))
  ||values.some(value=>/[×÷=]/u.test(value)&&isNumber(value))
 return calculation&&values.length>=rows.length*2&&rows.every(row=>row.slice(1).filter(isNumber).length>=2)
  &&values.filter(isNumber).length/values.length>=.8
}

// A comparison or trend can carry a page with one series. Density is not a
// proxy for meaning: require renderable labels and finite, aligned values.
export function isSubstantivePresentationChart(chart){
 const labels=chart?.categories,series=chart?.series
 return !!(['bar','line'].includes(chart?.type)&&Array.isArray(labels)&&labels.length>=2&&labels.length<=12
  &&labels.every(label=>typeof label==='string'&&label.trim())&&Array.isArray(series)&&series.length>=1&&series.length<=4
  &&series.every(row=>typeof row?.name==='string'&&row.name.trim()&&Array.isArray(row.values)
   &&row.values.length===labels.length&&row.values.every(value=>Number.isFinite(value)&&Math.abs(value)<=1e12)))
}
// Retain the exported name for callers of the earlier policy.
export const isDensePresentationChart=isSubstantivePresentationChart

// An explicit page purpose can call for continuous prose. Never use this path
// to excuse empty pages, transitions, or an unfulfilled declared graphic.
export function isTextLedPresentationPage(item){
 if(item?.pageIntent?.visualPriority!=='text'||item.pageRole==='transition')return false
 if(item.figure||item.illustration||item.chart||item.diagram||item.timeline||item.table||item.figures?.length||item.illustrations?.length)return false
 return [...(item.paragraphs??[]),...(item.points??[]),...(item.textBlocks??[]).map(block=>block.text)]
  .some(text=>typeof text==='string'&&text.trim())
}

// Deck-level coverage prevents the per-page text exception from becoming a blanket escape.
// Text-led pages remain valid, but they cannot dominate a visual report.
export function presentationDeckVisualCoverageIssue(items,{requireImages=true}={}){
 const pages=items.filter(item=>item?.pageRole!=='transition')
 const total=pages.length
 if(total<2)return null
 const visualPages=pages.filter(item=>!isTextLedPresentationPage(item)).length
 const minimumVisualPages=Math.ceil(total*.75)
 const issues=[]
 if(visualPages<minimumVisualPages){
  issues.push(`整册图文覆盖不足：目前仅 ${visualPages}/${total} 页包含视觉表达，至少需要 ${minimumVisualPages} 页；文字主导页最多占 25%。请根据每页判断使用真实图片、独立场景插画、有效表格、图表或关系图，不得把全部页面设为 text。`)
 }
 if(requireImages&&total>=3){
  const imagePages=pages.filter(item=>nativeFigures(item).length>0).length
  const minimumImagePages=Math.max(1,Math.ceil(total*.3))
  if(imagePages<minimumImagePages){
   issues.push(`整册图片覆盖不足：目前仅 ${imagePages}/${total} 页配置了真实图片或独立插画，至少需要 ${minimumImagePages} 页。空间体验和拟议方案可用明确标注的非实景插画；事实、案例和现状必须使用可核验的真实图片，不得用生图冒充事实。`)
  }
 }
 return issues.length?issues.join(' '):null
}

// Only enforce this editorial rule on incoming designs. Archived assets still open.
export function diagramValueIssue(diagram){
 if(!diagram)return null
 const {nodes,edges,purpose}=diagram
 const degrees=field=>new Set(edges.map(edge=>edge[field])).size
 const branches=degrees('from')<edges.length||degrees('to')<edges.length
 const conditional=edges.some(edge=>edge.label?.trim())
 const valuable={
  branching:nodes.length>=3&&branches&&conditional,
  dependencies:nodes.length>=3&&edges.length>=2&&conditional,
  network:nodes.length>=4&&edges.length>=3,
  sequence:nodes.length>=4&&edges.length>=3,
 }
 return valuable[purpose]?null:'只保留有实际分流、依赖、路线网络或多阶段顺序的流程图。简单空间关系、点位并列和能用一句话说明的短顺序改用正文及独立配图。若保留 diagram，请填写 purpose 并写明关键关系。'
}

export const visualAnchorIssues=Object.freeze({
 figureBody:'图注须对应正文中的具体词组。',
 figureCaption:'图注或对应节点须保留正文中的同一词组。',
 pageBody:'visualAnchor 必须对应本页已经写明的具体主题。',
 pageVisual:'视觉内容与正文主题不相关，请在画面描述、原件图注或图中关系中具体体现 visualAnchor。',
})

function sharedPhrase(prose,visual,max){
 const topics=visual.filter(value=>typeof value==='string')
 let best=''
 for(const text of prose.filter(value=>typeof value==='string')){
  for(const span of text.match(/[\p{L}\p{N}#×·]+/gu)??[]){
   for(let start=0;start<span.length;start++){
    const longest=Math.min(span.length-start,max)
    for(let length=longest;length>=2&&length>best.length;length--){
     const phrase=span.slice(start,start+length)
     if(!/\p{L}/u.test(phrase)||generic.has(clean(phrase))||!topics.some(topic=>topic.includes(phrase)))continue
     best=phrase
     break
    }
   }
  }
 }
 return best
}

export function bindExistingVisualAnchors(value){
 if(!pageVisualIssue(value))return value
 const item=structuredClone(value)
 const prose=[...item.paragraphs,...item.points,...(item.textBlocks??[]).map(block=>block.text)]
 if(!prose.length||item.pageRole==='transition')prose.push(item.title)
 const pictures=[...(item.figures??(item.figure?[item.figure]:[])),...(item.illustrations??[])]
 for(const picture of pictures){
  if(!picture.textAnchor&&!picture.nodeId)continue
  const caption=visibleCaption(picture,true)
  const label=item.diagram?.nodes.find(node=>node.id===picture.nodeId)?.label
  if(picture.textAnchor&&prose.some(text=>text.includes(picture.textAnchor))
   &&[caption,label].some(text=>text?.includes(picture.textAnchor)))continue
  const anchor=sharedPhrase(prose,[caption,label],32)
  if(anchor)picture.textAnchor=anchor
 }
 const issue=pageVisualIssue(item)
 if(!issue)return item
 const images=workflowIllustrations(item)
 const topics=[
  ...(item.figures??(item.figure?[item.figure]:[])).flatMap(figure=>[figure.caption,figure.description]),
  ...images.flatMap(image=>[image.caption,image.prompt]),
  ...(item.diagram?[item.diagram.title,...item.diagram.nodes.map(node=>node.label),...item.diagram.edges.map(edge=>edge.label)]:[]),
  ...(item.timeline?[item.timeline.title,...item.timeline.events.flatMap(event=>[event.label,event.description])]:[]),
  ...(isSubstantivePresentationChart(item.chart)?[item.chart.title,...item.chart.categories,...item.chart.series.map(series=>series.name)]:[]),
  ...(isQualitativePresentationTable(item)?[...item.table.columns,...item.table.rows.flat()]:[]),
 ]
 const anchor=sharedPhrase([item.title,...prose],topics,48)
 if(anchor)item.presentation={...item.presentation,visualAnchor:anchor}
 return item
}

export function figureLinkIssue(item){
 const images=workflowIllustrations(item)
 const pictures=nativeFigures(item)
 const prose=[...item.paragraphs,...item.points,...(item.textBlocks??[]).map(block=>block.text)]
 if(!prose.length||item.pageRole==='transition')prose.push(item.title)
 const briefs=images.map(image=>clean(image.prompt))
 const asksForCollage=image=>image.prompt.split(/[。；;.!?,，]/u).some(clause=>
  /拼贴|拼图|拼版|[二两双三四]联画|[四九]宫格|多视角同图|collage|split.screen|triptych|diptych/iu.test(clause)
  &&!/不要|禁止|不得|避免|无拼|\b(?:no|without|avoid|never)\b/iu.test(clause))
 if(item.illustrations?.some(asksForCollage))return '一张插图只描述一个连续场景和机位。多个画面分别提交。'
 if(item.illustrations&&new Set(briefs).size!==briefs.length)return '多张插图须分别写明各自的构图和内容。'
 for(const picture of pictures){
  if(!picture.textAnchor&&!picture.nodeId)continue
  const caption=visibleCaption(picture,true)
  const label=item.diagram?.nodes.find(node=>node.id===picture.nodeId)?.label
  if(!picture.textAnchor||!prose.some(text=>text.includes(picture.textAnchor)))return visualAnchorIssues.figureBody
  if(!caption||!caption.includes(picture.textAnchor)&&!label?.includes(picture.textAnchor))return visualAnchorIssues.figureCaption
  if((item.diagram||picture.nodeId)&&!label)return '与流程同页的每张场景图须关联一个实际流程节点。'
 }
 return null
}

// An obsolete waiver is unnecessary if the same page already meets normal visual rules.
export function normalizeCoveredCalculationException(item){
 const p=item?.presentation
 if(p?.visualException!=='calculation'||isCalculationOnly(item.table))return item
 if(item.diagram&&diagramValueIssue(item.diagram))return item
 const {visualException:_,...presentation}=p
 const candidate={...item,presentation}
 return pageVisualIssue(candidate)?item:candidate
}

export function pageVisualIssue(item){
 const linkIssue=figureLinkIssue(item)
 if(linkIssue)return linkIssue
 const p=item.presentation
 if(p?.visualException==='calculation'){
  return isCalculationOnly(item.table)?null:'只有包含成组数字、公式或计算结果的计算表可以例外免配图。'
 }
 if(isTextLedPresentationPage(item))return null
 const pictures=item.figures??(item.figure?[item.figure]:[])
 const images=workflowIllustrations(item)
 const diagramTopics=item.diagram?[item.diagram.title,...item.diagram.nodes.map(node=>node.label),...item.diagram.edges.map(edge=>edge.label)]:[]
 const visualTopics=[
  ...pictures.flatMap(figure=>[figure.caption,figure.description]),
  ...images.flatMap(image=>image.id?[image.caption,image.prompt]:[image.prompt]),
  ...diagramTopics,
  ...(item.timeline?[item.timeline.title,...item.timeline.events.flatMap(event=>[event.label,event.description])]:[]),
  ...(isSubstantivePresentationChart(item.chart)?[item.chart.title,...item.chart.categories,...item.chart.series.map(series=>series.name)]:[]),
  ...(isQualitativePresentationTable(item)?[...item.table.columns,...item.table.rows.flat()]:[]),
 ].filter(Boolean)
 if(!visualTopics.length)return '本页缺配图。使用与本页内容相关的原图、插画、关系图、时间轴或有效图表，装饰图标不计为配图。'
 const anchor=clean(p?.visualAnchor)
 if(images.some(image=>/抽象(?:的)?色块/u.test(image.prompt)&&/纹理|几何|符号/u.test(image.prompt)))return '不要用抽象色块和纹理代替本页对象。用可识别的建筑、街巷、活动等呈现场景，或用带业务标签的关系图表达方位与邻接。'
 if(anchor.length<2||generic.has(anchor))return '填写具体的 visualAnchor，说明配图和本页正文对应的对象、场景或关系。'
 const body=[item.title,...item.paragraphs,...item.points,...(item.textBlocks??[]).map(block=>block.text)].map(clean)
 if(!body.some(text=>text.includes(anchor)))return visualAnchorIssues.pageBody
 if(visualTopics.map(clean).some(text=>text.includes(anchor)))return null
 // Compound subjects can be labeled on separate nodes of the same relationship diagram.
 const subjects=String(p.visualAnchor).split(/[与和及、]/u).map(clean)
 const labels=diagramTopics.map(clean)
 if(subjects.length<2||!subjects.every(subject=>subject.length>=2&&!generic.has(subject)&&labels.some(label=>label.includes(subject)))){
  return visualAnchorIssues.pageVisual
 }
 return null
}
