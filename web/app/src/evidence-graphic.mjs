// An SVG renderer for numbers already verified by the caller against source evidence.
// No text extraction, unit/datum conversion, publication or model calls occur here.
const escape = x => String(x).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
const idPattern = /^[A-Za-z0-9_.:-]{1,100}$/;
const meters = n => (n / 100).toFixed(2)+' m';
const fail = () => { throw new TypeError('Invalid or unverified evidence graphic'); };
export function renderEvidenceGraphic({kind,values,upper,lower}={}) {
 if (!['levels','clearance'].includes(kind) || !Array.isArray(values) || values.length<2 || values.length>8) fail();
 const byId = new Map();
 for (const v of values) {
  if (!v || typeof v.id!=='string' || !idPattern.test(v.id) || byId.has(v.id) || v.verified!==true ||
      typeof v.evidenceId!=='string' || !idPattern.test(v.evidenceId) ||
      typeof v.label!=='string' || !v.label.trim() || [...v.label].length>36 ||
      typeof v.datum!=='string' || !v.datum.trim() || [...v.datum].length>24 || v.datum!==values[0].datum ||
      v.unit!=='m' || !Number.isSafeInteger(v.hundredths) || Math.abs(v.hundredths)>100000000) fail();
  byId.set(v.id,v);
 }
 const shown = kind==='clearance'?[byId.get(upper),byId.get(lower)]:[...values].sort((a,b)=>b.hundredths-a.hundredths);
 if (shown.some(x=>!x) || shown.some((v,i)=>i>0&&shown[i-1].hundredths<=v.hundredths)) fail();
 const top=shown[0].hundredths,bottom=shown.at(-1).hundredths;
 if (kind==='clearance') {
  const bar=(v,y,c)=>'<g data-level="'+escape(v.id)+'" data-y="'+y+'"><path d="M50 '+y+'H467" stroke="'+c+'" stroke-width="3"/>'+
   '<circle cx="467" cy="'+y+'" r="5" fill="'+c+'"/><text x="50" y="'+(y-13)+'" fill="#eef7fc" font-size="22">'+escape(v.label)+'</text>'+
   '<text x="449" y="'+(y-13)+'" fill="'+c+'" text-anchor="end" font-size="24">'+meters(v.hundredths)+'</text></g>';
  return {sourceRefs:[...new Set(shown.map(v=>v.evidenceId))],svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 404" role="img" aria-label="高程差示意" font-family="Noto Sans CJK SC, sans-serif">'+
   '<rect width="880" height="404" rx="14" fill="#102934"/><text x="26" y="43" fill="#ecf9fd" font-size="22">高程差示意</text>'+
   '<text x="850" y="43" text-anchor="end" fill="#a5c5d1" font-size="15">基准：'+escape(values[0].datum)+'</text>'+
   bar(shown[0],142,'#91e7e3')+bar(shown[1],317,'#b4c9ea')+
   '<path d="M500 142H528M514 142V317M500 317H528" fill="none" stroke="#91e7e3" stroke-width="3"/>'+
   '<text x="569" y="202" fill="#a5c5d1" font-size="18">两者高程差</text><text x="562" y="264" data-delta="true" fill="#91e7e3" font-size="54">'+meters(top-bottom)+'</text>'+
   '<text x="26" y="387" fill="#a5c5d1" font-size="14">仅表示两条高程线的差值，不代表构筑物断面或安全结论。</text></svg>'};
 }
 const height=Math.max(404,148+shown.length*48),span=height-152;
 const marks=shown.map((v,i)=>{
  const y=+(92+(top-v.hundredths)*span/(top-bottom)).toFixed(3);
  const ty=92+i*span/(shown.length-1);
  return '<g data-level="'+escape(v.id)+'" data-y="'+y+'"><title>'+escape(v.label)+' '+meters(v.hundredths)+'</title>'+
   '<path d="M132 '+y+'h229 L402 '+ty+' H423" fill="none" stroke="#497e93" stroke-width="2"/>'+
   '<circle cx="132" cy="'+y+'" r="5" fill="#00b1a8"/><text x="438" y="'+(ty+7)+'" fill="#eef7fc" font-size="16">'+escape(v.label)+'</text>'+
   '<text x="850" y="'+(ty+7)+'" text-anchor="end" fill="#91e7e3" font-size="20">'+meters(v.hundredths)+'</text></g>';
 }).join('');
 const title='主要高程对照';
 return {sourceRefs:[...new Set(shown.map(v=>v.evidenceId))],svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 '+height+'" role="img" aria-label="'+title+'" font-family="Noto Sans CJK SC, sans-serif">'+
  '<rect width="880" height="'+height+'" rx="14" fill="#102934"/><text x="24" y="43" fill="#ecf9fd" font-size="22">'+title+'</text>'+
  '<text x="850" y="43" text-anchor="end" fill="#a5c5d1" font-size="15">基准：'+escape(values[0].datum)+'</text>'+
  '<path d="M132 74V'+(112+span)+'" stroke="#5c8392" stroke-width="2"/>' +marks+
  '<text x="24" y="'+(height-17)+'" fill="#a5c5d1" font-size="14">仅表示竖向高程关系，不代表构筑物位置或断面。</text></svg>'};
}
