import {restoredSectionPrompt} from './restored-section-prompt.mjs'
export const missingRestoredPageLayoutError='每条页脚本须有本页判断与呈现方式；简稿使用一句结论和并列要点，深稿允许连续段落。'
const refuse=()=>Object.assign(new Error('只恢复同一章节原页缺失的呈现方式；原稿未修改。'),{code:'SOURCE_ONLY_EDITORIAL',statusCode:409})
const text=x=>typeof x==='string'&&x.trim().length>0
const refs=x=>Array.isArray(x)&&x.length>0&&x.every(i=>Number.isSafeInteger(i)&&i>=0)
export function archivedLayoutDefault(plan,response){
 if(!restoredSectionPrompt(plan))throw refuse()
 let patch
 try{patch=JSON.parse(response)}catch{throw refuse()}
 const id=plan.ids[0],b=patch?.blocks?.[0],item=b?.items?.[0]
 if(Object.keys(patch??{}).length!==1||!Array.isArray(patch.blocks)||patch.blocks.length!==1||
    b?.id!==id||Object.hasOwn(b,'publication')||Object.hasOwn(b,'missingData')||!text(b.heading)||!text(b.sectionText)||
    !refs(b.sectionEvidenceIndexes)||!Array.isArray(b.internalNotes)||!Array.isArray(b.items)||b.items.length!==1||
    item?.id!==id+'-item-1'||Object.hasOwn(item,'presentation')||!text(item.title)||
    !Array.isArray(item.paragraphs)||!item.paragraphs.length||!item.paragraphs.every(text)||
    !Array.isArray(item.points)||!refs(item.evidenceIndexes)||item.pageRole==='transition')throw refuse()
 item.presentation={layout:'focus',note:'分列本页的要点和适用条件。'}
 return JSON.stringify(patch)
}
