// Pure preview generator. A caller must independently authenticate and pin the
// approved research receipt, source and destination before presenting a change.
const metric='校核洪水位|设计洪水位|校核潮位|设计潮位|设计水位'
const unit='(?:m|米)'
const assertion=()=>new RegExp('('+metric+')(\\s*)([0-9]+(?:\\.[0-9]+)?)(\\s*'+unit+')以下(?:空间|范围|场地|地块|区域)?受(?:防洪|防潮)(?:调度|安全)?约束(?=[。，、；,;！!？?\\s]|$)','gu')
const beyondParameter=/淹没|漫溢|地形|边界|红线|避让|限建|禁建|用地|范围/u
const conditional=/(?:若|如|如果|假设|是否|不应|不能|不宜|不等于|不得|不意味着|非|待核|待确认)/u
const escape=n=>n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
export function proposeThresholdDeassertion({before,fact,evidence}={}){
 if(typeof before!=='string'||before.length>2500||fact?.kind!=='fact'||!Array.isArray(fact.assumptions)||fact.assumptions.length||
    !Array.isArray(fact.evidenceIndexes)||fact.evidenceIndexes.length!==1||typeof fact.text!=='string'||!Array.isArray(evidence))return null
 const sourceIndex=fact.evidenceIndexes[0],source=evidence[sourceIndex]
 if(!Number.isSafeInteger(sourceIndex)||sourceIndex<0||source?.kind!=='content'||typeof source.quote!=='string'||beyondParameter.test(source.quote))return null
 const matches=[...before.matchAll(assertion())]
 if(matches.length!==1)return null
 const [m]=matches, head=before.slice(0,m.index).split(/[。，、；：,:;\n]/u).at(-1)
 if(conditional.test(head))return null
 const datum=new RegExp(escape(m[1])+'\\s*'+escape(m[3])+'\\s*'+unit+'(?![a-zA-Z0-9.])','u')
 if(!datum.test(fact.text)||!datum.test(source.quote))return null
 const newText=m[1]+m[2]+m[3]+m[4]+'为工程参数，淹没范围待核'
 const text=before.slice(0,m.index)+newText+before.slice(m.index+m[0].length)
 return {offset:m.index,oldText:m[0],newText,sourceIndex,text}
}
