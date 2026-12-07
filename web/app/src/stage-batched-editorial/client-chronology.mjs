import {isDeepStrictEqual as same} from 'node:util'
import {planSourceOnlyMediaCheck} from '../source-only-media-preflight.mjs'
import {assertProjectSourceMedia} from '../media-gate.mjs'
const invalid=()=>Object.assign(new Error('未找到可无损承接的旧时间轴，当前稿未改变。'),{code:'SOURCE_ONLY_MEDIA',statusCode:409})
// A legacy composition label by itself is not a composition asset. Convert
// only a sole, plain, fixed-order source timeline; never remove media.
export function prepareClientChronology(draft,photoIds){
 const opts={draft,photoIds,originForBlock:()=> 'retained',validatePage:assertProjectSourceMedia}
 const before=planSourceOnlyMediaCheck(opts)
 if(!before.findings.length)return draft
 if(before.findings.length!==1)throw invalid()
 const at=before.findings[0],b=draft.blocks.findIndex(x=>x.id===at.blockId),i=at.pagePosition-1,page=draft.blocks[b]?.items?.[i]
 if(!page?.timeline||page.presentation?.layout!=='composition'||page.pageRole||
  ['composition','qualitativeBasis','visualException','archetypeId'].some(k=>Object.hasOwn(page.presentation,k))||
  ['table','chart','diagram','figure','figures','illustration','illustrations','textBlocks'].some(k=>Object.hasOwn(page,k)))throw invalid()
 const normalized=structuredClone(draft);normalized.blocks[b].items[i].presentation.layout='table'
 const after=planSourceOnlyMediaCheck({...opts,draft:normalized,convertChronology:true})
 if(after.findings.length||after.conversions.length!==1||!same(after.conversions[0],
  {blockId:at.blockId,pagePosition:at.pagePosition,origin:at.origin}))throw invalid()
 const row=after.draft.blocks[b].items[i],{timeline,...original}=page,{table,...updated}=row
 if(!same({...original,presentation:{...original.presentation,layout:'table'}},updated)||
  !same(table.rows,timeline.events.map(e=>[e.label,e.description??''])))throw invalid()
 return after.draft
}
