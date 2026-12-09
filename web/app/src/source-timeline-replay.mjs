const fail=()=>Object.assign(Error('原写稿并非仅有一条可无损转换的日期序列。'),{code:'SOURCE_ONLY_MEDIA',statusCode:409})
const date=/^(?:18|19|20|21)\d\d年(?:(?:元|[1-9]|1[0-2])月(?:(?:[1-9]|[12]\d|3[01])日)?)?$/u;
const fields=(obj,expected)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===expected.length&&expected.every(key=>Object.hasOwn(obj,key));
const text=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=250&&!/https?:|data:|<[^>]+>|[\r\n]/iu.test(x);

// Only plain event text is converted. No timestamp, assertion, ordering,
// citation, paragraph, chart or adjacent section is rewritten.
export function projectArchiveTimeline(response){
 if(typeof response!=='string')throw fail()
 let doc
 try{doc=JSON.parse(response.trim().replace(/^```(?:json)?\s*|\s*```$/g,''))}catch{throw fail()}
 if(!Array.isArray(doc?.blocks))throw fail()
 const pages=doc.blocks.flatMap(b=>Array.isArray(b?.items)?b.items:[])
 const targets=pages.filter(p=>p&&Object.hasOwn(p,'timeline'))
 if(targets.length!==1)throw fail()
 const [item]=targets,events=item.timeline?.events
 if(['table','diagram','chart','figure','figures','illustration','illustrations','caseStudy'].some(k=>Object.hasOwn(item,k))||
    !fields(item.timeline,['events'])||!Array.isArray(events)||events.length<2||events.length>8||
    !Array.isArray(item.evidenceIndexes)||!item.evidenceIndexes.length||!item.evidenceIndexes.every(i=>Number.isInteger(i)&&i>=0)||
    !events.every(e=>fields(e,['label','description'])&&text(e.label)&&date.test(e.label)&&text(e.description)))throw fail()
 item.table={columns:['时间','事项'],rows:events.map(e=>[e.label,e.description])}
 delete item.timeline
 return doc
}
