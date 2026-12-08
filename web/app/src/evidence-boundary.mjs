const absolute=/(?:目前|现阶段|当前)(?:均|全部|一律)?(?:不满足|未满足|无法实施|不具备实施条件)/gu
const limits=/(?:未提供|未收集|未见|缺少|没有)(?:可供复核的)?(?:当前|现行|近期|最新|实测)(?:相关)?(?:数据|资料|调查|测量|依据|记录|证明)|(?:未提供|没有提供|缺少)[^。；]{0,40}(?:当前|现行|近期|最新)(?:土地状态|现场状况|实施条件|调查数据|监测数据|测绘结果)|(?:仅|只)(?:反映|依据|记载|使用)[^。；，]{0,14}(?:历史|当期|原时点)/u
const uncertain=/(?:暂无依据认定|不能认定|不宜判断|无法确认|未核实|待核|如果|若|假设|一旦|条件成立后|资料不足以判断)/u
const edge=/(?:沿|贴近|邻接|毗邻|紧邻)[^。；，]{0,14}(?:边缘|边界|北侧|南侧|东侧|西侧|一侧|北缘|南缘|东缘|西缘)/u
const deduction=/可(?:落位|使用|利用|建设|布置)(?:空间|范围|面积)[^。；，]{0,9}(?:小于|少于|不足|减少|缩减|扣除)/gu
const overlap=/(?:测量|测绘|叠合|套合|实测|坐标|相交|重叠|占用)[^。；，]{0,16}(?:重叠|相交|占用|扣减|核减|平方米)/u
const signal=(raw,cites)=>raw.filter(i=>Number.isInteger(i)&&i>=0&&cites[i]?.kind==='content'&&typeof cites[i].quote==='string').slice(0,24);
const contexts=(text,pattern)=>[...text.matchAll(pattern)].map(m=>({match:m[0],prefix:text.slice(0,m.index).split(/[。；;，]/u).at(-1)}));
export function evidenceBoundaryHints(finding,cites){
 if(!finding||!Array.isArray(cites)||!Array.isArray(finding.conclusions))return [];
 const fields=finding.conclusions.flatMap((f,i)=>['fact','inference','proposal'].includes(f.kind)&&typeof f.text==='string'&&Array.isArray(f.evidenceIndexes)?[{text:f.text,target:'finding.conclusions['+i+']',evidenceIndexes:f.evidenceIndexes}]:[]);
 if(typeof finding.answer==='string')fields.push({text:finding.answer,target:'finding.answer',evidenceIndexes:[...new Set(fields.flatMap(f=>f.evidenceIndexes))]});
 const out=[];
 for(const f of fields){
  const available=signal(f.evidenceIndexes,cites);
  if(!available.length)continue;
  for(const h of contexts(f.text,absolute)){
   const index=available.filter(i=>limits.test(cites[i].quote));
   if(!uncertain.test(h.prefix)&&index.length&&!available.some(i=>cites[i].quote.includes(h.match)))out.push({target:f.target,original:h.match,evidenceIndexes:index.slice(0,4),reason:'unknown-is-not-unmet'});
  }
  for(const h of contexts(f.text,deduction)){
   const index=available.filter(i=>edge.test(cites[i].quote));
   if(!uncertain.test(h.prefix)&&index.length&&!available.some(i=>overlap.test(cites[i].quote)))out.push({target:f.target,original:h.match,evidenceIndexes:index.slice(0,4),reason:'adjacency-is-not-footprint-loss'});
  }
  if(out.length>=8)return out.slice(0,8)
 }
 return out;
}
