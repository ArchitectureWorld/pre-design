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
 return same(immutable(target),immutable(next))
}
