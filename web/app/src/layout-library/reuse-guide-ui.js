import {fidelityAssessmentHtml} from './fidelity-assessment.mjs'
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const roles={text:'局部文字',title:'标题',claim:'引导文字',body:'正文要点',image:'图片',table:'表格',chart:'数据图表',timeline:'时间轴',diagram:'关系图',source:'来源与页码'}
const types={cover:'封面',section:'章节分隔',text:'文字分析',figure:'图文说明',map:'地图分析',data:'数据分析',comparison:'比较分析',timeline:'时间安排',relationship:'关系分析',mixed:'综合分析'}
const relationships={explanation:'解释说明',comparison:'比较取舍',spatial:'空间关系',sequence:'先后过程',hierarchy:'层级关系',evidence:'依据支撑',overview:'整体概览'}
const priorities={text:'文字为主',image:'图像为主',data:'数据为主',balanced:'图文并重'}
function expressionGuide(archetype){
 const e=archetype?.expression
 if(!e)return ''
 return `<p data-reference-expression>表达方式：${[...(e.relationships??[]).map(r=>relationships[r]),priorities[e.visualPriority]].filter(Boolean).map(esc).join('、')}${e.familyId?`；同套版式组 ${esc(e.familyId.replace('family-',''))}`:''}。</p>`
}
/** Only derived, already-authorized package metadata. Never fetch source artifacts. */
export function reuseGuideHtml(pkg){
 if(!pkg.designSpec)return ''
 const spec=pkg.designSpec,graph=spec.masterLayoutGraph
 const pattern=spec.profile.deckPattern?.archetypeOrder.map(id=>spec.profile.archetypes.find(a=>a.id===id)).filter(Boolean)
 const rhythm=pattern?.length?`<p data-reference-rhythm>参考页面的展开顺序：${pattern.map(a=>esc(types[a.pageType]??a.pageType)).join(' → ')}。用于理解原稿节奏，项目页数与顺序仍由内容决定。</p>`:''
 return `<details class="ll-profile" data-reuse-guide open><summary>复用说明 · 结构、内容与容量</summary><p>这是可复用版式资产，示例页面仅用于检查。选用后替换为自己的内容；${pkg.decorativeAssets?.length?'独立装饰保留整个图像对象，不会自动清除图像内的文字、照片或业务数据。':'不会复制参考原件的文字、照片或业务数据。'}</p><p>结构声明：${graph.filter(n=>n.kind==='master').length} 个母版层、${graph.filter(n=>n.kind==='layout').length} 个版式层、${graph.filter(n=>n.kind==='slide').length} 个来源页映射；${spec.components.length} 个组件。PDF / 图片的层级可能是证据支持的推导，不等于源文件原生母版。</p>${(pkg.themeDerivations??[]).map(c=>`<p data-theme-derivation>可读性派生：${esc(c.key)} 原色 ${esc(c.source)} → 使用色 ${esc(c.derived)}；对背景 ${esc(c.background)} 达到 ${esc(c.minimum)}:1。源设计记录未修改，装饰 SVG 未重绘。</p>`).join('')}${(pkg.source?.limitations??[]).map(note=>`<p class="ll-reuse-limitation">${esc(note)}</p>`).join('')}${(pkg.decorativeAssets??[]).length?`<section data-decoration-inventory><h4>独立装饰资产</h4><p>独立装饰随版式保留，不是整页截图模板；图片像素不可当作可编辑文字。来源是待核对的对象声明，不是自动授权证明。裁切不是脱敏：导出和共享会包含整个图像对象，裁外像素仍可恢复；仅在整个对象获准共享时使用。</p>${pkg.decorativeAssets.map(a=>`<p>${esc(a.id)} · 来源 ${esc(a.source.sha256)} 第 ${a.source.page} 页 / 对象 ${a.source.objectNumber} · ${a.rights.shareAllowed?'已声明允许共享，仍需发布审核':'未授权共享'}。${a.derivation?`PDF软遮罩解码重建：遮罩对象 ${a.derivation.maskObjectNumber}，Matte ${esc(a.derivation.matte.join(','))}；输入hash ${a.derivation.inputHashes.map(esc).join(' / ')}。`:''}</p>`).join('')}</section>`:''}${fidelityAssessmentHtml(pkg)}${rhythm}${pkg.layouts.map(layout=>{
  const a=spec.profile.archetypes.find(a=>a.id===layout.archetypeId),fit=layout.contentFitRules
  return `<section><h4>${esc(layout.label)}</h4><p>适用页面：${esc(types[a?.pageType]??a?.pageType)}；依据 ${a?.evidenceIds.length??0} 项设计证据。</p>${expressionGuide(a)}<p>可编辑内容：${[...new Set(layout.slots.map(s=>s.role))].map(r=>esc(roles[r]??r)).join('、')}。装饰 SVG 不承载业务文字。</p><p>声明容量：标题 ${fit.maxTitleCharacters} 字符，引导文字 ${fit.maxClaimCharacters} 字符，正文 ${fit.maxBodyPoints} 条 / 合计 ${fit.maxBodyCharacters} 字符，图片 ${fit.maxImages} 张，表格 ${fit.maxTableRows} 行 × ${fit.maxTableColumns} 列${fit.maxTextBlocks?`，局部文字 ${fit.maxTextBlocks} 块 / 合计 ${fit.maxTextCharacters} 字符`:''}。</p><ul>${layout.slots.map(s=>`<li>${esc(roles[s.role]??s.role)}${s.binding?`（绑定键 ${esc(s.binding)}）`:''}：位置 ${Math.round(s.rect.x*100)}%, ${Math.round(s.rect.y*100)}%；宽高 ${Math.round(s.rect.w*100)}% × ${Math.round(s.rect.h*100)}%</li>`).join('')}</ul></section>`
 }).join('')}<p>容量是声明上限，不是所有内容都能通过的保证。实际文字换行、图片比例和图表复杂度仍须试排；超量拒绝，不自动裁剪。共享另需现有授权与审核，不包含原件访问权限。</p></details>`
}
