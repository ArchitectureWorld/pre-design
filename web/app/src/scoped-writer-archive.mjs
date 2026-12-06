import {isDeepStrictEqual as equal} from 'node:util'
const without=(o,fields)=>Object.fromEntries(Object.entries(o??{}).filter(([k])=>!fields.has(k)))
const housekeeping=new Set(['blocks','research','id','jobId','version','createdAt','sourceDraftId','changedBlockId','changedItemId'])
const presentationOutput=['visualPolicy','generationMode','presentationBlocked']
const writingOnly=new Set(['writingOnlyRevision'])
export function scopedWriterArchiveOnly(record,scope){
 const {id,status,kind,payload:p,base,candidate:c,snapshotHash,taskInstructionSourceId}=record??{}
 if(!id||kind!=='workflow'||status!=='completed'||!p?.blockId||typeof p.text!=='string'||!p.text.trim()
    ||p.researchMatrix||p.sectionAgents||p.publicResearch||p.policyResearch||p.generatePresentation||p.allowAssumptions||p.noteTargets||p.sitePlan
    ||p.outlineVersion!==scope.version||p.outlineInputHash!==scope.inputHash
    ||taskInstructionSourceId!=='job:'+id||!scope.hashes.has(snapshotHash)
    ||!base?.id||base.id!==p.baseDraftId||base.id!==c?.sourceDraftId
    ||id!==c.jobId||base.version>=c.version||c.changedBlockId!==p.blockId
    ||base.outlineVersion!==scope.version||c.outlineVersion!==scope.version
    ||base.inputHash!==scope.inputHash||c.inputHash!==scope.inputHash
    ||!Array.isArray(base.blocks)||!Array.isArray(c.blocks)||base.blocks.length!==c.blocks.length
    ||base.research?.reviewStatus!=='approved'||c.research?.writingOnlyRevision!==true
    ||!equal(without(base.research,writingOnly),without(c.research,writingOnly))
    ||presentationOutput.some(k=>Object.hasOwn(c,k)&&!equal(c[k],base[k]))
    ||!equal(without(base,new Set([...housekeeping,...presentationOutput])),without(c,new Set([...housekeeping,...presentationOutput]))))return false
 const changes=base.blocks.map((block,i)=>({block,next:c.blocks[i]})).filter(({block,next})=>!equal(block,next))
 return changes.length===1&&changes[0].block.id===p.blockId&&changes[0].next?.id===p.blockId
}
