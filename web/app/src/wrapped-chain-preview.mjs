import {createHash} from 'node:crypto';
import {wrapChainGraphic} from './wrapped-chain.mjs';
const rel=s=>[...s.matchAll(/data-relation="([^"<>]+)"/gu)].map(m=>m[1]).sort();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const digest=s=>createHash('sha256').update(s).digest('hex');
// Do not edit the old publication/page or modify its content/approval.
export function prepareWrappedChainPage(page,expectedAssetHash,theme){
 const l=page?.nativeLayout, m=l?.manual;
 const item=page?.item;
 if(!item?.diagram||item.table||item.figure||item.figures?.length||item.chart||item.timeline||
    l?.renderer!=='pre-design-native-html-v2.0'||l.platformReportLayout!=='relation'||l.layout?.kind!=='composition'||
    l.resourceRefs?.length||(m&&Object.keys(m).some(k=>k!=='theme'||Object.keys(m.theme??{}).length)))return null;
 const slots=l.layout.slots?.filter(s=>s.role==='diagram'),cv=l.canvas;
 if(slots?.length!==1)return null;
 const {x,y,w,h}=slots[0].rect??{};
 if(![x,y,w,h,cv?.width,cv?.height].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||
    x+w>1.001||y+h>1.001||cv.width<1||cv.height<1||cv.width>7680||cv.height>7680)return null;
 const old=page.nativeAssets?.generated?.diagram;
 if(old?.presentation!=='elk-logic-diagram-v1'||old.engine!=='elkjs'||old.sha256!==expectedAssetHash||
    typeof old.dataUrl!=='string'||old.dataUrl.length>2_000_000||!/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/u.test(old.dataUrl))return null;
 const oldSvg=Buffer.from(old.dataUrl.split(',')[1],'base64').toString(), dims=oldSvg.match(/<svg [^>]*?viewBox="0 0 ([.\d]+) ([.\d]+)"/u);
 if(digest(oldSvg)!==expectedAssetHash||!dims||!(+dims[1]>0&&+dims[2]>0)||!Array.isArray(item.diagram.edges))return null;
 const edges=rel(oldSvg);
 if(!same(edges,item.diagram.edges.map(e=>e.from+':'+e.to).sort()))return null;
 const fit={width:cv.width*w,height:cv.height*h},oldLabelCssPx=24*Math.min(fit.width/+dims[1],fit.height/+dims[2]);
 const result=wrapChainGraphic(item.diagram,theme,fit,oldLabelCssPx);
 if(!result||!same(edges,rel(Buffer.from(result.asset.dataUrl.split(',')[1],'base64').toString())))return null;
 return {oldLabelCssPx,nextLabelCssPx:result.labelCssPx,page:{...page,nativeAssets:{...page.nativeAssets,
  generated:{...page.nativeAssets.generated,diagram:result.asset}}}};
}
