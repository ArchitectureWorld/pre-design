export const mediaTreatments = {
  medium: { photo: '摄影', render: '效果图', illustration: '插画', vector: '矢量图', collage: '拼贴' },
  saturation: { muted: '低饱和', natural: '自然色彩', vivid: '高饱和' },
  contrast: { soft: '柔和对比', balanced: '均衡对比', strong: '强对比' },
  texture: { clean: '干净平整', paper: '纸纹质感', natural: '自然纹理' },
}
export const mediaRelations = {
  relation: { adjacent: '图文并置', overlay: '文字覆于图上', caption: '图注独立', background: '图作背景', standalone: '独立主图' },
  clearZone: { left: '左侧', right: '右侧', top: '顶部', bottom: '底部', center: '中央', none: '无指定' },
}

const color = value => /^#[\da-f]{6}$/iu.test(value ?? '')
const unique = values => [...new Set(values)]
const pageKey = evidence => evidence?.fileSha256 && evidence?.pageNumber ? evidence.fileSha256 + ':' + evidence.pageNumber : undefined

export function resolveMediaStyle(profile, theme = profile?.designSystem?.colors, layout) {
  if (!theme || ![theme.background, theme.accent, theme.muted].every(color)) return undefined
  const evidence = new Map((profile?.evidence ?? []).map(item => [item.id, item]))
  const sourcePages = (ids, seen = new Set()) => (ids ?? []).flatMap(id => {
    if (seen.has(id)) return []
    seen.add(id)
    const entry = evidence.get(id)
    return entry?.provenance === 'inferred' ? sourcePages(entry.dependsOn, seen) : pageKey(entry) ? [pageKey(entry)] : []
  })
  const profilePage = profile?.archetypes?.find(item => item.id === layout?.archetypeId)
  const selected = new Set(sourcePages(profilePage?.evidenceIds))
  function pick(property) {
    const applicable = (profile?.rules ?? []).filter(rule => rule.property === property)
    const matched = applicable.find(rule => sourcePages(rule.evidenceIds).some(page => selected.has(page)))
    return matched ?? (!selected.size ? applicable[0] : applicable.find(rule => sourcePages(rule.evidenceIds).length > 1))
  }
  const palette = pick('media-palette')
  const treatment = pick('media-treatment')
  const relation = pick('media-text-relation')
  return {
    pageColors: { background: theme.background, accent: theme.accent, muted: theme.muted },
    palette: palette?.value,
    treatment: treatment?.value,
    relation: relation?.value,
    sourcePages: unique([palette, treatment, relation].flatMap(rule => sourcePages(rule?.evidenceIds))),
  }
}

export function mediaStyleLabels(style) {
  if (!style) return []
  const { palette, treatment, relation } = style
  return [
    palette && ['图片配色', [palette.dominant, palette.supporting, palette.accent].filter(Boolean).join(' · ')],
    treatment && ['画面质感', Object.entries(treatment).map(([key,value]) => mediaTreatments[key]?.[value]).filter(Boolean).join(' · ')],
    relation && ['图文关系', [mediaRelations.relation[relation.relation], relation.clearZone !== 'none' && mediaRelations.clearZone[relation.clearZone] ? mediaRelations.clearZone[relation.clearZone] + '留空' : null].filter(Boolean).join(' · ')],
  ].filter(Boolean)
}

export function mediaPrompt(style, { structural = false } = {}) {
  if (!style) return ''
  const { pageColors, palette, treatment, relation } = style
  const colors = `Page palette for visual harmony: background ${pageColors.background}, accent ${pageColors.accent}, supporting neutral ${pageColors.muted}.`
  const assetColors = palette ? `Observed image palette: dominant ${palette.dominant}${palette.supporting ? ', supporting '+palette.supporting : ''}${palette.accent ? ', accent '+palette.accent : ''}.` : ''
  if (structural) return [colors, 'Use for decorative fills and framing only. Preserve original semantic colors of routes, data and annotations, and retain all label contrast, links and direction.'].join(' ')
  const rendering = treatment ? `Match the reference imagery treatment: ${[treatment.medium, treatment.saturation && treatment.saturation+' saturation', treatment.contrast && treatment.contrast+' contrast', treatment.texture && treatment.texture+' texture'].filter(Boolean).join(', ')}.` : ''
  const composition = {
    adjacent: 'Keep the subject self-contained where it can sit alongside an independent text column.',
    overlay: 'Use a calm, even area behind the intended editable text.',
    caption: 'Keep the image edges clean for an independently typeset caption.',
    background: 'Treat the image as a quiet backdrop and avoid high-detail focal points behind text.',
    standalone: 'Compose the image to stand on its own with a clear focal point.',
  }[relation?.relation]
  const clearance = relation?.clearZone && relation.clearZone !== 'none' ? `Keep the ${relation.clearZone} quiet with low detail and no main subject, for separately rendered page text.` : ''
  return [colors, assetColors, rendering, composition, clearance, 'Generate a stand-alone content image only. Leave all wording, numbers, captions, and callouts to the editable page layers.'].filter(Boolean).join(' ')
}


const rgb=value=>value.slice(1).match(/../gu).map(part=>parseInt(part,16))
const visiblyDifferent=(a,b)=>Math.max(...rgb(a).map((value,i)=>Math.abs(value-rgb(b)[i])))>=38
const blend=(a,b,weight)=>'#'+rgb(a).map((value,i)=>Math.round(value*(1-weight)+rgb(b)[i]*weight).toString(16).padStart(2,'0')).join('')

function pageBackground(layout,canvas,theme) {
  if(!/^ref-page-\d+$/u.test(layout?.id??'')||!canvas) return theme.background
  const rect=layout.prototypeSvg?.match(/<rect\s[^>]*>/iu)?.[0]
  if(!rect) return theme.background
  const attrs=Object.fromEntries([...rect.matchAll(/\b(x|y|width|height|fill)="([^"]+)"/gu)].map(([,key,value])=>[key,value]))
  return Number(attrs.x)===0&&Number(attrs.y)===0&&Number(attrs.width)===canvas.width&&Number(attrs.height)===canvas.height&&color(attrs.fill)
    ?attrs.fill:theme.background
}

export function previewFigurePalette({designProfile,theme,layout,canvas},count) {
  const palette = resolveMediaStyle(designProfile, theme, layout)?.palette
  const background=pageBackground(layout,canvas,theme)
  const colors = unique([palette?.dominant,palette?.supporting,palette?.accent,theme.accent,theme.muted,theme.ink]
    .filter(color).map(value=>value.toLowerCase()).filter(value=>visiblyDifferent(value,background)))
  if(!colors.length)colors.push(blend(background,rgb(background).reduce((n,c)=>n+c,0)>382?'#20252a':'#e6ebf0',.42))
  if(colors.length===1&&count>1) {
    const opposite=rgb(background).reduce((n,c)=>n+c,0)>382?'#17232a':'#e8edf2'
    for(const weight of [.18,.34,.49])colors.push(blend(colors[0],opposite,weight))
  }
  return Array.from({length:count},(_,index)=>colors[index%colors.length])
}
