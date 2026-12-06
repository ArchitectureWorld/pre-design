import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export const focusArchiveFailure='每条页脚本须有一条本页结论、上屏要点及呈现方式。';
const failure=()=>Object.assign(new Error('此回执不是同一已冻结页的完整正式段落，不能恢复。'),{code:'WORKFLOW_ARCHIVE_FORMAT',statusCode:409});
const text=s=>typeof s==='string'&&s.trim().length>0;
const noMedia=i=>['figure','figures','illustration','illustrations','table','timeline','diagram','chart','textBlocks','caseStudy','pageRole'].every(k=>i[k]===undefined);
const keys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
// readResult is a native archived DSH response plus trusted receipt metadata.
// This recovers only the exact model bytes. The ordinary writer validator, frozen
// request match, authorization and atomic latest-draft write must also succeed.
export function proveFocusArchive({readResult,expectedHash,originalBlock,blockId,itemId}){
 const raw=readResult?.response;
 if(!text(raw)||Buffer.byteLength(raw)>128000||!Number.isInteger(readResult.eventCount)||readResult.eventCount<4||
    !Array.isArray(readResult.webReads)||readResult.webReads.length||
    createHash('sha256').update(raw).digest('hex')!==expectedHash||
    originalBlock?.id!==blockId||!Array.isArray(originalBlock.items))throw failure();
 const original=originalBlock.items.find(i=>i.id===itemId);
 if(!original||!noMedia(original))throw failure();
 let value;try{value=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''));}catch{throw failure();}
 if(!keys(value,['blocks'])||!Array.isArray(value.blocks)||value.blocks.length!==1)throw failure();
 const b=value.blocks[0];
 if(!keys(b,['id','items','internalNotes'])||b.id!==blockId||!Array.isArray(b.items)||b.items.length!==1)throw failure();
 const i=b.items[0];
 if(!keys(i,['id','title','paragraphs','points','presentation','evidenceIndexes'])||i.id!==itemId||!noMedia(i)||!text(i.title)||
    !Array.isArray(i.paragraphs)||i.paragraphs.length<1||i.paragraphs.length>2||!i.paragraphs.every(text)||
    !Array.isArray(i.points)||i.points.length||i.presentation?.layout!=='focus'||
    !Array.isArray(i.evidenceIndexes)||!i.evidenceIndexes.length||!isDeepStrictEqual(i.evidenceIndexes,original.evidenceIndexes))throw failure();
 return raw;
}
