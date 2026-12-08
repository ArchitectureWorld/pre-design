import {createHash} from 'node:crypto'
const hex=/^[a-f0-9]{64}$/u
const spatial=/群山|山地|山体|山脊|丘陵|沟谷|湖面|水面|岸线|河岸|入口|街道|广场|廊道|步道|建筑|林地|林缘|坡地|坡面/u
const disallowed=/\p{N}|百分之|水质|权属|红线|许可|保护区|法规|污染|征迁|合规|违法|可建|历史|古迹|遗址|边界|距离|面积|高程|高度|方位|朝向|季节|规划|现状航拍|原件|本轮|本页|制作|替代|假设|示意|风险|暂|拟|建议|待核|待证|不再|无|未见|不见|可能/u
const norm=s=>s?.normalize('NFKC').replace(/\s+/gu,'')
const atom=/^[\p{Script=Han}]{4,18}$/u
const sitePrefix=/^(?:(?:项目|本项目|场地|本站|本地|本区|库区|片区|流域|水库)(?:内|周边|四周|一带|为|可见)?|(?:可见|呈现))?$/u
const count=(items,f)=>items.filter(f).length
const clauses=s=>norm(s).split(/[，,。、；;！？!?：:]/u).map(x=>x.replace(/^[“”「」『』《》‘’]+|[“”「」『』《》‘’]+$/gu,''))
const exactOrSitePrefix=(s,a)=>typeof s==='string'&&clauses(s).some(c=>!disallowed.test(c)&&c.endsWith(a)&&sitePrefix.test(c.slice(0,-a.length)))
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')

// All objects except the original selector must be read from the confirmed,
// independently approved project and current draft. Model vision still has to
// verify the frame and return the precise bounded match.
export function evidencedPhotoAnchor({selector,pageItem,taskId,approvedTaskIds,finding,findingHash,evidence}){
 const {phrase,conclusionIndex,evidenceIndex}=selector??{}
 if(typeof phrase!=='string'||!atom.test(phrase)||!spatial.test(phrase)||disallowed.test(phrase)||
    !Number.isSafeInteger(conclusionIndex)||conclusionIndex<0||!Number.isSafeInteger(evidenceIndex)||evidenceIndex<0||
    !(approvedTaskIds instanceof Set)||!approvedTaskIds.has(taskId)||finding?.taskId!==taskId||finding.status==='insufficient'||
    !hex.test(findingHash)||!Array.isArray(pageItem?.paragraphs)||!Array.isArray(pageItem?.researchRefs)||!Array.isArray(evidence))return null;
 const matching=pageItem.researchRefs.filter(r=>r.taskId===taskId&&r.findingHash===findingHash&&r.conclusionIndexes?.includes(conclusionIndex))
 const selected=finding.conclusions?.[conclusionIndex],source=evidence[evidenceIndex]
 if(matching.length!==1||!pageItem.evidenceIndexes?.includes(evidenceIndex)||selected?.kind!=='fact'||
    !selected.evidenceIndexes?.includes(evidenceIndex)||selected.assumptions?.length||
    source?.kind!=='content'||!source.materialId||typeof source.locator!=='string'||!source.locator.trim()||
    !exactOrSitePrefix(source.quote,phrase)||!norm(selected.text)?.includes(phrase)||
    count(pageItem.paragraphs,p=>exactOrSitePrefix(p,phrase))!==1)return null
 return {phrase,taskId,conclusionIndex,evidenceIndex,findingHash,sourceHash:digest([source.materialId,source.locator,norm(source.quote)])}
}
