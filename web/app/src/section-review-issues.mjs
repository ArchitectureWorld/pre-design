import {createRequire} from 'node:module'
import {z} from 'zod'
import {canonical} from './dossier/contract.mjs'
import {decodeLayoutResponse} from './layout-library/response.mjs'
import {researchFindingsSchema} from './research-matrix.mjs'

const {parseDocument}=createRequire(new URL('../../worker/package.json',import.meta.url))('yaml')
const nonempty=max=>z.string().min(1).max(max).refine(value=>value.trim().length>0)
export const reviewDecision=z.enum(['pass','revise','blocked'])
const exactEcho=options=>z.array(z.string()).length(options.length).refine(values=>values.every((v,i)=>v===options[i])).optional()
export const reviewEchoFields={validFindingStatuses:exactEcho(researchFindingsSchema.element.shape.status.options),
 validReviewDecisions:exactEcho(reviewDecision.options)}
const invalid=message=>Object.assign(new Error(message),{code:'SECTION_INVALID',statusCode:409})

const normalizeKey=key=>key.toLowerCase().replace(/[ _-]/gu,'')
const reserved=new Set(['__proto__','prototype','constructor','toJSON','toString','valueOf'])
const fieldName=key=>typeof key==='string'&&key.length<=80&&/^[\p{L}][\p{L}\p{N}_. -]*$/u.test(key)&&!reserved.has(key)
function boundedValue(v,depth=0){
 if(v===null||typeof v==='boolean')return true
 if(typeof v==='number')return Number.isFinite(v)
 if(typeof v==='string')return v.length<=2000
 if(depth>3)return false
 if(Array.isArray(v))return v.length<=80&&v.every(item=>boundedValue(item,depth+1))
 if(!v||Object.getPrototypeOf(v)!==Object.prototype)return false
 const keys=Object.keys(v)
 return keys.length<=32&&keys.every(k=>fieldName(k)&&boundedValue(v[k],depth+1))
}
const textValue=v=>typeof v==='string'&&v.trim().length>0
const objectValue=v=>!!v&&typeof v==='object'&&!Array.isArray(v)
const labels={id:'问题编号',evidenceIndexes:'依据编号',quote:'依据原话',reason:'理由',fix:'修订建议',type:'类型',severity:'程度',original:'原话',
 location:'位置',source:'依据',problem:'问题',action:'处理',conclusion:'原结论',suggestion:'建议',finding:'审核发现',revision:'修订要求',description:'问题说明',message:'意见',nextStep:'后续建议'}
const principal=new Set(['problem','finding','reason','message','issue','description','observation','concern','explanation','rationale','comment','问题','发现','审查意见','意见','原因','理由','说明'])
const targetKeys=['location','original','conclusion','target','subject','topic','source','位置','原话','对象']
const secondary=new Set(['id','type','severity','priority','action','status','target','topic','subject','source','original','location','conclusion','fix','suggestion','revision','nextstep','quote','tags'])
const indicesKeys=new Set(['evidenceindexes','evidenceindices','evidenceindex','sourceindexes','sourceindices','sourceindex'])
const protectedKey=k=>['taskid','candidatehash','platformgate','adoptedcandidate','qualification','scopereview','issuedetails','reviewdetails','modelissues',
 'validfindingstatuses','validreviewdecisions','execution','sourceattemptid','sourcejobid','policyrevision','proof','replayedreview','issues','candidates','candidate'].includes(k)||
 /(?:decision|verdict|override|approval|裁决|决定|覆盖决定)$/u.test(k)
function nestedObjects(value,visit){
 if(Array.isArray(value))for(const item of value)nestedObjects(item,visit)
 else if(objectValue(value))visit(value)
}
function checkControlFields(record,decision){
 for(const [key,value] of Object.entries(record)){
  const k=normalizeKey(key)
  if(protectedKey(k))throw invalid('附加审核字段包含另一项决定、候选或运行控制字段。')
  if(['action','type','status','assessment','outcome','recommendation','结论','处理'].includes(k)&&typeof value==='string'){
   const stated=value.trim().toLowerCase()
   if(reviewDecision.options.includes(stated)&&stated!==decision)throw invalid('审核问题中的处理决定与本次审核决定冲突。')
  }
  nestedObjects(value,child=>checkControlFields(child,decision))
 }
}
function professionalIssue(v){
 if(!objectValue(v)||!boundedValue(v)||Buffer.byteLength(JSON.stringify(v))>16000)return false
 const entries=Object.entries(v),anchor=targetKeys.some(k=>textValue(v[k]))
 // Descriptive field names can vary by discipline. A novel label needs a target as well as substantive text.
 const hasIssue=entries.some(([k,x])=>principal.has(normalizeKey(k))&&textValue(x))||
  anchor&&entries.some(([k,x])=>!secondary.has(normalizeKey(k))&&textValue(x))
 if(!hasIssue)return false
 for(const [k,value] of entries){
  if(Object.hasOwn(labels,k)&&k!=='evidenceIndexes'&&k!=='source'&&!textValue(value))return false
  if(k==='source'&&!textValue(value)&&!objectValue(value))return false
 }
 return !(v.original&&v.conclusion&&v.original!==v.conclusion)
}
const additional=z.record(z.string(),z.unknown()).refine(v=>boundedValue(v)&&Buffer.byteLength(JSON.stringify(v))<=16000)
export const reviewDetailsSchema=additional
export const reviewIssue=z.union([nonempty(800),additional.refine(professionalIssue)])

const norm=s=>s.replace(/\r\n/g,'\n')
function locatedQuote(e,start,end,quote){
 if(typeof e.quote!=='string'||!Number.isInteger(e.startLine)||!Number.isInteger(e.endLine)||e.startLine>start||e.endLine<end)return false
 const body=norm(e.quote)
 if(e.startLine===start&&e.endLine===end)return body.includes(quote)
 const lines=body.split('\n')
 return lines.length===e.endLine-e.startLine+1&&lines.slice(start-e.startLine,end-e.startLine+1).join('\n').includes(quote)
}
const sourceObjects=new Set(['source','sources','evidence','evidencereference','evidencereferences','sourcereference','sourcereferences'])
function checkBindings(record,evidence,conclusions,allowed=evidence,sourceObject=false){
 let candidates=allowed,indices
 for(const [key,value] of Object.entries(record)){
  const k=normalizeKey(key)
  if(!indicesKeys.has(k))continue
  const ids=k.endsWith('index')?[value]:value
  if(!Array.isArray(ids)||!ids.length||ids.length>80||new Set(ids).size!==ids.length||ids.some(i=>!Number.isInteger(i)||i<0||!allowed.includes(evidence[i]))||
   indices&&canonical(indices)!==canonical(ids))throw invalid('审核问题所列依据编号不在冻结表中或彼此冲突。')
  indices=ids;candidates=ids.map(i=>evidence[i])
 }
 const refKeys={sourceid:['sourceId','materialId'],materialid:['materialId'],sourcehash:['sourceHash','contentHash'],contenthash:['contentHash','sourceHash'],sourceurl:['url'],evidenceurl:['url']}
 for(const [key,value] of Object.entries(record)){
  const k=normalizeKey(key),inside={id:refKeys.sourceid,url:['url'],hash:refKeys.contenthash,sha256:refKeys.contenthash}
  const fields=refKeys[k]??(sourceObject?inside[k]:undefined)
  if(!fields)continue
  candidates=candidates.filter(e=>typeof value==='string'&&fields.some(field=>e[field]===value))
  if(!candidates.length)throw invalid('审核问题声明的来源标识、链接或哈希与冻结依据不同。')
 }
 if(Object.hasOwn(record,'quote')&&(!textValue(record.quote)||!candidates.some(e=>typeof e.quote==='string'&&norm(e.quote).includes(norm(record.quote)))))
  throw invalid('审核问题的原引文不在所指的冻结依据中。')
 if(typeof record.source==='string'){
  for(const ref of record.source.matchAll(/(?:\bevidence|证据)\s*\[([^\]]*)\]/giu)){
   for(const part of ref[1].split(/[,，、]/u)){
    const range=/^\s*(\d+)(?:\s*[-–—至]\s*(\d+))?\s*$/u.exec(part)
    if(!range)throw invalid('审核依据中的显式编号格式不清楚。')
    const low=Number(range[1]),high=Number(range[2]??range[1])
    if(low>high||high>=evidence.length||high-low>=80)throw invalid('审核依据中的编号超出冻结来源表。')
    for(let i=low;i<=high;i++)if(!candidates.includes(evidence[i]))throw invalid('审核依据编号与声明的来源身份不同。')
   }
  }
  const m=/^第\s*(\d+)(?:\s*(?:—|–|-|至|到|~|～)\s*(\d+))?\s*行\s*[:：]\s*([\s\S]+)$/u.exec(record.source.trim())
  if(m){
   const start=Number(m[1]),end=Number(m[2]??m[1])
   if(start<1||start>end||!candidates.some(e=>locatedQuote(e,start,end,norm(m[3]))))throw invalid('审核意见注明的原文与冻结资料行号不符。')
  }
 }
 if(typeof record.location==='string')for(const m of record.location.matchAll(/(?:^|[.\s/])conclusions\[(-?\d+)\]/gu)){
  if(!conclusions[Number(m[1])])throw invalid('审核问题指向候选中不存在的结论。')
 }
 for(const [key,value] of Object.entries(record))nestedObjects(value,child=>checkBindings(child,evidence,conclusions,candidates,sourceObjects.has(normalizeKey(key))))
}
export function validateReviewCitations(issues,taskId,evidence=[],conclusions=[]){
 const ids=new Set()
 for(const issue of issues){
  if(typeof issue==='string')continue
  if(Object.hasOwn(issue,'id')){
   const anchored=/^(outline-\d{2}-\d+)(?:-|$)/u.exec(issue.id)
   if(!textValue(issue.id)||issue.id.length>180||ids.has(issue.id)||anchored&&anchored[1]!==taskId)throw invalid('审核问题标识重复或指向其他节。')
   ids.add(issue.id)
  }
  checkBindings(issue,evidence,conclusions)
 }
}
export function retainedReviewDetails(extra,decision,evidence,conclusions){
 if(!Object.keys(extra).length)return undefined
 const checked=additional.safeParse(extra)
 if(!checked.success)throw invalid('审核附注超过可读范围。')
 checkControlFields(extra,decision);checkBindings(extra,evidence??[],conclusions??[])
 return extra
}
export function decodeSectionReviewDocument(raw){
 const value=decodeLayoutResponse(raw)
 let json=raw.trim()
 try{JSON.parse(json)}catch{
  const fence=/(?:^|\n)[ \t]*`{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*`{3}[ \t]*(?=\r?\n|$)/iu.exec(json)
  if(!fence)throw Error('缺少唯一审核文档')
  json=fence[1]
 }
 if(!objectValue(value)||Object.keys(value).some(k=>!fieldName(k))||Object.keys(value).length>32||
   Array.isArray(value.issues)&&value.issues.some(issue=>objectValue(issue)&&!boundedValue(issue))||
   Object.entries(value).some(([k,v])=>!['issues','taskId','candidateHash','decision','validFindingStatuses','validReviewDecisions'].includes(k)&&!boundedValue(v))||
   parseDocument(json,{schema:'json',uniqueKeys:true,strict:true}).errors.length)throw Error('审核文档字段冲突')
 return value
}
const issueOrder=['id','type','severity','original','location','conclusion','source','finding','problem','reason','action','suggestion','revision','fix']
const citationOrder=['id','type','severity','location','original','conclusion','evidenceIndexes','quote','reason','problem','finding','fix','suggestion','revision','action']
function describe(record,order){
 const keys=[...order.filter(k=>Object.hasOwn(record,k)),...Object.keys(record).filter(k=>!order.includes(k)).sort()]
 return keys.map(k=>(labels[k]??k)+' · '+(typeof record[k]==='string'?record[k]:canonical(record[k]))).join('\n')
}
export function reviewFeedback(decision,originalIssues,details){
 if(details)checkControlFields(details,decision)
 const structured=originalIssues.some(issue=>typeof issue!=='string')||!!(details&&originalIssues.length)
 const issues=originalIssues.map(issue=>{
  if(typeof issue==='string')return issue.trim()
  checkControlFields(issue,decision)
  return describe(issue,Object.hasOwn(issue,'evidenceIndexes')?citationOrder:issueOrder)
 })
 if(details&&issues.length)issues[0]+='\n审核附注\n'+describe(details,[])
 return {issues:issues.map(issue=>issue.trim()),...(structured?{issueDetails:originalIssues}:{})}
}
