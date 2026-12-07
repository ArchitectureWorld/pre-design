import {publicCopyIssue} from '../workflow-public-copy.mjs'
const invalid=()=>Object.assign(new Error('分批改稿超出定点文字范围，原稿未变。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const numeric=s=>s.normalize('NFKC').match(/[-+−]?\d+(?:[.,]\d+)*/gu)??[]
const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
const credit=/©|署名|摄影[：:]|版权所有|许可协议|\bCC\s+(?:BY|0)\b/iu
export function makeCopySlots(input,issues){
 const doc=JSON.parse(input),blocks=new Map(doc.blocks.map((b,i)=>[b.id,i])),slots=[],seen=new Set()
 if(blocks.size!==doc.blocks.length||!issues.length)throw invalid()
 function add(value,address,issue,{mirror=null}={}){
  if(typeof value!=='string'||(typeof issue.statement==='string'&&value!==issue.statement)||
     publicCopyIssue(value,{strict:true})?.category!==issue.category||credit.test(value))return
  const key=JSON.stringify(address)
  if(seen.has(key))return
  seen.add(key);slots.push({id:'text-'+(slots.length+1),address,value,mirror,field:issue.field})
 }
 for(const issue of issues){
  if(!['汇报用语','调研安排'].includes(issue.category))throw invalid()
  if(issue.category==='调研安排'&&(typeof issue.statement!=='string'||!['节正文','页结论'].includes(issue.field)))throw invalid()
  const n=slots.length
  if(issue.target==='标题'&&issue.field==='报告标题')add(doc.reportTitle,['reportTitle'],issue)
  else if(issue.target==='标题'&&issue.field==='副标题')add(doc.editorial?.subtitle,['editorial','subtitle'],issue)
  else if(blocks.has(issue.target)&&issue.field==='节正文')add(doc.blocks[blocks.get(issue.target)].sectionText,['blocks',blocks.get(issue.target),'sectionText'],issue)
  else if(['页结论','页标题','表格内容'].includes(issue.field)){
   const m=String(issue.target).match(/^(outline-(\d{2})-\d+)-item-([1-9]\d*)$/u),idx=m&&blocks.get(m[1])
   if(idx==null)throw invalid()
   const p=Number(m[3])-1,item=doc.blocks[idx].items?.[p],path=['blocks',idx,'items',p]
   if(!item)throw invalid()
   if(issue.field==='页标题')add(item.title,[...path,'title'],issue)
   else if(issue.field==='表格内容'){
    for(const [i,text] of (item.table?.columns??[]).entries())add(text,[...path,'table','columns',i],issue)
    for(const [i,row] of (item.table?.rows??[]).entries())for(const [j,text] of row.entries())add(text,[...path,'table','rows',i,j],issue)
   }else{
    if(!Array.isArray(item.paragraphs))throw invalid()
    for(const [i,line] of item.paragraphs.entries()){
     const chapters=doc.editorial?.chapters??[]
     const ch=chapters.findIndex(c=>c.id===m[2])
     const first=doc.blocks.find(b=>b.id.startsWith('outline-'+m[2]+'-')&&b.publication!=='notes-only'&&b.items?.length)
     const mirror=p===0&&i===0&&first?.id===m[1]&&ch>=0&&chapters[ch].lead===line?['editorial','chapters',ch,'lead']:null
     add(line,[...path,'paragraphs',i],issue,{mirror})
    }
   }
  }else throw invalid()
  if(slots.length===n)throw invalid()
 }
 return {doc,slots}
}
export function applyCopySlots(plan,raw){
 const payload=JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))
 if(!payload||Object.keys(payload).length!==1||!Array.isArray(payload.edits)||payload.edits.length!==plan.slots.length)throw invalid()
 const edits=new Map(payload.edits.map(x=>[x?.id,x]))
 const next=structuredClone(plan.doc)
 for(const {id,address,value,mirror,field} of plan.slots){
  const replacement=edits.get(id)
  if(!replacement||Object.keys(replacement).length!==2||!Object.hasOwn(replacement,'text'))throw invalid()
  const text=replacement.text
  if(typeof text!=='string'||text.trim()!==text||text.length<Math.min(4,value.length)||text.length>Math.max(60,value.length*2)||
     text===value||!same(numeric(value),numeric(text))||publicCopyIssue(text,{strict:true})||
     (mirror&&[...text].length>80)||(['页标题','报告标题'].includes(field)&&/[。！？?!；;\n\r]/u.test(text)))throw invalid()
  for(const path of [address,...(mirror?[mirror]:[])]){
   let row=next
   for(const part of path.slice(0,-1))row=row[part]
   if(row[path.at(-1)]!==value)throw invalid()
   row[path.at(-1)]=text
  }
 }
 return JSON.stringify(next)
}
