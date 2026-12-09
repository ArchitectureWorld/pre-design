import {createHash} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import {isDraftingAgendaHeading,publicCopyIssue} from './workflow-public-copy.mjs'
import {preservesCopyOnlyPage} from './copy-only-revision.mjs'
const sha=value=>createHash('sha256').update(value,'utf8').digest('hex')
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value)
const noTitle=({title,...rest})=>rest

// Pure content proof only. The caller must independently bind the authenticated
// archive, exact owner/project/failed job, frozen dossier and prior draft.
export function proveArchivedAgendaTitle({response,expectedHash,webReads,source,blockId,itemId}){
 if(typeof response!=='string'||Buffer.byteLength(response)>16000||sha(response)!==expectedHash||
    !Array.isArray(webReads)||webReads.length||!blockId||!itemId?.startsWith(blockId+'-item-'))return null
 const before=source?.blocks?.filter(b=>b.id===blockId)
 if(before?.length!==1)return null
 const old=before[0].items?.filter(i=>i.id===itemId)
 if(old?.length!==1||!isDraftingAgendaHeading(old[0].title))return null
 let parsed
 try{parsed=JSON.parse(response)}catch{return null}
 if(!object(parsed)||Object.keys(parsed).join()!=='blocks'||!Array.isArray(parsed.blocks)||parsed.blocks.length!==1)return null
 const [block]=parsed.blocks
 if(!object(block)||block.id!==blockId||Object.keys(block).some(k=>!['id','heading','items','internalNotes'].includes(k))||
    ('heading'in block&&block.heading!==before[0].title)||
    !Array.isArray(block.items)||block.items.length!==1||
    ('internalNotes'in block&&(!Array.isArray(block.internalNotes)||block.internalNotes.some(n=>typeof n!=='string'))))return null
 const [item]=block.items
 if(!object(item)||item.id!==itemId||typeof item.title!=='string'||item.title!==item.title.trim()||
    !item.title||[...item.title].length>36||old[0].title===item.title||publicCopyIssue(item.title,{heading:true})||
    !same(noTitle(item),noTitle(old[0]))||!preservesCopyOnlyPage(source,parsed,blockId,itemId))return null
 return {response:JSON.stringify(parsed),title:item.title}
}
