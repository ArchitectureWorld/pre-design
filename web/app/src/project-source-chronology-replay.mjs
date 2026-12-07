import {isDeepStrictEqual} from 'node:util'
import {renderSourceChronologyAsTable} from './source-only-chronology.mjs'
import {planSourceOnlyMediaCheck} from './source-only-media-preflight.mjs'
import {assertProjectSourceMedia} from './media-gate.mjs'

const unsupported=()=>Object.assign(new Error('现有归档不能只靠等值年表转换恢复；原稿未变。'),{code:'SOURCE_ONLY_MEDIA_RECOVERY',statusCode:409})
const key=({blockId,pagePosition})=>JSON.stringify([blockId,pagePosition])
// A bounded archive projection, not a new authorization or a substitute for the
// complete reader-facing validator. Only compose-as-default is representational.
export function projectRetainedChronologies({original,merged,editedBlockIds,photoIds}) {
 if(!(editedBlockIds instanceof Set)||!Array.isArray(original?.blocks)||!Array.isArray(merged?.blocks))throw unsupported()
 const oldById=new Map(original.blocks.map(b=>[b.id,b]))
 const opts={draft:merged,photoIds,validatePage:assertProjectSourceMedia,
  originForBlock:id=>editedBlockIds.has(id)?'edited':'retained'}
 const {findings}=planSourceOnlyMediaCheck(opts)
 if(findings.length<1||findings.length>4||findings.some(f=>f.origin!=='retained'))throw unsupported()
 const targets=new Set(findings.map(key)),converted=new Set()
 const blocks=merged.blocks.map(b=>{
  if(!findings.some(f=>f.blockId===b.id))return b
  if(!isDeepStrictEqual(oldById.get(b.id),b))throw unsupported()
  return {...b,items:b.items.map((i,position)=>{
   const k=key({blockId:b.id,pagePosition:position+1})
   if(!targets.has(k))return i
   const p=i.presentation
   if(p?.layout!=='composition'||Object.keys(p).sort().join(',')!=='layout,note'||
     typeof p.note!=='string'||!p.note.trim()) throw unsupported()
   const withoutDefault={...i,presentation:{note:p.note}}
   const table=renderSourceChronologyAsTable(withoutDefault)
   if(table===withoutDefault)throw unsupported()
   const next={...table,presentation:{...p,layout:'table'}}
   assertProjectSourceMedia([{item:next}],photoIds)
   converted.add(k)
   return next
  })}
 })
 const draft={...merged,blocks}
 if(converted.size!==targets.size||planSourceOnlyMediaCheck({...opts,draft}).findings.length)throw unsupported()
 return {draft,positions:findings.map(({blockId,pagePosition})=>({blockId,pagePosition}))}
}
