import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {proveFocusArchive} from './archive-focus-proof.mjs';
const blockId='outline-08-1',itemId=blockId+'-item-1', item=()=>({id:itemId,title:'主入口先承担访客集散',paragraphs:['拟议方案以公共空间的现有条件为起点，具体开放需确认。'],points:[],presentation:{layout:'focus',note:'准备复核图文对应'},evidenceIndexes:[0,2]});
function base(mutate=()=>{}){const x={blocks:[{id:blockId,items:[item()],internalNotes:[]}]},originalBlock={id:blockId,items:[item()]};mutate(x,originalBlock);const raw=JSON.stringify(x);return {readResult:{response:raw,webReads:[],eventCount:12},expectedHash:createHash('sha256').update(raw).digest('hex'),blockId,itemId,originalBlock};}
test('validates and returns completely unmodified archive bytes',()=>{const f=base();assert.equal(proveFocusArchive(f),f.readResult.response);});
for(const [label,fn] of [
 ['different page',x=>{x.blocks[0].items[0].id='outline-08-1-item-2';}],
 ['different source ordering',x=>{x.blocks[0].items[0].evidenceIndexes=[2,0];}],
 ['new citation',x=>{x.blocks[0].items[0].evidenceIndexes.push(1);}],
 ['new chart or other visible object',x=>{x.blocks[0].items[0].chart={};}],
 ['previous media not silently removed',(x,old)=>{old.items[0].diagram={};}],
 ['not the original shape failure',x=>{x.blocks[0].items[0].points=['要点'];}],
 ['not the focus layout',x=>{x.blocks[0].items[0].presentation.layout='points';}],
 ['additional page',x=>{x.blocks[0].items.push(item());}],
])test('rejects '+label,()=>assert.throws(()=>proveFocusArchive(base(fn)),/不能恢复/));
test('rejects web reads and response fingerprint changes',()=>{const f=base();
 assert.throws(()=>proveFocusArchive({...f,expectedHash:'0'.repeat(64)}),/不能恢复/);
 assert.throws(()=>proveFocusArchive({...f,readResult:{...f.readResult,webReads:[{}]}}),/不能恢复/);
});
