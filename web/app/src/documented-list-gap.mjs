import {isDeepStrictEqual as same} from 'node:util'
const n=s=>typeof s==='string'?s.normalize('NFKC').replace(/\p{White_Space}+/gu,''):''
const hex=/^[a-f\d]{64}$/u
const scopes='(?:承雨|汇水|集水)(?:范围|区)'
const unbound=/^(承雨范围|汇水范围|集水范围|承雨区|汇水区|集水区)([1-9]\d?)村名称与(?:行政村名录|行政区划名录)的对应关系未取得可核对依据$/u
const label='[\\p{Script=Han}]{1,15}(?:村|社区)'
const listed=new RegExp('('+scopes+')(?:内)?涉及行政村共([1-9]\\d?)个[，,]?(?:包括|为)[:：]?('+label+'(?:、'+label+')+)(?![\\p{Script=Han}、])','gu')
const names=s=>[...n(s).matchAll(listed)].map(x=>({scope:x[1],qty:+x[2],names:x[3].split('、')}))
const one=(s,x)=>typeof s==='string'&&s.indexOf(x)>=0&&s.indexOf(x)===s.lastIndexOf(x)

// Only removes a redundant historical-list question. The linked fact, quoted
// names, time qualification and any unrelated gap remain byte-identical.
export function projectDocumentedListGap({candidate,verdict,digest}={}){
 const f=candidate?.finding
 if(!f||typeof digest!=='function'||verdict?.decision!=='revise'||verdict.modelDecision!=='revise'||
    verdict.platformGate||verdict.issues?.length!==1||!same(verdict.issues,verdict.modelIssues)||verdict.issueDetails?.length!==1||
    !Array.isArray(f.gaps)||!Array.isArray(f.conclusions)||!Array.isArray(candidate.evidence))return null
 const {candidateHash,...body}=candidate
 if(!hex.test(candidateHash??'')||digest(body)!==candidateHash)return null
 const issue=verdict.issueDetails[0],idx=/^finding\.gaps\[(0|[1-9]\d{0,2})\]$/u.exec(issue?.target??'')?.[1]
 const old=f.gaps[+idx],m=unbound.exec(n(issue?.original)),problem=n(issue?.problem)
 if(idx==null||!m||!one(old,issue.original)||f.gaps.filter(x=>typeof x==='string'&&x.includes(issue.original)).length!==1||
   typeof f.answer!=='string'||n(f.answer).includes(n(issue.original))||!/原文已(?:直接)?记载/u.test(problem)||
   !/应删除|建议删除/u.test(problem)||!Array.isArray(issue.evidenceIndexes)||issue.evidenceIndexes.length!==1||
   /现行(?:行政|名录)|现状实测|当前(?:权属|边界|村名)|法定|主管部门批复|现地测绘/u.test(old))return null
 const index=issue.evidenceIndexes[0],e=candidate.evidence[index],fp=old.match(/物理页\s*(\d+)/u)?.[1]
 if(!Number.isSafeInteger(index)||e?.kind!=='content'||!e.materialId||!fp||
   !Array.isArray(e.pages)||e.pages.length!==1||e.pages[0]!==+fp)return null
 const source=names(e.quote)
 if(source.length!==1||source[0].scope!==m[1]||source[0].qty!==+m[2]||source[0].names.length!==+m[2]||
   new Set(source[0].names).size!==+m[2])return null
 const cite=[...problem.matchAll(/“([^”]{1,160})”|「([^」]{1,160})」/gu)]
   .map(x=>x[1]??x[2]).filter(phrase=>n(e.quote).includes(phrase)&&same(names(phrase),source))
 if(cite.length!==1)return null
 const matches=f.conclusions.map((c,i)=>[c,i]).filter(([c])=>c?.kind==='fact'&&same(c.evidenceIndexes,[index])&&
  /记载/u.test(c.text??'')&&/文档时点|记载时点|非当前实测/u.test(c.text??'')&&
  new RegExp('物理页\\s*'+fp+'(?!\\d)','u').test(c.text)&&same(names(c.text),source))
 if(matches.length!==1)return null
 const clean={...body,finding:{...f,gaps:f.gaps.filter((_,i)=>i!==+idx)}}
 return {value:{...clean,candidateHash:digest(clean)},removedIndex:+idx,exactRemoved:old,citationIndex:index,
    documentedNames:source[0].names,confirmedHistoricalFactIndex:matches[0][1],sourcePage:+fp}
}
