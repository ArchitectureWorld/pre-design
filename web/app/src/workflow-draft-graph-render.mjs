export const DRAFT_GRAPH_MARK='未批准草稿试排 · 非正式汇报';
const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const asText=(v,n=350)=>typeof v==='string'&&v.trim().length<=n?v.trim():'';
const notReady=()=>Object.assign(new Error('选中图页未能通过关系复核。'),{statusCode:409});
const css='<style>*{box-sizing:border-box}body{margin:0;padding:16px;background:#f4f7fb;color:#182940;font:15px/1.5 system-ui,sans-serif}main{max-width:1000px;margin:auto}h1{margin:0;font-size:20px}section{margin-top:16px;padding:16px;background:white;border:1px solid #dae3ef;border-radius:12px;overflow-wrap:anywhere}h2{font-size:17px;margin:0 0 10px}ol{padding-left:23px}li{margin:7px 0}figure{margin:0;overflow-x:auto}figure img{display:block;width:auto;min-width:480px;max-width:none;height:auto}figcaption{color:#53647a;font-size:14px}</style>';
function describe(diagram){
 if(!Array.isArray(diagram?.nodes)||!Array.isArray(diagram.edges)||diagram.nodes.length<1||diagram.nodes.length>32||diagram.edges.length<1||diagram.edges.length>72)throw notReady();
 const parent=new Map(), pairs=new Set();
 for(const x of diagram.nodes){
  const key=x?.id, label=asText(x?.label);
  if(!/^[a-z0-9_-]{1,90}$/i.test(key??'')||!label||parent.has(key))throw notReady();
  parent.set(key,label);
 }
 const rows=diagram.edges.map(x=>{
  const from=parent.get(x?.from),to=parent.get(x?.to),pair=x?.from+':'+x?.to,note=asText(x?.label,500);
  if(!from||!to||pairs.has(pair)||(!note&&typeof x?.label==='string'&&x.label.trim()))throw notReady();
  pairs.add(pair);return {pair,from,to,note};
 });
 return {pairs:[...pairs].sort(),rows};
}
export async function renderDraftGraphs(model,generate,unpack){
 if(!Array.isArray(model?.items)||model.items.length<1||model.items.length>8||new Set(model.items.map(x=>x.id)).size!==model.items.length)throw notReady();
 const parts=[];
 for(const item of model.items){
  if(!/^[a-z0-9_-]{1,140}$/i.test(item?.id??'')||!asText(item?.title))throw notReady();
  const {pairs,rows}=describe(item.diagram);
  const pic=await generate(item.diagram);
  if(pic?.engine!=='elkjs'||typeof pic?.dataUrl!=='string'||pic.dataUrl.length>220000||
    !/^data:image\/svg\+xml;base64,[a-zA-Z0-9+/=]+$/.test(pic.dataUrl))throw notReady();
  const {svg,sha}=unpack(pic.dataUrl);
  const paths=[...svg.matchAll(/ data-relation="([^"]+)"/g)].map(x=>x[1]).sort();
  if(pic.sha256!==sha||JSON.stringify(paths)!==JSON.stringify(pairs))throw notReady();
  const labelGroups=[...svg.matchAll(/<g data-relation-label="([^"]+)">([\s\S]*?)<\/g>/g)];
  const expectedLabels=new Map(rows.filter(r=>r.note).map(r=>[r.pair,escape(r.note).replaceAll('&#39;','&apos;')]));
  if(labelGroups.length!==expectedLabels.size||(svg.match(/ data-relation-label=/g)??[]).length!==labelGroups.length)throw notReady();
  for(const [,pair,body] of labelGroups){
   const texts=[...body.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)];
   if(texts.length!==1||!expectedLabels.has(pair)||expectedLabels.get(pair)!==texts[0][1])throw notReady();
   expectedLabels.delete(pair);
  }
  if(expectedLabels.size)throw notReady();
  const vb=svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const width=vb?Math.min(1400,Math.max(480,Math.ceil(+vb[1]))):640;
  const lists=rows.map(r=>'<li><b>'+escape(r.from)+'</b> → '+(r.note?escape(r.note)+' → ':'')+'<b>'+escape(r.to)+'</b></li>').join('');
  parts.push('<section data-draft-item="'+item.id+'"><h2>'+escape(asText(item.title))+'</h2><ol aria-label="有向关系">'+lists+'</ol><figure aria-label="可横向查看的关系图" tabindex="0"><img width="'+width+'" alt="'+escape(item.title)+'" src="'+pic.dataUrl+'"><figcaption>图面过宽时可横向滚动，关系方向见上方清单。</figcaption></figure></section>');
 }
 const html='<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'<title>'+DRAFT_GRAPH_MARK+'</title></head><body><main><h1>'+DRAFT_GRAPH_MARK+'</h1><p>仅查看当前工作草稿中的选中图，不发布或替换报告。</p>'+parts.join('')+'</main></body></html>';
 if(html.length>2000000)throw notReady();
 return {draftId:model.draftId,contentMarker:DRAFT_GRAPH_MARK,itemIds:model.items.map(x=>x.id),html};
}
