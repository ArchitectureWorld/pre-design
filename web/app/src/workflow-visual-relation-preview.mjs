import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createLogicGraphic} from './workflow-visual-vector.mjs';
import {mediaTheme} from './workflow-visual-theme.mjs';

const minTextPx=14;
const reject=message=>Object.assign(new Error(message),{statusCode:409,code:'WORKFLOW_RELATION_PREVIEW_UNAVAILABLE'});
const digest=text=>createHash('sha256').update(text).digest('hex');
const positive=n=>Number.isFinite(n)&&n>0;
const attrs=(svg,key)=>[...svg.matchAll(new RegExp(' '+key+'="([^"]+)"','g'))].map(m=>m[1]).sort();

function vector(asset){
 if(asset?.presentation!=='elk-logic-diagram-v1'||asset.engine!=='elkjs'||
    typeof asset.dataUrl!=='string'||asset.dataUrl.length>2_000_000||
    !/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(asset.dataUrl))throw reject('未能校验原关系图。')
 const svg=Buffer.from(asset.dataUrl.split(',')[1],'base64').toString()
 if(asset.sha256!==digest(svg))throw reject('关系图文件已经变化。')
 return svg
}
function slotGeometry(layout){
 const manual=layout?.manual;
 const slots=layout?.layout?.slots?.filter(s=>s.role==='diagram')
 if(layout?.renderer!=='pre-design-native-html-v2.0'||layout.layout.kind!=='composition'||slots?.length!==1||
    layout.resourceRefs?.length||(manual&&Object.keys(manual).some(k=>k!=='theme'||Object.keys(manual.theme??{}).length)))
   throw reject('只支持没有人工版式覆盖的原生预览。');
 const {x,y,w,h}=slots[0].rect??{}, {width,height}=layout.canvas??{};
 if(![width,height,w,h].every(positive)||![x,y].every(n=>Number.isFinite(n)&&n>=0)
    ||x+w>1.001||y+h>1.001||width>7680||height>7680)throw reject('关系图的可用范围不明确。')
 return {width:width*w,height:height*h,allowDirectionChange:true}
}
// Pure checkpoint builder: no writes or approvals. The entry point must pass an
// authorized, current, review-only deck and persist nothing if verification fails.
export async function buildLogicRelationPreview(source,request,{verify}={}){
 const ids=request?.pageIds
 if(source?.reviewPreview!==true||source.id!==request?.baseVisualId||
    !Number.isSafeInteger(request?.expectedBindingRevision)||
    request.expectedBindingRevision<0||request.expectedBindingRevision!==source.layoutBindingRevision||
    !Array.isArray(ids)||ids.length<1||ids.length>8||ids.some(id=>typeof id!=='string'||!id.startsWith('visual-page-')||id.length>150)||
    new Set(ids).size!==ids.length||!Array.isArray(source.pages)||typeof verify!=='function')
   throw reject('请选择当前审查版中的页面。');
 const byId=new Map(source.pages.map(p=>[p.id,p]))
 if(byId.size!==source.pages.length)throw reject('审查版页码存在重复。')
 const replacements=new Map(), metrics=[];
 for(const id of ids){
  const page=byId.get(id),diagram=page?.item?.diagram,visual=page?.diagramApproach??diagram?.visualApproach;
  if(!diagram||visual==='illustrated'||!diagram.edges.some(e=>e.label?.trim()))throw reject('该页没有可核验的关系说明。')
  const rect=slotGeometry(page.nativeLayout),prior=vector(page.nativeAssets?.generated?.diagram)
  const result=await createLogicGraphic(diagram,mediaTheme(page.nativeLayout),undefined,rect,{edgeLabels:true,preserveNumbers:true});
  const svg=vector(result),pairs=attrs(svg,'data-relation'),labels=attrs(svg,'data-relation-label');
  const required=diagram.edges.filter(e=>e.label?.trim()).map(e=>e.from+':'+e.to).sort();
  if(!isDeepStrictEqual(pairs,attrs(prior,'data-relation'))||!isDeepStrictEqual(labels,required))
   throw reject('未保留全部现有关系或说明。')
  const m=svg.match(/<svg [^>]*?viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
  const scale=m&&positive(+m[1])&&positive(+m[2])?Math.min(rect.width/+m[1],rect.height/+m[2]):0;
  const textPx=18*scale; if(textPx<minTextPx)throw reject('关系说明字号偏小，请改用图例或更大版面。')
  if(svg===prior)throw reject('此页已经具备相同关系说明与可读字号。')
  replacements.set(id,{...page,nativeAssets:{...page.nativeAssets,generated:{...page.nativeAssets.generated,diagram:result}}});
  metrics.push({pageId:id,labels:labels.length,textPx:+textPx.toFixed(1)});
 }
 const qa=await verify([...replacements.values()],{requiredVisualPageIds:ids});
 if(qa?.pageCount!==ids.length)throw reject('尚未核验全部选中页面。')
 return {pages:source.pages.map(p=>replacements.get(p.id)??p),metrics,qa};
}
