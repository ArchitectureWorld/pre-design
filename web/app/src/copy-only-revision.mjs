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

const quantitative=text=>typeof text==='string'?
 (text.normalize('NFKC').match(/[+−-]?\p{Nd}+(?:,\p{Nd}{3})*(?:\.\p{Nd}+)?(?:\s*[-–—~～至]\s*\p{Nd}+(?:,\p{Nd}{3})*(?:\.\p{Nd}+)?)?\s*(?:%|°|平方千米|平方公里|平方米|立方米|万?亩|万?人|公里|千米|厘米|毫米|米|年|月|日|天|户|度|(?:km2|km|m2|m3|mm|cm|m|kV|MW|ha)(?![A-Za-z0-9]))?/giu)??[])
 .map(s=>s.replace(/[\s,]/gu,'').toLowerCase().replace(/−/gu,'-').replace(/(\d)[-–—~～至](?=\d)/gu,'$1~')):[]
const proseNumbers=item=>[item.title,...(item.paragraphs??[]),...(item.points??[])].flatMap(quantitative)
export function preservesCopyOnlyQuantities(before,after){
 const existing=new Set(proseNumbers(before))
 return proseNumbers(after).every(n=>existing.has(n))
}
