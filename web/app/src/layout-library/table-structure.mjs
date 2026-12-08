import {eventTableMarkup,eventTableCss} from './event-table-visual.mjs'
/** Header groups are explicit, and may cover only strictly empty cells. */
export function tableHeaderMap(table){
 const invalid=()=>{throw Object.assign(new Error('表头合并越界、重叠或覆盖非空标题。'),{code:'LAYOUT_TABLE_INVALID',statusCode:409})}
 const columns=table?.columns,merges=table?.headerMerges??[],occupied=new Map()
 if(!Array.isArray(columns)||columns.length<2||columns.length>8||columns.some(c=>typeof c!=='string')||!Array.isArray(merges)||merges.length>4)invalid()
 for(const m of merges){
  if(!m||Object.keys(m).some(k=>!['column','colSpan'].includes(k))||!Number.isSafeInteger(m.column)||!Number.isSafeInteger(m.colSpan)||m.column<0||m.colSpan<2||m.column+m.colSpan>columns.length||!columns[m.column].trim())invalid()
  for(let c=m.column;c<m.column+m.colSpan;c++){if(occupied.has(c)||c!==m.column&&columns[c]!=='')invalid();occupied.set(c,c===m.column?m:null)}
 }
 for(let c=0;c<columns.length;c++)if(!columns[c].trim()&&!(occupied.has(c)&&occupied.get(c)===null))invalid()
 return occupied
}
export function expandedTableColumns(table){tableHeaderMap(table);const cols=[...table.columns];for(const m of table.headerMerges??[])for(let c=m.column;c<m.column+m.colSpan;c++)cols[c]=table.columns[m.column];return cols}
/** Declarative body-cell merges. Covered cells must be empty: never hide content. */
export function tableMergeMap(table){
 const invalid=()=>{throw Object.assign(new Error('合并单元格越界、重叠或覆盖了非空内容。'),{code:'LAYOUT_TABLE_INVALID',statusCode:409})}
 if(!Array.isArray(table?.rows)||!Array.isArray(table?.columns)||table.rows.length>40||table.columns.length>8||table.rows.some(r=>!Array.isArray(r)||r.length!==table.columns.length))invalid()
 tableHeaderMap(table)
 const merges=table.merges??[],occupied=new Map()
 if(!Array.isArray(merges)||merges.length>160)invalid()
 for(const m of merges){
  if(!m||Object.keys(m).some(k=>!['row','column','rowSpan','colSpan'].includes(k))||!['row','column','rowSpan','colSpan'].every(k=>Number.isSafeInteger(m[k]))||m.row<0||m.column<0||m.rowSpan<1||m.colSpan<1||m.rowSpan*m.colSpan<2||m.row+m.rowSpan>table.rows.length||m.column+m.colSpan>table.columns.length)invalid()
  for(let row=m.row;row<m.row+m.rowSpan;row++)for(let column=m.column;column<m.column+m.colSpan;column++){
   const key=row+':'+column,anchor=row===m.row&&column===m.column
   if(occupied.has(key)||!anchor&&table.rows[row][column]!=='')invalid()
   occupied.set(key,anchor?m:null)
  }
 }
 return occupied
}
export function renderStructuredTable(table,{className='',columnWidths}={}){
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
 const merged=tableMergeMap(table),headers=tableHeaderMap(table)
 if(columnWidths&&(!Array.isArray(columnWidths)||columnWidths.length!==table.columns.length||columnWidths.some(n=>!Number.isFinite(n)||n<=0||n>1000)))throw Object.assign(new Error('表格列宽必须与真实列数一致。'),{code:'LAYOUT_TABLE_INVALID',statusCode:409})
 const colgroup=columnWidths?'<colgroup>'+columnWidths.map(n=>`<col style="width:${n/columnWidths.reduce((a,b)=>a+b,0)*100}%">`).join('')+'</colgroup>':''

 return `<table${className?' class="'+esc(className)+'"':''}>${colgroup}<thead><tr>${table.columns.map((c,i)=>{if(headers.has(i)&&headers.get(i)===null)return '';const m=headers.get(i);return `<th scope="${m?'colgroup':'col'}"${m?' colspan="'+m.colSpan+'"':''}>${esc(c)}</th>`}).join('')}</tr></thead><tbody>${table.rows.map((row,r)=>`<tr>${row.map((c,col)=>{const key=r+':'+col;if(merged.has(key)&&merged.get(key)===null)return '';const m=merged.get(key);return `<td${m?' rowspan="'+m.rowSpan+'" colspan="'+m.colSpan+'"':''}>${esc(c)}</td>`}).join('')}</tr>`).join('')}</tbody></table>`
}
/** Flat formats repeat the merged anchor value, preserving group membership without mutating source. */
export function expandedTableRows(table){
 tableMergeMap(table)
 const rows=table.rows.map(row=>[...row])
 for(const m of table.merges??[])for(let r=m.row;r<m.row+m.rowSpan;r++)for(let c=m.column;c<m.column+m.colSpan;c++)rows[r][c]=table.rows[m.row][m.column]
 return rows
}

const escapeReading=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char])

// Source authority is checked by resolveQualitativeReportVisual before saving.
// Renderers and visual consumers share the frozen-ref/shape check here so a
// comparison does not silently become unrelated reading cards at final export.
export function isQualitativePresentationTable(item){
 const basis=item?.presentation?.qualitativeBasis,refs=item?.researchRefs,table=item?.table
 return !!(basis?.version===1&&basis.kind==='comparison'&&item.pageRole!=='transition'
  &&!item.figure&&!item.figures?.length&&!item.chart&&!item.timeline&&!item.diagram
  &&Array.isArray(refs)&&refs.length&&refs.every(ref=>/^[a-f0-9]{64}$/u.test(ref.findingHash??'')&&Array.isArray(ref.conclusionIndexes)&&ref.conclusionIndexes.length)
  &&table?.columns?.length===2&&table.columns[0]==='拟议方向与条件判断'&&table.columns[1]==='成立前提'
  &&Array.isArray(table.rows)&&table.rows.length>=2&&table.rows.length===refs.reduce((count,ref)=>count+ref.conclusionIndexes.length,0)
  &&table.rows.every(row=>Array.isArray(row)&&row.length===2&&row.every(cell=>typeof cell==='string'&&cell.trim())))
}

export function renderReadingGroups(rows,columns,{numeric=false,continuationCards=false}={}){
 const compact=rows.length>8
 const count=rows.length===3||rows.length>=6?3:rows.length>1?2:1
 return `<div class="ln-reading-groups" data-content-presentation="reading-groups"  ${continuationCards?'data-continuation-cards':''} data-density="${compact?'compact':'open'}" data-numeric="${numeric}" style="--reading-columns:${count}">${rows.map(row=>{
  const fields=row.slice(1).flatMap((value,index)=>String(value??'').trim()?
   [`<div><dt>${escapeReading(columns[index+1])}</dt><dd><span>${escapeReading(value)}</span></dd></div>`]:[])
  return `<div class="ln-reading-group"><strong>${escapeReading(row[0])}</strong><dl>${fields.join('')}</dl></div>`
 }).join('')}</div>`
}

const sourceLabel=/^(?:资料来源|附件出处|原件位置|引用来源|原件定位|原文定位|引文出处|证据索引|资料引用)$/u
// Limited alternative to card overflow for unmerged, readable short matrices.
// A source column is never surfaced by this renderer path.
export function canFitMeasuredComparisonMatrix(table){
 const columns=table?.columns,rows=table?.rows
 const cell=value=>typeof value==='string'&&value.trim()&&[...value].length<=120
 return Array.isArray(columns)&&columns.length>=2&&columns.length<=3&&
  columns.every(v=>cell(v)&&!sourceLabel.test(v.trim()))&&
  Array.isArray(rows)&&rows.length>=4&&rows.length<=6&&
  !table.headerMerges?.length&&!table.merges?.length&&
  rows.every(row=>Array.isArray(row)&&row.length===columns.length&&row.every(cell))&&
  new Set(rows.map(row=>row[0].trim())).size===rows.length
}

export function renderPresentationTable(table,options){
 if(options?.measuredComparisonMatrix===true&&options?.chronologySequence!==true&&
    options?.preserveStructure!==true&&canFitMeasuredComparisonMatrix(table)){
  const widths=table.columns.length===2?[34,66]:[23,34,43]
  return renderStructuredTable(table,{className:'ln-table-grid',columnWidths:widths})
 }
 if(options?.chronologySequence===true&&options?.preserveStructure!==true){
  const chronological=eventTableMarkup(table)
  if(chronological)return '<style>'+eventTableCss+'</style>'+chronological
 }
 const labels=expandedTableColumns(table)
 const indices=labels.map((label,i)=>i>0&&sourceLabel.test(label.trim())?-1:i).filter(i=>i>=0)
 const columns=indices.map(i=>labels[i])
 const rows=expandedTableRows(table).map(row=>indices.map(i=>row[i]))
 const dense=rows.length>=4&&rows.every(row=>row.slice(1).filter(value=>value.trim()&&!/^[-—–]+$/.test(value.trim())).length>3)
 if(!dense&&options?.preserveStructure!==true)return renderReadingGroups(rows,columns,{continuationCards:options?.continuationCards===true})
 const markup=columns.length===labels.length?renderStructuredTable(table,options):renderStructuredTable({columns,rows})
 return options?.preserveStructure===true?markup.replace('<table','<table data-qualitative-table-version="1"'):markup
}
