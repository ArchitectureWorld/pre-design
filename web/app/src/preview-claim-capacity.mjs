// Geometry fallback only. The existing preview driver must revalidate the
// whole document in the browser after any change.
const EPS=1e-5
const plain=v=>!v||typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===0
const rect=r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k]))&&r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.x+r.w<=1+EPS&&r.y+r.h<=1+EPS
export function fitNativeTableClaimCapacity(page,issue,config){
 if(!page||!issue||!config)return null
 const {item,nativeLayout:l}=page
 const old=l?.renderer==='pre-design-native-html-v1.0'&&l.layout?.kind==='table'
 const composed=l?.renderer==='pre-design-native-html-v2.0'&&l.platformStructuredDefault===true&&l.layout?.kind==='composition'
 if(!(old||composed)||l.canvas?.height!==900||l.canvas?.width!==1600||
    !Array.isArray(item?.table?.rows)||item.table.rows.length<2||item.table.merges?.length||item.table.headerMerges?.length||
    item.caseStudy||item.figure||item.figures?.length||item.illustration||item.illustrations?.length||item.timeline||item.diagram||item.chart||
    l.resourceRefs?.length||Object.keys(l.manual??{}).some(k=>k!=='theme')||!plain(l.manual?.theme)||
    config.global||!plain(config.globalOverrides)||config.local?.[page.id]||config.manual?.[page.id]||config.contentMappings?.[page.id]||config.mediaStyle||
    page.protectedLayout||page.contentMappingSource||page.tablePart||page.illustrationPlan||!plain(page.nativeAssets)||
    issue.pageId!==page.id||issue.code!=='overflow'||issue.slot!=='claim'||issue.slotId||issue.binding||
    ![issue.clientHeight,issue.scrollHeight,issue.clientWidth,issue.scrollWidth].every(Number.isFinite)||
    issue.clientHeight<=0||issue.clientWidth<=0||issue.scrollHeight<=issue.clientHeight+2||issue.scrollWidth>issue.clientWidth+2)return null
 const rows=l.layout.slots
 const roles=rows?.map(s=>s.role).join(',')
 if(old?roles!=='title,claim,body,table,source':!['title,claim,table,source','title,claim,body,table,source'].includes(roles))return null
 const claim=rows[1],table=rows.at(-2),base=rows[0].rect
 if(rows.some((s,i)=>s.binding||!rect(s.rect)||Math.abs(s.rect.x-base.x)>EPS||Math.abs(s.rect.w-base.w)>EPS||
    i>0&&s.rect.y+EPS<rows[i-1].rect.y+rows[i-1].rect.h)||
    Math.abs(issue.clientHeight-claim.rect.h*l.canvas.height)>3)return null
 const gain=(issue.scrollHeight-issue.clientHeight+8)/l.canvas.height
 if(gain>.165||claim.rect.h+gain>.285||table.rect.h-gain<.30)return null
 const slots=rows.map((s,i)=>i===0||i===rows.length-1?s:i===1?{...s,rect:{...s.rect,h:s.rect.h+gain}}:
    {...s,rect:{...s.rect,y:s.rect.y+gain,h:s.rect.h-(s===table?gain:0)}})
 if(!slots.every(s=>rect(s.rect)))return null
 return {...page,nativeLayout:{...l,layout:{...l.layout,slots}}}
}
