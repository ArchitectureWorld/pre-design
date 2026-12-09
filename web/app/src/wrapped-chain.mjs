import {createHash} from 'node:crypto';
const esc=s=>s.replace(/[&<>"']/gu,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[x]));
const cleanId=/^[a-z0-9_-]{1,64}$/iu, color=/^#[0-9a-f]{6}$/iu;
const labelWidth=z=>Array.from(z).reduce((n,x)=>n+(/[\x20-\x7e]/u.test(x)?17.5:24),0);
export function wrapChainGraphic(d,theme,fit,oldLabelCssPx){
 if(d?.purpose!=='sequence'||d.direction!=='horizontal'||!Array.isArray(d.nodes)||d.nodes.length<5||d.nodes.length>8||
 !Array.isArray(d.edges)||d.edges.length!==d.nodes.length-1||
 ![fit?.width,fit?.height,oldLabelCssPx].every(x=>Number.isFinite(x)&&x>0)||
 !['route','surface','accentSurface','secondaryRoute'].every(k=>typeof theme?.[k]==='string'&&color.test(theme[k]))||
 typeof theme.font!=='string'||!/^[\p{L}\p{N} ,_-]{1,80}$/u.test(theme.font))return null;
 const ids=new Map(),next=new Map(),incoming=new Set();
 for(const node of d.nodes){
  if(typeof node?.id!=='string'||!cleanId.test(node.id)||ids.has(node.id)||typeof node.label!=='string'||
     !node.label.trim()||node.label.length>35||/[\p{Cc}\p{Cf}]/u.test(node.label)||labelWidth(node.label)>252)return null;
  ids.set(node.id,node);
 }
 for(const e of d.edges){
  if(!ids.has(e?.from)||!ids.has(e?.to)||e.from===e.to||next.has(e.from)||incoming.has(e.to)||(e.label!=null&&(typeof e.label!=='string'||e.label.trim())))return null;
  next.set(e.from,e.to);incoming.add(e.to);
 }
 const roots=[...ids.keys()].filter(id=>!incoming.has(id));if(roots.length!==1)return null;
 const order=[];let cursor=roots[0];const seen=new Set();
 while(cursor&&!seen.has(cursor)){order.push(cursor);seen.add(cursor);cursor=next.get(cursor);}
 if(cursor||order.length!==ids.size)return null;
 const split=Math.ceil(order.length/2), bw=Math.max(190,...[...ids.values()].map(x=>labelWidth(x.label)+44));
 const bh=70,gap=45,margin=40,y0=24,y1=150, w=2*margin+split*bw+(split-1)*gap,h=y1+bh+24;
 const scale=Math.min(fit.width/w,fit.height/h), labelCssPx=scale*24;
 if(labelCssPx<32||labelCssPx<oldLabelCssPx*1.15||h*scale/fit.height<.56)return null;
 const xy=i=>[margin+(i<split?i:split-1-(i-split))*(bw+gap),i<split?y0:y1];
 const lines=order.slice(1).map((id,j)=>{
  const [x,y]=xy(j),[nx,ny]=xy(j+1),fromRight=j<split;const loop=j===split-1;
  const mid=bh/2, pad=11, ax=fromRight?x+bw:x;
  const path=loop?'M'+ax+','+(y+mid)+' H'+(ax+23)+' V'+(ny+mid)+' H'+(nx+bw+pad):
   'M'+ax+','+(y+mid)+' H'+(fromRight?nx-pad:nx+bw+pad);
  return '<path data-relation="'+order[j]+':'+id+'"'+(loop?' data-wrap="true"':'')+' d="'+path+'" marker-end="url(#arrow)"/>';
 }).join('');
 const boxes=order.map((id,j)=>{
  const [x,y]=xy(j);return '<g><rect x="'+x+'" y="'+y+'" width="'+bw+'" height="'+bh+'" rx="8" fill="'+(j===0?theme.accentSurface:theme.surface)+'" stroke="'+theme.secondaryRoute+'" stroke-width="1.6"/><text x="'+(x+bw/2)+'" y="'+(y+bh/2)+'" dominant-baseline="central">'+esc(ids.get(id).label)+'</text></g>';
 }).join('');
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" role="img" font-family="'+esc(theme.font)+', sans-serif"><title>'+esc(typeof d.title==='string'?d.title:'流程图')+'</title><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10Z" fill="'+theme.route+'"/></marker></defs><g fill="none" stroke="'+theme.route+'" stroke-width="2.4" stroke-linejoin="round">'+lines+'</g><g fill="#162d32" font-size="24" text-anchor="middle" font-weight="600">'+boxes+'</g></svg>';
 return {labelCssPx,asset:{presentation:'elk-logic-diagram-v1',engine:'wrapped-chain',theme,
  dataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'),sha256:createHash('sha256').update(svg).digest('hex')}};
}

