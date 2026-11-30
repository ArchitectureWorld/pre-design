import {casePublicationTier,preferredCaseSites,supplementaryCaseHosts} from './case-source-priority.mjs'
import {z} from 'zod'
import {createHash} from 'node:crypto'

const text=max=>z.string().trim().min(1).max(max)
export const policySourceSchema=z.object({
 url:text(2048),title:text(180),publisher:text(100),publishedDate:text(80),
 scope:text(180),quote:text(1600),summary:text(500),status:text(180),
}).strict()
export const publicSourceSchema=policySourceSchema.extend({topic:z.enum(['site','market','industry','benchmark','delivery'])})
const normalize=value=>String(value).replace(/\s/gu,'')

export function officialPolicyUrl(value){
 try{
  const u=new URL(value)
  return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.port
   &&(u.hostname==='gov.cn'||u.hostname.endsWith('.gov.cn'))
 }catch{return false}
}
export const reportWebSourceRule='政策、统计和其他项目公开资料采用 gov.cn 及其子域名。竞品与案例按独立优先顺序检索。'
 +'首批针对建筑类型、场景、运营机制使用站点限定查询，优先检索 '+preferredCaseSites.map(site=>site.name+'（'+site.hosts.join('、')+'）').join('、')+' 的真实项目发布页。'
 +'例如分别使用 site:archdaily.com、site:gooood.cn、site:dezeen.com 结合项目关键词；中文也可用 site:archdaily.cn。先读可比建成项目的设计说明和实景。'
 +'设计平台缺少运营、活动、效果或实景证据，或原文无法读取时，再用政府、项目发布方、权威媒体和评估机构的已登记页面补足。补充来源包括 '+supplementaryCaseHosts.join('、')+'。'
 +'逐案核对项目说明、可区分的实景以及实际活动或运营；该案例具备可用证据时进入比较和写稿，其他尚缺的方向继续按优先级检索。'
 +'逐条区分设计方自述、报道观察和经过验证的数据，媒体报道不作为法规条文依据。'

const sourceAllowed=(source,kind)=>officialPolicyUrl(source.url)
 ||kind==='official_public'&&source.topic==='benchmark'&&!!casePublicationTier(source.url)

function validRead(read){
 return typeof read.text==='string'&&read.contentHash===createHash('sha256').update(read.text).digest('hex')
}

export function verifiedPolicyExcerpt(entry,evidence,reads){
 if(entry?.kind!=='official_public'||!officialPolicyUrl(entry.url)||!entry.quote?.trim()||!entry.contentHash)return false
 if(!evidence.some(policy=>policy.kind==='official_policy'&&policy.url===entry.url&&policy.contentHash===entry.contentHash))return false
 return reads.some(read=>read.url===entry.url&&read.contentHash===entry.contentHash&&validRead(read)&&normalize(read.text).includes(normalize(entry.quote)))
}

export function reportReadUrls(reads){
 return [...new Set(reads.filter(read=>validRead(read)&&(officialPolicyUrl(read.url)||casePublicationTier(read.url))).map(read=>read.url))].slice(0,32)
}

function verifiedSources(sources,reads,schema,kind){
 const unique=new Map(),issues=[]
 for(const [index,raw] of sources.entries()){
  const source=schema.parse(raw),topic=source.topic??'policy'
  const candidates=reads.filter(r=>r.url===source.url&&validRead(r)),quote=normalize(source.quote)
  const read=quote.length>=12&&candidates.find(r=>normalize(r.text).includes(quote))
  const message=!sourceAllowed(source,kind)?'公共依据须来自可核对的官方原文或已登记的案例发布页。'
   :!candidates.length?'官方链接缺少本次网页原文读取收执。'
   :!read?'官方引用与实际读取的原文不匹配。':null
  if(message){
   issues.push({index,field:kind==='official_policy'?'policySources':'externalSources',url:source.url,topic,message})
   continue
  }
  const key=source.url+'\n'+source.quote
  if(unique.has(key))continue
  unique.set(key,{...source,kind,...(source.topic==='benchmark'?{sourceTier:casePublicationTier(source.url)??'supplementary'}:{}),filename:source.title,
   locator:[source.publisher,source.publishedDate,source.scope].join(' · '),
   sourceId:(kind==='official_policy'?'policy:':'public:')+createHash('sha256').update(key).digest('hex'),
   contentHash:read.contentHash,retrievedAt:read.retrievedAt,snapshot:read.text,
  })
 }
 if(issues.length){
  const {url,topic,message}=issues[0]
  throw Object.assign(new Error(message),{code:'WORKFLOW_POLICY_INVALID',statusCode:409,workflowSourceIssue:{url,topic},workflowSourceIssues:issues})
 }
 return [...unique.values()]
}

export const verifiedPolicySources=(sources,reads)=>verifiedSources(sources,reads,policySourceSchema,'official_policy')
export const verifiedPublicSources=(sources,reads)=>verifiedSources(sources,reads,publicSourceSchema,'official_public')
