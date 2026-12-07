const escape=text=>String(text).replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const length=s=>Array.from(s).length
const dateOnly=/^((?:18|19|20|21)[0-9]{2})年(?:(元|1[0-2]|[1-9])月(?:(3[01]|[12][0-9]|[1-9])日)?)?$/u
const labels=[new Set(['时间','发生时间','日期']),new Set(['事件','节点事件','里程碑'])]
// Inputs are presentation data already validated by the report evidence gate.
// This renderer never creates or rearranges an event, or implies temporal scale.
export function eventTableSequence(table){
 if(table?.headerMerges?.length||table?.merges?.length||table?.columns?.length!==2||
   !labels.every((set,i)=>set.has(table.columns[i]))||!Array.isArray(table.rows)||table.rows.length<3||table.rows.length>6)return null
 let last=-1
 const sequence=[]
 for(const r of table.rows){
  if(!Array.isArray(r)||r.length!==2||r.some(x=>typeof x!=='string'||x!==x.trim())||
    !r[1]||length(r[1])>32||/[\r\n\u2028\u2029]/u.test(r[1]))return null
  const match=r[0].match(dateOnly)
  if(!match)return null
  const year=Number(match[1]),month=match[2]==='元'?1:Number(match[2]??0),day=Number(match[3]??0)
  if(day&&day>new Date(Date.UTC(year,month,0)).getUTCDate())return null
  const ordering=year*10000+month*100+day
  if(ordering<=last)return null
  last=ordering
  sequence.push({date:r[0],event:r[1]})
 }
 return sequence
}
export function eventTableMarkup(table){
 const rows=eventTableSequence(table)
 if(!rows)return null
 return '<figure class="ln-event-figure"><ol class="ln-event-sequence" data-event-sequence="ordered-not-to-scale" style="--event-count:'+rows.length+'" aria-label="事件顺序">'+rows.map(({date,event},i)=>
  '<li class="ln-event-node" data-ordered-event="'+i+'"><b>'+escape(date)+'</b><span>'+escape(event)+'</span></li>').join('')+'</ol><figcaption>节点按发生先后排列，间距不代表时间跨度</figcaption></figure>'
}
export const eventTableCss=`
.ln-event-figure{margin:.65em 0 0;color:var(--ln-ink);font-variant-numeric:tabular-nums}
.ln-event-figure figcaption{color:var(--ln-muted);font-size:.76em;margin-top:.64em;text-align:right}
.ln-event-sequence{box-sizing:border-box;margin:0;padding:0;list-style:none;position:relative;isolation:isolate;
 display:grid;grid-template-columns:repeat(var(--event-count),minmax(0,1fr));align-items:stretch;gap:.58em}
.ln-event-sequence:before{content:"";position:absolute;top:1.85em;left:0;right:0;height:.10em;background:var(--ln-accent);z-index:1}
.ln-event-node{display:flex;flex-direction:column;justify-content:flex-start;gap:.46em;position:relative;min-width:0;
 min-height:8.1em;padding:2.85em .62em .88em;box-sizing:border-box;overflow-wrap:anywhere;
 background:linear-gradient(to bottom,transparent 1.88em,color-mix(in srgb,var(--ln-accent) 6%,var(--ln-bg)) 1.88em)}
.ln-event-node:before{content:"";position:absolute;z-index:2;top:1.55em;left:.62em;width:.68em;height:.68em;box-sizing:border-box;
 background:var(--ln-accent);border:.12em solid var(--ln-bg);box-shadow:0 0 0 .08em var(--ln-accent);border-radius:50%}
.ln-event-node b{font-size:1.22em;font-weight:650;line-height:1.2}
.ln-event-node span{font-size:.94em;line-height:1.32}
`
