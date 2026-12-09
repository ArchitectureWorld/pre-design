import test from 'node:test';
import assert from 'node:assert/strict';
import {wrapChainGraphic} from '../src/wrapped-chain.mjs';
const d={title:'工序',purpose:'sequence',direction:'horizontal',nodes:Array.from({length:6},(_,i)=>({id:'n'+i,label:'环节'+i})),
 edges:Array.from({length:5},(_,i)=>({from:'n'+i,to:'n'+(i+1)}))};
const fit={width:1432,height:385},theme={font:'Noto Sans',route:'#0d5c64',surface:'#f5fbfa',accentSurface:'#dce8e6',secondaryRoute:'#687c7c'};
test('case independent: widen eligible labels without skipping or reversing a relation',()=>{
 const x=wrapChainGraphic({...d,nodes:[...d.nodes].reverse()},theme,fit,27);
 assert.ok(x.labelCssPx>=32);
 const s=Buffer.from(x.asset.dataUrl.split(',')[1],'base64').toString();
 assert.match(s,/data-wrap="true"/u);
 assert.deepEqual([...s.matchAll(/data-relation="([^"]+)"/gu)].map(m=>m[1]),d.edges.map(e=>e.from+':'+e.to));
 assert.deepEqual([...s.matchAll(/<text[^>]*>([^<]+)<\/text>/gu)].map(m=>m[1]),d.nodes.map(e=>e.label));
});
test('reject labels that would be lost, tricky graph variants, insufficient gain or unsupported palette',()=>{
 for(const x of [{...d,purpose:'spatial'},{...d,direction:'vertical'},null,
   {...d,edges:[...d.edges.slice(0,4),{from:'n0',to:'n5'}]},
   {...d,edges:[...d.edges.slice(0,4),{from:'n4',to:'n0'}]},
   {...d,edges:d.edges.map(e=>({...e,label:'人工复核'}))},
   {...d,nodes:d.nodes.map(x=>({...x,label:'很长的标题'.repeat(18)}))}]) assert.equal(wrapChainGraphic(x,theme,fit,27),null);
 assert.equal(wrapChainGraphic(d,theme,fit,42),null);
 assert.equal(wrapChainGraphic(d,{...theme,route:'url(https://example.test)'},fit,24),null);
});
