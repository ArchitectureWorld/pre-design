import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
const source=await readFile(new URL('../src/preview-measured-claims.mjs',import.meta.url),'utf8')
const stubs=`
import {fitNativeTableClaimCapacity} from '${new URL('../src/preview-claim-capacity.mjs',import.meta.url).href}';
import {fitMeasuredSplitLeadGap} from '${new URL('../src/preview-table-pagination.mjs',import.meta.url).href}';
const fitMeasuredPreviewMatrix=async()=>null;
const resolvePage=({page,measuredCompactTable})=>{
 if(!measuredCompactTable)throw Error('Expected existing compact resolver');
 return {renderer:'pre-design-native-html-v2.0',platformStructuredDefault:true,theme:page.nativeLayout.theme};
};
`
const {fitMixedSourcePreview}=await import('data:text/javascript;base64,'+Buffer.from(stubs+source.replace(/^import .*$/gm,'')).toString('base64'))
const conf={global:null,globalOverrides:{},local:{},manual:{},contentMappings:{}}
const legacy={renderer:'pre-design-native-html-v1.0',theme:{bodySize:30},layout:{kind:'table',slots:[]}}
const compact={renderer:'pre-design-native-html-v2.0',theme:{bodySize:30},platformStructuredDefault:true,layout:{kind:'composition'}}
const parent={id:'p',blockId:'b',itemId:'item',nativeLayout:compact,item:{title:'Two routes',table:{columns:['premise','A','B'],rows:[[1,2,3],[4,5,6],[7,8,9],[10,11,12]]},paragraphs:['Reader-facing first paragraph','Reader-facing second paragraph'],evidenceIndexes:[2,7]}}
const first={...parent,nativeLayout:legacy,item:{...parent.item,table:{...parent.item.table,rows:parent.item.table.rows.slice(0,2)}},tablePart:{sourcePageId:'p',part:1,parts:2,rowStart:0,rowEnd:2}}
const second={...parent,id:'p-table-2',item:{...parent.item,paragraphs:[],table:{...parent.item.table,rows:parent.item.table.rows.slice(2)}},tablePart:{sourcePageId:'p',part:2,parts:2,rowStart:2,rowEnd:4}}
function overflow(slot){
 return Object.assign(new Error(slot+' overflows'),{code:'LAYOUT_PAGE_UNFIT',pageIssues:[{pageId:'p',code:'overflow',slot,clientHeight:90,scrollHeight:225,clientWidth:1440,scrollWidth:1440}]});
}
async function verify(pages){
 if(pages[0].nativeLayout.renderer===legacy.renderer)throw overflow('claim');
 return {pageCount:pages.length};
}
test('measured split can reflow the first part without editing its copy, evidence or any row',async()=>{
 const out=await fitMixedSourcePreview([parent],overflow('table'),conf,undefined,verify,()=>[first,second]);
 assert.deepEqual(out.pages.map(p=>p.item),[first.item,second.item]);
 assert.deepEqual(out.pages.flatMap(p=>p.item.table.rows),parent.item.table.rows);
 assert.equal(out.pages[0].nativeLayout.renderer,compact.renderer);
 assert.deepEqual(out.pages[1],second);
});
test('a caller-supplied tablePart cannot enter the locally measured split-lead fallback',async()=>{
 await assert.rejects(fitMixedSourcePreview([first,second],overflow('claim'),conf,undefined,verify,()=>{throw Error('unexpected split')}),/claim overflows/);
});
test('the compact fallback still refuses a page with explicitly bound layout',async()=>{
 const bound={...conf,manual:{p:{layoutId:'manual'}}}
 await assert.rejects(fitMixedSourcePreview([parent],overflow('table'),bound,undefined,verify,()=>[first,second]),/claim overflows/);
});

