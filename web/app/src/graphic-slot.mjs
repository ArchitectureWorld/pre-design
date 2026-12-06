import {createHash} from 'node:crypto';
// Receives only prepareGraphicRepairs output, never request bodies or customer SVGs.
export async function applyVerifiedRepairs(prepared) {
 return prepared.map(x=>{
  if(!x.sourcePage||!x.repairs)return x;
  const page=x.sourcePage;
  const evidenceGraphics={...page.nativeAssets.evidenceGraphics};
  for(const [slot,{svg,kind,replacesSha256,sourceRefs}] of Object.entries(x.repairs)){
   if(page.nativeAssets.generated[slot]?.sha256!==replacesSha256||!Array.isArray(sourceRefs)||sourceRefs.length<2||
      typeof svg!=='string'||!svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')||Buffer.byteLength(svg)>65536)
    throw new TypeError('Invalid or stale verified graphic overlay');
   const dimensions=/viewBox="0 0 880 (\d{3})"/.exec(svg);
   if(!dimensions||+dimensions[1]<404||+dimensions[1]>532)throw new TypeError('Unexpected graphic bounds');
   const bytes=Buffer.from(svg);
   evidenceGraphics[slot]={kind:'evidence-graphic-v1',presentation:kind,replacesSha256,sourceRefs,format:'svg',width:880,height:+dimensions[1],
    sha256:createHash('sha256').update(bytes).digest('hex'),dataUrl:'data:image/svg+xml;base64,'+bytes.toString('base64')};
  }
  return {...page,nativeAssets:{...page.nativeAssets,evidenceGraphics}};
 });
}
