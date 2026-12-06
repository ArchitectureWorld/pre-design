// Authorized archived editorial recovery only. This does not approve external media or new evidence.
export function renderSourceChronologyAsTable(item) {
  if (!item || !item.timeline || item.table || item.chart || item.diagram ||
      item.figure || item.figures || item.illustration || item.illustrations ||
      item.presentation?.composition || item.presentation?.layout === 'composition' ||
      !Array.isArray(item.evidenceIndexes) || !item.evidenceIndexes.length ||
      item.evidenceIndexes.some(i => !Number.isSafeInteger(i) || i < 0)) return item;
  const t = item.timeline;
  if (typeof t!=='object' || Array.isArray(t) || Object.keys(t).some(k => !['title','events'].includes(k)) ||
      (t.title !== undefined && (typeof t.title !== 'string' || t.title.length > 100 || !t.title.trim())) ||
      !Array.isArray(t.events) || t.events.length < 2 || t.events.length > 12 || t.events.some(e =>
        !e || typeof e!=='object' || Array.isArray(e) || Object.keys(e).some(k=>!['label','description'].includes(k)) ||
        typeof e.label!=='string' || !e.label.trim() || e.label.length>80 ||
        (e.description!==undefined && (typeof e.description!=='string' || e.description.length>240)))) return item;
  const {timeline, ...rest} = item;
  return {...rest, table: {columns: ['时间／阶段', t.title ?? '事项'],
    rows: t.events.map(e => [e.label, e.description ?? ''])}};
}
