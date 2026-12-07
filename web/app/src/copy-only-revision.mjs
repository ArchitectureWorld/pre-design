import {isDeepStrictEqual as same} from 'node:util'
const prose=new Set(['title','paragraphs','points'])
const immutable=item=>Object.fromEntries(Object.entries(item).filter(([k])=>!prose.has(k)))
export function preservesCopyOnlyPage(previous,updated,blockId,itemId){
 const before=previous?.blocks?.find(b=>b.id===blockId)
 const candidate=updated?.blocks
 if(!before||!Array.isArray(candidate)||candidate.length!==1||candidate[0].id!==blockId)return false
 const [delta]=candidate
 if(delta.internalNotes?.some(n=>!(before.internalNotes??[]).includes(n)))return false
 const target=before.items?.find(i=>i.id===itemId),next=delta.items?.[0]
 if(!target||delta.items?.length!==1||next?.id!==itemId)return false
 return same(immutable(target),immutable(next))&&preservesCopyOnlyQuantities(target,next)
}

// A copy edit must preserve the association of number, unit, subject, time and
// qualification. Treat entire quantitative claims as immutable, not just their
// number tokens. Text outside those claims may still be edited normally.
const quantity=/\p{Nd}|[零〇一二两三四五六七八九十百千万亿]+(?:亿?万元|亿元|元|人民币|美元|年|月|日|天|小时|分钟|公里|千米|米|平方|立方|吨|亩|公顷|人|户|个|倍|成|%|％)|百分之/u
const joinedNumbers=/(\d),(?=\d{3}(?:\D|$))/gu
const withinRange=/(\d)\s*[-–—~～至]\s*(?=\d)/gu
const format=text=>text.normalize('NFKC')
 .replace(joinedNumbers,'$1').replace(/−/gu,'-').replace(withinRange,'$1~')
 .replace(/(?<=\d)\s+(?=[\p{Letter}%°])/gu,'')
 .replace(/(?<=[\p{Script=Han}])\s+(?=[\p{Script=Han}\d])/gu,'')
 .replace(/[ \t]+/gu,' ').trim()
function completeNumberedListMember(value){
 // Allow comma-delimited lists only when each member explicitly names its own
 // metric before the value. Dates, conditions and bare numeric fragments stay
 // linked to adjacent copy and are not released as independent list entries.
 return /^[\p{Script=Han}]{2,}(?:[+\-]?\d|百分之|[一二两三四五六七八九十百千万亿]+(?:元|米|亩|人|户))/u.test(value)
  && !/^(?:截至|截至目前|截止|截至当年|现状|约为|上升|下降|新增|减少|最高|最低|不少于|不超过|预计|约计|当年|同期|其中|分别|对应|期间|按照|依据|若|如果|在|自|由|较|比|第)/u.test(value)
}
const claims=text=>{
 if(typeof text!=='string')return []
 const normalized=format(text)
 return normalized.split(/[。！？!?；;\r\n]+/u).flatMap(sentence=>{
  const list=sentence.split(/[,，](?!\d{1,3}(?:[,.]|$))/u).map(value=>value.trim())
  return list.length>1&&list.every(completeNumberedListMember)?list:[sentence.trim()]
 }).filter(value=>quantity.test(value))
}
const sortedClaims=value=>value.flatMap(claims).sort()
export function preservesCopyOnlyQuantities(before,after){
 return same(sortedClaims([before.title]),sortedClaims([after.title]))&&
  same(sortedClaims([...(before.paragraphs??[]),...(before.points??[])]),sortedClaims([...(after.paragraphs??[]),...(after.points??[])]))
}
