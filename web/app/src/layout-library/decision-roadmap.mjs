const escape=x=>x.replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const roles=[new Set(['阶段','步骤']),new Set(['核心动作','行动重点','主要行动']),new Set(['启动前提','启动条件','进入条件']),new Set(['暂缓/转向条件','收缩条件','停止或转向条件'])]
const clean=(s,n)=>typeof s==='string'&&s.length>0&&Array.from(s).length<=n&&s===s.trim()&&!/[\r\n\u2028\u2029]/u.test(s)
export function decisionRoadmap(t){
 if(!Array.isArray(t?.columns)||t.columns.length!==4||!roles.every((s,i)=>s.has(t.columns[i]))||
    !Array.isArray(t.rows)||t.rows.length<2||t.rows.length>4||t.merges?.length||t.headerMerges?.length||
    t.rows.some(row=>!Array.isArray(row)||row.length!==4||row.some((x,i)=>!clean(x,i===0?20:58)))||
    new Set(t.rows.map(x=>x[0])).size!==t.rows.length)return null
 return {columns:t.columns,rows:t.rows}
}
export function decisionRoadmapMarkup(t){
 const m=decisionRoadmap(t)
 if(!m)return null
 return '<figure class="ln-gate-roadmap" aria-label="阶段与进入条件"><ol data-decision-roadmap="conditional-not-calendar" style="--roadmap-count:'+m.rows.length+'">'+m.rows.map(row=>
  '<li><h4>'+escape(row[0])+'</h4><dl>'+row.slice(1).map((cell,i)=>'<div><dt>'+escape(m.columns[i+1])+'</dt><dd>'+escape(cell)+'</dd></div>').join('')+'</dl></li>').join('')+'</ol></figure>'
}
export const decisionRoadmapCss=`
.ln-gate-roadmap{container-type:inline-size;margin:0;color:var(--ln-ink)}
.ln-gate-roadmap ol{display:grid;grid-template-columns:repeat(var(--roadmap-count),minmax(0,1fr));gap:.7em;list-style:none;padding:.34em 0 0;margin:0;align-items:stretch}
.ln-gate-roadmap li{border-top:.18em solid var(--ln-accent);border-radius:.14em;min-width:0;position:relative;box-sizing:border-box;padding:.6em .64em .72em;background:color-mix(in srgb,var(--ln-accent) 7%,var(--ln-bg))}
.ln-gate-roadmap li:not(:last-child):after{content:"";position:absolute;top:.92em;right:-.55em;width:.3em;height:.3em;border-right:.1em solid var(--ln-accent);border-top:.1em solid var(--ln-accent);transform:rotate(45deg)}
.ln-gate-roadmap h4{font-size:1.12em;line-height:1.40;margin:0 0 .42em;color:var(--ln-accent);overflow-wrap:anywhere}
.ln-gate-roadmap dl{margin:0;display:grid;gap:.4em}.ln-gate-roadmap dl div{border-top:.06em solid color-mix(in srgb,var(--ln-accent) 27%,transparent);padding-top:.3em}
.ln-gate-roadmap dt{font-size:.70em;color:var(--ln-muted);font-weight:650;letter-spacing:.015em}
@supports(grid-template-rows:subgrid){
 .ln-gate-roadmap ol{grid-template-rows:repeat(4,auto);grid-auto-flow:column;row-gap:.32em}
 .ln-gate-roadmap li{display:grid;grid-row:span 4;grid-template-rows:subgrid}
 .ln-gate-roadmap dl{display:contents}
 .ln-gate-roadmap h4{margin-bottom:.12em}
}
.ln-gate-roadmap dd{margin:.08em 0 0;font-size:.87em;line-height:1.34;overflow-wrap:anywhere}.ln-gate-roadmap dl div:last-child dd{font-weight:620}
`
