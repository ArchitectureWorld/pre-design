const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export function mappingForSelections(slots,source,selections){
 if(!/^[a-f0-9]{64}$/.test(source?.sourceFingerprint??''))throw Error('缺少当前原稿指纹，请刷新。')
 const used=new Set(),entries=slots.filter(s=>s.role==='text').map(slot=>{
  const value=selections[slot.binding],index=Number(value),option=source.sources?.[index]
  if(value===undefined||value===''||!Number.isSafeInteger(index)||index<0||!option)throw Error('请为每个局部文字位置选择完整原文；没有合适内容时请换版式或先修改脚本。')
  if(used.has(index))throw Error('同一段原文不能重复移入多个组件。')
  used.add(index);return {source:structuredClone(option.source),quote:option.quote,targetKey:slot.binding}
 })
 return {sourceFingerprint:source.sourceFingerprint,entries}
}
export function mountContentMapping(node,{layouts,source,onSave,onCancel}){
 const purposes={label:'标签',heading:'标题',subheading:'副标题',body:'正文',conclusion:'结论'}
 node.innerHTML=`<section data-content-mapping><strong>逐项选择原文位置</strong><p>不改写、不调用模型。完整原文移入所选组件；未分配内容继续保留，没有容纳位置会阻止保存。</p><label>目标版式<select data-mapping-layout>${layouts.map(l=>`<option value="${esc(l.id)}">${esc(l.label??l.id)}</option>`).join('')}</select></label><div data-mapping-fields></div><p data-mapping-error role="alert"></p><button type="button" data-mapping-save>确认原文映射并保存</button><button type="button" data-mapping-cancel>取消</button></section>`
 const select=node.querySelector('[data-mapping-layout]'),fields=node.querySelector('[data-mapping-fields]'),error=node.querySelector('[data-mapping-error]'),save=node.querySelector('[data-mapping-save]');let disposed=false
 const render=()=>{const layout=layouts.find(l=>l.id===select.value);fields.innerHTML=layout.slots.filter(s=>s.role==='text').map(s=>`<label style="display:block;margin:8px 0">${esc(purposes[s.purpose]??'文字')} · ${esc(s.binding)}<select data-mapping-key="${esc(s.binding)}" style="max-width:100%"><option value="">选择完整原文</option>${source.sources.map((o,i)=>`<option value="${i}">${esc((o.source.field==='points'?'要点':'段落')+' '+(o.source.index+1)+'：'+o.quote)}</option>`).join('')}</select></label>`).join('');error.textContent=''}
 select.onchange=render;render();save.onclick=async()=>{try{const layout=layouts.find(l=>l.id===select.value),selections=Object.fromEntries([...fields.querySelectorAll('[data-mapping-key]')].map(n=>[n.dataset.mappingKey,n.value]));const contentMapping=mappingForSelections(layout.slots,source,selections);save.disabled=true;select.disabled=true;await onSave({layoutId:layout.id,contentMapping});if(!disposed)node.replaceChildren()}catch(e){if(!disposed)error.textContent=e.message}finally{if(!disposed){save.disabled=false;select.disabled=false}}};node.querySelector('[data-mapping-cancel]').onclick=()=>{disposed=true;node.replaceChildren();onCancel?.()};return {dispose(){disposed=true;node.replaceChildren()}}
}
