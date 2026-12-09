import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareWrappedChainPage} from '../src/wrapped-chain-preview.mjs';
const diagram={purpose:'sequence',direction:'horizontal',nodes:Array.from({length:6},(_,i)=>({id:'n'+i,label:'节点'+i})),
 edges:Array.from({length:5},(_,i)=>({from:'n'+i,to:'n'+(i+1)}))};
const svg='<svg viewBox="0 0 1266 96" font-family="Noto Sans">'+diagram.edges.map(x=>'<path data-relation="'+x.from+':'+x.to+'"/>').join('')+'</svg>';
const sha256=createHash('sha256').update(svg).digest('hex');
const page={id:'visual-page-f',item:{diagram,paragraphs:['原句保留。'],evidenceIndexes:[0]},
 nativeLayout:{renderer:'pre-design-native-html-v2.0',platformReportLayout:'relation',canvas:{width:1600,height:900},manual:{theme:{}},
 layout:{kind:'composition',slots:[{role:'diagram',rect:{w:.895,h:.427,x:.05,y:.46}}]}},
 nativeAssets:{generated:{diagram:{engine:'elkjs',presentation:'elk-logic-diagram-v1',dataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'),sha256}}}};
const theme={font:'Noto Sans',route:'#0d5c64',surface:'#f5fbfa',accentSurface:'#dce8e6',secondaryRoute:'#687c7c'};
test('pin SVG bytes, preserve original page copy and notes, require ≥15% gain',()=>{
 const a=prepareWrappedChainPage(page,sha256,theme);
 assert.ok(a.nextLabelCssPx>a.oldLabelCssPx*1.15);
 assert.equal(a.page.item,page.item);assert.equal(a.page.nativeLayout,page.nativeLayout);
 assert.equal(a.page.nativeAssets.generated.diagram.engine,'wrapped-chain');
});
test('does not accept stale image, another layout or chart companion',()=>{
 assert.equal(prepareWrappedChainPage(page,'0'.repeat(64),theme),null);
 assert.equal(prepareWrappedChainPage({...page,nativeLayout:{...page.nativeLayout,manual:{theme:{},slots:[]}}},sha256,theme),null);
 assert.equal(prepareWrappedChainPage({...page,item:{...page.item,table:{}}},sha256,theme),null);
});
