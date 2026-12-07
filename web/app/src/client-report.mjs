import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {resolveBrowserExecutable} from '../../../src/report/browser-executable.ts'
import {renderWorkflowItem,reportHierarchy} from './workflow-content.mjs'
import {workflowResearchScope,researchScopeNote} from './workflow-research-delivery.mjs'

const run=promisify(execFile)
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

export function clientReportHtml(doc){
 const heading=(number,title)=>number?number+'　'+escape(title):escape(title)
 const editorial=doc.clientReport.editorial,index=reportHierarchy(doc).map(chapter=>({...chapter,sections:chapter.sections.filter(({block})=>block.publication!=='notes-only')})).filter(chapter=>chapter.sections.length)
 const chapterNames=new Map(editorial?.chapters.map(chapter=>[chapter.id,chapter.heading])??[])
 const contents=editorial?'<nav aria-label="目录"><h2>目录</h2><ol>'+index.map(chapter=>
  '<li><a href="#chapter-'+escape(chapter.id)+'">'+heading(chapter.number,chapterNames.get(chapter.id)??chapter.title)+'</a></li>').join('')+'</ol></nav>':''
 const chapters=index.map(chapter=>{
  const sections=chapter.sections.map(({block,number,items:entries})=>{
   const name=`<h3>${heading(number,(block.illustrative?'情景假设｜':'')+block.title)}</h3>`
   if(block.sectionText){
    const paragraphs=block.sectionText.split(/\n+/u).filter(Boolean)
    const body=paragraphs.map(line=>`<p>${escape(line)}</p>`).join('')
    return `<section>${name}${body}</section>`
   }
   const items=entries.map(({item,number:itemNumber,title:itemTitle})=>{
    const body=renderWorkflowItem(item,null,{visualOutput:true})
    const title=(entries.length>1||item.presentation)?`<h4>${heading(itemNumber,itemTitle)}</h4>`:''
    return `<div class="item">${title}${body}</div>`
   })
   return `<section>${name}${items.join('')}</section>`
  })
  return `<article id="chapter-${escape(chapter.id)}"><h2>${heading(chapter.number,chapterNames.get(chapter.id)??chapter.title)}</h2>${sections.join('')}</article>`
 })
 const title=escape(doc.clientReport.title),scopeNote=researchScopeNote(workflowResearchScope(doc.research))
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${title}</title><style>
 nav a{color:inherit;text-decoration:none}header .report-subtitle{font-size:13pt;color:#284b78}@page{size:A4;margin:16mm 19mm}*{box-sizing:border-box}body{margin:0;font:11pt/1.58 "Noto Sans CJK SC","Microsoft YaHei",sans-serif;color:#213046;overflow-wrap:anywhere}header{padding-bottom:4mm;border-bottom:2px solid #446392}h1{font-size:23pt;line-height:1.35;margin:0 0 2mm}time,small{font-size:8.5pt;color:#53647c}h2,h3,h4{break-after:avoid;line-height:1.45}h2{font-size:16pt;margin:4.5mm 0 1.5mm;color:#284b78}h3{font-size:13pt;margin:2.5mm 0 1mm}h4{font-size:11pt;margin:2.8mm 0 1mm}p,ul,ol{margin:1.2mm 0}p,li{orphans:2;widows:2}ul,ol{padding-left:1.4em}li{margin:.7mm 0}small{display:block;margin:.8mm 0 1.8mm}.sources{border-top:1px solid #cdd5df;margin-top:4mm}.sources li{font-size:9pt}
 main section,.sources{break-inside:avoid}sup{font-size:8pt;color:#53647c}
 </style></head><body><header><h1>${title}</h1>${editorial?'<p class="report-subtitle">'+escape(editorial.subtitle)+'</p>':''}${scopeNote?'<p>'+escape(scopeNote)+'</p>':''}<time>${escape(new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric'}).format(new Date(doc.createdAt)))}</time></header>${contents}<main>${chapters.join('')}</main></body></html>`
}

async function printReportPdf(markup,{timeout=45000}={}){
 const folder=await mkdtemp(join(tmpdir(),'pre-client-report-')),html=join(folder,'report.html'),pdf=join(folder,'report.pdf')
 try{
  await writeFile(html,markup,{mode:0o600})
  await run(resolveBrowserExecutable(),['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check','--no-pdf-header-footer','--user-data-dir='+join(folder,'profile'),'--print-to-pdf='+pdf,pathToFileURL(html).href],{timeout,maxBuffer:1024*1024})
  const data=await readFile(pdf)
  if(data.subarray(0,5).toString()!=='%PDF-')throw Error('empty PDF')
  return data
 }catch{throw Object.assign(new Error('汇报 PDF 暂未生成，请重试或检查 Chrome 打印服务。'),{statusCode:503})}
 finally{await rm(folder,{recursive:true,force:true,maxRetries:3}).catch(()=>{})}
}

export const clientReportPdf=doc=>printReportPdf(clientReportHtml(doc))

export function presentationPdf(html){
 const print='<style>@media print{.native-deck,.deck{width:100%!important;max-width:none!important}.workflow-visual-page{break-inside:avoid;break-after:page;margin:0!important}}</style>'
 return printReportPdf(html.replace('</head>',print+'</head>'),{timeout:180000})
}
