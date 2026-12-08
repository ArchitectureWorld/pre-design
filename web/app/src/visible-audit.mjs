const countUnits=/([0-9０-９]+)\s*(处|户|栋|幢|间|座|套)\s*[\/／]\s*([0-9０-９]+)\s*(处|户|栋|幢|间|座|套)/gu
const splitClause=text=>text.split(/[。；;\n]/u)
const safeAttribution=/©|摄影\s*[:：]|署名\s*[:：]|版权所有|许可\s*[:：]|\bCC(?: BY|0)/iu
const validRef=/^[A-Za-z0-9][A-Za-z0-9_.-]{2,48}$/u
const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
export function* visiblePageFields(item){
 const leaf=(path,text)=>({path,text})
 yield leaf('title',item.title)
 for(const k of ['paragraphs','points'])for(const [i,v] of (item[k]??[]).entries())yield leaf(k+'.'+i,v)
 for(const [i,v] of (item.textBlocks??[]).entries())yield leaf('textBlocks.'+i+'.text',v.text)
 for(const [base,arr] of Object.entries({figure:item.figure?[item.figure]:[],figures:item.figures??[],illustration:item.illustration?[item.illustration]:[],illustrations:item.illustrations??[]})){
  for(const [i,v] of arr.entries())for(const key of ['caption','description'])yield leaf(base+(base.endsWith('s')?'.'+i:'')+'.'+key,v[key])
 }
 for(const [i,v] of (item.table?.columns??[]).entries())yield leaf('table.columns.'+i,v)
 for(const [row,cells] of (item.table?.rows??[]).entries())for(const [col,v] of cells.entries())yield leaf('table.rows.'+row+'.'+col,v)
 for(const key of ['timeline','diagram','chart'])yield leaf(key+'.title',item[key]?.title)
 yield leaf('chart.unit',item.chart?.unit)
 for(const [i,v] of (item.chart?.categories??[]).entries())yield leaf('chart.categories.'+i,v)
 for(const [i,v] of (item.chart?.series??[]).entries())yield leaf('chart.series.'+i+'.name',v.name)
 for(const [i,v] of (item.timeline?.events??[]).entries())for(const key of ['label','description'])yield leaf('timeline.events.'+i+'.'+key,v[key])
 for(const name of ['nodes','edges'])for(const [i,v] of (item.diagram?.[name]??[]).entries())yield leaf('diagram.'+name+'.'+i+'.label',v.label)
}
// Optional reviewer hints only. An unreviewed wording pattern is not proof about a site.
function* decisionLanguageIssues(text,path){
 if(!/^(?:title|paragraphs\.\d+|points\.\d+|table\.rows\.\d+\.\d+)$/u.test(path))return
 const sole=/唯一(?:的)?(?:启动|开工|实施|投用|投运|进场|准入)(?:条件|前提|门槛)/u
 const shared=/(?:两(?:者|案|种(?:方案|路径|方向)|[条项](?:路径|路线|方案|方向))|各(?:方案|路径|方向)|各方)(?:[^。；;\n]{0,8})?(?:均|都|共同)(?:以|须|需|要|必须)[^。；;\n]{2,95}/u
 for(const sentence of text.split(/[。！？\n]/u)){
  const one=sentence.match(sole),both=sentence.match(shared)
  if(one&&both&&both.index>one.index&&/(?:以及|同时|分别|和|及|与|、)/u.test(both[0]))
   yield ['exclusive-trigger-shared-prerequisites',one[0]]
 }
 const broad=/^\s*(?:没有|不存在|无)(?:批准)?(?:红线图|权属(?:文件|证明|资料)|用地(?:批复|批准文件)|审批(?:文件|记录)|[坐]标(?:数据|记录)|监测(?:记录|数据)|验收(?:记录|报告))(?=[\s，。；：:、及或和与]|$)/u
 const missing=text.match(broad)
 if(missing)yield ['unscoped-source-absence',missing[0].trim()]
}
export function auditVisiblePages(pages,{internalRefs=new Set(),decisionLanguage=false}={}){
 const candidates=[...internalRefs].filter(v=>typeof v==='string'&&validRef.test(v))
 const ref=candidates.length?new RegExp('(?<![A-Za-z0-9_.-])(?:'+candidates.map(escape).join('|')+')(?![A-Za-z0-9_.-])','gu'):null
 const issues=[]
 for(const page of pages)for(const {path,text} of visiblePageFields(page.item??{})){
   if(typeof text!=='string'||!text)continue
   const add=(reason,match)=>issues.push({pageId:page.id,itemId:page.itemId??page.item?.id,path,reason,match,reviewOnly:true})
   if(decisionLanguage)for(const [reason,match] of decisionLanguageIssues(text,path))add(reason,match)
   for(const clause of splitClause(text)){
    for(const m of clause.matchAll(countUnits)){
     const phrase=clause.slice(Math.max(0,m.index-8),m.index+m[0].length+10)
     if(m[2]===m[4]||/每|平均|比率|比例|折合|每单位/u.test(phrase))continue
     add('unlike-count-units',m[0])
    }
    if(ref&&!safeAttribution.test(clause))for(const m of clause.matchAll(ref))add('internal-reference',m[0])
   }
 }
 return issues
}

