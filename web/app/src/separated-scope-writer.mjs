// Select only source-supported spatial claims; a candidate's narrative and
// proposal are not proof of containment. Reject ambiguity instead of guessing.
const n=s=>s.normalize('NFKC').replace(/\s+/gu,'')
const number=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
const factsWith=(facts,evidence,pat)=>{
 const matches=facts.filter(f=>pat.test(n(f.text))&&f.evidenceIndexes?.some(i=>pat.test(n(evidence[i]?.quote??''))))
 return matches.length===1?matches[0]:null
}
const rows='(?:行政村|村)'
const rangeRole='(?:承雨|集水|流域|服务|管理|行政|规划)范围(?:内)?(?:涉及|包括)(?:的)?'
export function pinSeparatedSpatialRoles(target,evidence){
 const old=n(target?.previous??'')
 const villages=[...old.matchAll(/(?<!\d)([1-9]\d{0,2})村/gu)]
 const length=[...old.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)km(?![\d²])/gu)]
 if(villages.length!==1||length.length!==1||!Array.isArray(target.facts)||!Array.isArray(target.factRefs)||!Array.isArray(evidence))return null
 const count=villages[0][1],km=length[0][1]
 const village=new RegExp(rangeRole+'(?:'+rows+'(?:共|计)?'+number(count)+'(?:个|处)|'+number(count)+'(?:个)?'+rows+')','u')
 const linear=new RegExp('(?:出库|出口)[^。；;]{0,100}(?:至|到|入)[^。；;]{1,75}(?<![\\d.])'+number(km)+'km(?![\\d²])','u')
 const supported=target.facts.map(f=>({...f,evidenceIndexes:target.factRefs.find(r=>r.index===f.index)?.evidenceIndexes??[]}))
 const vf=factsWith(supported,evidence,village),lf=factsWith(supported,evidence,linear)
 if(!vf||!lf||vf===lf)return null
 return {count,km,villageFact:vf.index,linearFact:lf.index}
}
export function separatedSpatialWords(text,proof){
 if(typeof text!=='string'||!proof)return false
 const v=n(text), count=number(proof.count),km=number(proof.km)
 const village=new RegExp(rangeRole+'(?:'+rows+'(?:共|计)?'+count+'(?:个|处)|'+count+'(?:个)?'+rows+')','u')
 const reach=new RegExp('(?:出库|出口)[^。；;]{0,100}(?:至|到|入)[^。；;]{1,75}(?<![\\d.])'+km+'km(?![\\d²])','u')
 if(new RegExp('(?:下游|沿线)(?:的)?'+count+'(?:个)?'+rows,'u').test(v))return false
 const split=v.split(/[。；;]/u)
 const vi=split.findIndex(s=>village.test(s)),ri=split.findIndex(s=>reach.test(s))
 return vi>=0&&ri>=0&&vi!==ri&&
   !new RegExp('(?:承雨|集水|流域|服务|管理|行政|规划)(?:面积|范围)[^。；;]{0,30}(?:包含|涵盖|含)[^。；;]{0,30}(?:'+km+'km|下游|出库)','u').test(v)
}
