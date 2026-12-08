import {isDeepStrictEqual as equal} from 'node:util'

const nonempty=value=>typeof value==='string'&&value.trim().length>0
const hidden=/^(?:资料来源|附件出处|原件位置|引用来源|原件定位|原文定位|引文出处|证据索引|资料引用)$/u
const media=['figure','figures','illustration','illustrations','timeline','diagram','chart','caseStudy']
// A layout-only conversion. No text is classified, scored, rewritten or discarded.
export function qualitativeChoiceMatrix(page,draft,expectedDigest,digest){
 const item=page?.item, table=item?.table, slots=page?.nativeLayout?.layout?.slots
 if(!item||page.finalVisual!==true||page.qualitativeComparisonVersion!==undefined||page.tablePart||
    page.contentMappingSource||page.protectedLayout||Object.keys(page.nativeAssets??{}).length||
    item.pageIntent?.relationship!=='comparison'||item.pageIntent.visualPriority!=='data'||
    item.pageRole==='transition'||item.presentation?.qualitativeBasis||media.some(key=>item[key]!==undefined)||
    !Array.isArray(item.evidenceIndexes)||!item.evidenceIndexes.length||
    table?.merges?.length||table?.headerMerges?.length||table?.columns?.length!==4||
    !table.columns.every(k=>nonempty(k)&&!hidden.test(k.trim()))||
    new Set(table.columns.map(k=>k.trim())).size!==4||
    !Array.isArray(table.rows)||table.rows.length<4||table.rows.length>8||
    !table.rows.every(row=>Array.isArray(row)&&row.length===4&&row.every(nonempty))||
    new Set(table.rows.map(row=>row[0].trim())).size!==table.rows.length||
    !Array.isArray(slots)||slots.filter(s=>s.role==='table'&&!s.binding).length!==1||
    page.nativeLayout.renderer!=='pre-design-native-html-v2.0'||
    page.nativeLayout.resourceRefs?.length||Object.keys(page.nativeLayout.manual??{}).some(k=>k!=='theme')||
    !/^[a-f0-9]{64}$/u.test(expectedDigest)||digest(item)!==expectedDigest)return null
 const blocks=draft?.blocks?.filter(b=>b.id===page.blockId)??[]
 const items=blocks.length===1?blocks[0].items?.filter(row=>row.id===page.itemId):null
 if(items?.length!==1||!equal(items[0],item))return null
 const tableColumns=[19,28,22,31]
 return {...page,qualitativeComparisonVersion:1,nativeLayout:{...page.nativeLayout,layout:{...page.nativeLayout.layout,
  slots:slots.map(s=>s.role==='table'?{...s,style:{...s.style,tableColumnWidths:tableColumns}}:s)}}}
}
export function preservesChoiceMatrix(previous,updated,revised){
 return !!(Array.isArray(previous)&&Array.isArray(updated)&&revised?.id&&previous.length===updated.length&&
   previous.filter(p=>p.id===revised.id).length===1&&updated.every((page,i)=>
    equal(page,previous[i].id===revised.id?revised:previous[i])))
}
