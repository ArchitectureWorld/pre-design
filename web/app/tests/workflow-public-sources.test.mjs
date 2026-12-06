import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {verifiedPublicSources,verifiedPolicySources} from '../src/policy-evidence.mjs'
const url='https://example.gov.cn/public/river'
const text='该河道从北坡进入城镇，沿岸设置分段生态护岸和避洪通道。'
const read={url,text,contentHash:createHash('sha256').update(text).digest('hex'),retrievedAt:'2026-11-24T00:00:00Z'}
const value={url,title:'水环境治理公开信息',publisher:'区政府',publishedDate:'2026-01-02',scope:'该行政区',quote:text,summary:'公布本河段治理方式。',status:'部门发布，地域限定',topic:'site'}
test('官方公开事实独立于政策，必须绑定实际读到的页面和逐字原文',()=>{
 const [row]=verifiedPublicSources([value],[read])
 assert.equal(row.kind,'official_public')
 assert.equal(row.topic,'site')
 assert.equal(row.snapshot,text)
 assert.throws(()=>verifiedPublicSources([value],[]),/读取/)
 assert.throws(()=>verifiedPublicSources([{...value,quote:'看似真实但并不存在于原网页的一段说明。'}],[read]),/原文/)
 const {topic,...policy}=value
 assert.equal(verifiedPolicySources([policy],[read])[0].kind,'official_policy')
})

test('一并返回各条不合格引用，并允许同一URL的后续实际读取匹配摘录',async()=>{
 const {reportReadUrls,verifiedPublicSources}=await import('../src/policy-evidence.mjs')
 const {createHash}=await import('node:crypto')
 const exact='公共活动空间开放后由社区共同维护。'
 const base={url:'https://assemblestudio.co.uk/projects/sample',title:'社区项目',publisher:'设计机构',publishedDate:'2024',scope:'社区建筑',quote:exact,summary:'社区维护公共活动空间',status:'官方项目发布',topic:'benchmark'}
 const read=(url,text)=>({url,text,contentHash:createHash('sha256').update(text).digest('hex')})
 const receipts=[read(base.url,'网页标题和基础信息。'),read(base.url,exact),read('https://outside.example/page',exact)]
 assert.deepEqual(reportReadUrls(receipts),[base.url])
 assert.equal(verifiedPublicSources([base],receipts)[0].quote,exact)
 assert.throws(()=>verifiedPublicSources([{...base,url:'https://outside.example/page'},{...base,quote:'网页原文中不存在的公开介绍。'}],receipts),error=>{
  assert.deepEqual(error.workflowSourceIssues.map(issue=>issue.index),[0,1])
  assert.equal(error.workflowSourceIssues[1].message,'官方引用与实际读取的原文不匹配。')
  return true
 })
})
test('同一已核政策快照的公开摘录可引用，不同页、不同原文或未经政策登记均拒绝',async()=>{
 const {verifiedPolicyExcerpt}=await import('../src/policy-evidence.mjs')
 const snap='公布河道有关情况。'+text,contentHash=createHash('sha256').update(snap).digest('hex')
 const registered={kind:'official_policy',url,contentHash},excerpt={kind:'official_public',url,contentHash,quote:text},reads=[{url,text:snap,contentHash}]
 assert.equal(verifiedPolicyExcerpt(excerpt,[registered],reads),true)
 for(const changed of [{...excerpt,quote:'另一段原话'}, {...excerpt,url:url+'/x'}, {...excerpt,contentHash:'f'.repeat(64)}])assert.equal(verifiedPolicyExcerpt(changed,[registered],reads),false)
 assert.equal(verifiedPolicyExcerpt(excerpt,[],reads),false)
})
