import {readFileSync} from 'node:fs'
import {z} from 'zod'
import {digest} from './dossier/contract.mjs'
import {calculateModuleOperation} from '../../../src/research-v2/module-claims.ts'

export const calculationTool='preplanning_calculate'
const registry=JSON.parse(readFileSync(new URL('./dossier/capability-registry.json',import.meta.url),'utf8'))
const relevantSections=new Set(registry.relations.filter(r=>r.skillId==='R04'&&['owner','support'].includes(r.role)).map(r=>r.sectionId))
const relevantChapters=new Set(registry.sections.filter(s=>relevantSections.has(s.id)).map(s=>s.chapterId))
export function calculationAllowed(task){
 const binding=task.sectionBinding
 if(binding?.sectionId)return ['owner','support'].some(role=>binding.roles?.[role]?.includes('R04'))&&relevantSections.has(binding.sectionId)
 return !!task.skillIds?.length&&relevantChapters.has(task.chapterId)
}
const name=z.string().trim().min(1).max(140),id=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/)
const input=z.object({id,label:name,sourceId:z.string().trim().min(1).max(180),quote:z.string().min(1).max(1600),
 literal:z.string().trim().min(1).max(45),unit:name,basis:z.enum(['source','scenario'])}).strict()
const step=z.object({id,label:name,operation:z.enum(['sum','difference','product','ratio','min','max','weighted_mean']),
 operands:z.array(id).min(1).max(64),weights:z.array(id).min(1).max(64).optional(),unit:name}).strict()
const worksheet=z.object({title:name,inputs:z.array(input).min(1).max(64),steps:z.array(step).min(1).max(80)}).strict()
const fail=message=>{throw new Error(message)}
const norm=s=>s.replace(/\r\n/g,'\n')
const scales={'万':10000,'亿':100000000,'%':0.01}
// Calendar periods stay distinct: an operating month count or an annualization assumption
// belongs in a separately sourced parameter, never in an inferred exchange factor.
const atoms=new Map()
for(const [aliases,base,power=1,factor=1] of [
 ['元 人民币元 人民币 CNY','元'],['美元 USD','美元'],['% 百分比 百分数','',1,0.01],['比例 倍 无量纲 小数比例 1',''],
 ['米 m','米'],['平方米 平米 m2','米',2],['立方米 方米 m3','米',3],['公顷 ha','米',2,10000],
 ['公里 千米 km','米',1,1000],['平方公里 平方千米 km2','米',2,1000000],
 ['年','年'],['月 个月','月'],['日 天','天'],['小时','小时'],['千瓦时 kWh','千瓦时'],['千瓦 kW','千瓦'],
 ...'人 人次 户 单 排 席 座 位 个 件 张 间 间夜 套 台 组 辆 辆次 车次 班 场 次 批 处 栋 吨 份 床 床位 项'.split(' ').map(unit=>[unit,unit]),
]){
 for(const alias of aliases.split(' '))atoms.set(alias,{base,power,factor})
}
const normalized=text=>norm(text).normalize('NFKC').replace(/[−﹣]/gu,'-')
const names=[...atoms.keys()].filter(name=>name!=='1').sort((a,b)=>b.length-a.length).join('|')
const atomGrammar='(?:[万亿])?(?:'+names+')'
const groupGrammar='\\('+atomGrammar+'(?:\\s*[·*×]\\s*'+atomGrammar+')*\\)'
const unitGrammar=atomGrammar+'(?:\\s*(?:[/每]\\s*(?:'+groupGrammar+'|'+atomGrammar+')|[·*×]\\s*'+atomGrammar+'))*'
const unitPrefix=new RegExp('^[ \\t]*('+unitGrammar+')','u')
const wholeUnit=new RegExp('^(?:'+unitGrammar+')$','u')
const perPrefix=new RegExp('((?:每\\s*'+atomGrammar+'\\s*)+)(?:为|约|计|共|约为)?$','u')
const numberGrammar='[+负-]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?'
const numbers=new RegExp('(?<![\\d.A-Za-z_])'+numberGrammar+'(?![\\d.])','gu')
const followingList=new RegExp('^(?:[ \\t]*[、,][ \\t]*'+numberGrammar+')+','u')
const periodName=/(年|月|日)(?:度|均)?(?:基础|固定|经营|运营|营业|平均|单位)*(?:租金|单价|费用|成本|收入|收益|支出|客流量|接待量|产量)(?:假设|标准|额|约|取|按|为|计|是|共|\s)*$/u
const times=new Set(['年','月','天','小时'])
const emptyUnit=()=>({powers:{},factor:1})
function multiplyUnit(result,unit,sign=1){
 for(const [key,exponent] of Object.entries(unit.powers)){
  result.powers[key]=(result.powers[key]??0)+sign*exponent
  if(result.powers[key]===0)delete result.powers[key]
 }
 result.factor*=unit.factor**sign
 return result
}
function sameDimension(left,right){
 return Object.keys(left.powers).length===Object.keys(right.powers).length&&
  Object.entries(left.powers).every(([base,power])=>right.powers[base]===power)
}
function unitScale(label){
 let unit=normalized(label).replace(/\s+/gu,'').replace(/每/gu,'/')
 // The factors inside a denominator group are all divided (元/(平方米·年)).
 unit=unit.replace(/\/\(([^()]*)\)/gu,(_,group)=>{
  if(group.includes('/'))fail('单位中的多层分母不明确，请改写为各基本单位的乘积或商。')
  return '/'+group.replace(/[·*×]/gu,'/')
 })
 const parts=unit.split(/([/·*×])/u),result=emptyUnit()
 for(let i=0;i<parts.length;i+=2){
  const atom=parts[i],prefix=/^[万亿]/u.exec(atom)?.[0],base=atoms.get(prefix?atom.slice(1):atom)
  if(!base||prefix&&!base.base)fail('单位无法核验，请使用明确的基本单位及每项分母，如元/平方米/年。')
  const powers=base.base?{[base.base]:base.power}:{}
  multiplyUnit(result,{powers,factor:base.factor*(scales[prefix]??1)},parts[i-1]==='/'?-1:1)
 }
 return result
}
function headerUnit(text){
 const label=text.trim().match(/\((?:单位\s*[:：]\s*)?([^()]+)\)\s*[:：=]?\s*$|单位\s*[:：]\s*([^,;。\n|]+?)\s*[:：=]?\s*$/u)
 const name=(label?.[1]??label?.[2]??text.trim()).trim()
 if(!wholeUnit.test(name))return null
 return unitScale(name)
}
function tableUnit(text,index){
 const lineStart=text.lastIndexOf('\n',index-1)+1,nextLine=text.indexOf('\n',index)
 const line=text.slice(lineStart,nextLine<0?text.length:nextLine)
 const delimiter=line.includes('|')?'|':line.includes('\t')?'\t':null
 if(!delimiter)return null
 const cells=line.split(delimiter),column=text.slice(lineStart,index).split(delimiter).length-1
 for(const previous of text.slice(0,Math.max(0,lineStart-1)).split('\n').reverse()){
  const row=previous.split(delimiter)
  if(row.length!==cells.length)return null
  if(row.every(cell=>/^\s*:?-*:?\s*$/u.test(cell)))continue
  // Data cells may follow the same header. Stop at the nearest nonnumeric cell in this column.
  if(/^[+\-]?\d[\d.,\s%]*$/u.test(row[column].trim()))continue
  return headerUnit(row[column])
 }
 return null
}
function appendDenominator(unit,label){
 const denominator=unitScale(label)
 for(const [base,power] of Object.entries(denominator.powers)){
  if(times.has(base)&&Object.entries(unit.powers).some(([key,exponent])=>times.has(key)&&key!==base&&exponent<0))
   fail('原文中的计量期间互相冲突，请引用明确的单位和期间。')
  if(unit.powers[base]===-power)continue
  multiplyUnit(unit,{powers:{[base]:power},factor:denominator.factor},-1)
 }
}
function sourceUnitAt(text,index,length){
 const after=text.slice(index+length,index+length+180),before=text.slice(Math.max(0,index-180),index)
 const list=followingList.exec(after)
 const tail=list?after.slice(list[0].length):after
 const suffix=unitPrefix.exec(tail)
 if(suffix&&/^[ \t]*[/·*×每]/u.test(tail.slice(suffix[0].length)))return null
 let lead=before.split(/[,，。；;、!?\n|\t]/u).at(-1).trimEnd()
 const header=headerUnit(lead)||tableUnit(text,index)
 if(!suffix)return header
 const unit=unitScale(suffix[1])
 const each=perPrefix.exec(lead)
 if(each){
  for(const part of each[1].split('每').filter(part=>part.trim()))appendDenominator(unit,part)
  lead=lead.slice(0,each.index)
 }
 const period=periodName.exec(lead)
 if(period)appendDenominator(unit,period[1])
 if(header&&(!sameDimension(unit,header)||unit.factor!==header.factor))return null
 return unit
}
function sourceNumber(quote,literal,unit,originalText){
 const excerpt=normalized(quote),original=normalized(originalText),token=normalized(literal).replace(/[ \t]/gu,'')
 const displayed=unitScale(unit),matches=new Set()
 let foundNumber=false
 for(const m of excerpt.matchAll(numbers)){
  const digits=m[0],suffix=excerpt.slice(m.index+digits.length).match(/^[ \t]*([%万亿])/u)?.[1]??''
  if(token!==digits+suffix&&!(token===digits&&scales[suffix]===displayed.factor))continue
  foundNumber=true
  const measured=sourceUnitAt(excerpt,m.index,digits.length)
  if(!measured||!sameDimension(measured,displayed))continue
  // A quotation cropped at a numeral or denominator must not turn a price into a lump sum.
  // Retain enough of the measured expression for independent replay from the quoted text.
  if(excerpt!==original){
   let offset=original.indexOf(excerpt),matchesOriginal=offset>=0
   while(matchesOriginal&&offset>=0){
    const start=offset+m.index
    const actual=sourceUnitAt(original,start,digits.length)
    matchesOriginal=!/[\d.A-Za-z_+负-]/u.test(original[start-1]??'')&&!!actual&&
     sameDimension(measured,actual)&&measured.factor===actual.factor
    offset=original.indexOf(excerpt,offset+excerpt.length)
   }
   if(!matchesOriginal)continue
  }
  matches.add(Number(digits.replaceAll(',','').replace(/^负/u,'-'))*measured.factor/displayed.factor)
 }
 if(matches.size!==1)fail(foundNumber?'数值的单位或计量期间与原文不一致。请引用含相邻单位、期间或同列表头的完整原文。':
  '数值必须对应原文中的完整数值和明确数量级，保留百分号、万或亿。')
 const [value]=matches
 if(!Number.isFinite(value))fail('数值超出复算范围。')
 return value
}
function verifyStepUnits(operation,operands,weights,output){
 if(weights?.some(w=>!sameDimension(w,weights[0])))fail('加权平均的各项权重须具有相同量纲。')
 if(operation==='product'||operation==='ratio'){
  const combined=emptyUnit()
  operands.forEach((unit,i)=>multiplyUnit(combined,unit,operation==='ratio'&&i===1?-1:1))
  if(!sameDimension(combined,output))fail('乘除结果的单位须等于各操作数合成后的量纲。')
 }else if(operands.some(unit=>!sameDimension(unit,output)))fail('加减或同类比较的参数和结果须使用相容单位。')
}
export function calculateWorksheet(payload,evidence){
 const parsed=worksheet.safeParse(payload)
 if(!parsed.success)fail('R04 字段不完整：'+parsed.error.issues.slice(0,4).map(x=>x.path.join('.')).join('、'))
 const {title,inputs,steps}=parsed.data,values=new Map()
 const add=row=>{if(values.has(row.id))fail('参数或计算步骤编号重复。');values.set(row.id,row);return row}
 const parameters=inputs.map(i=>{
  const bare=i.sourceId.startsWith('material:')?i.sourceId.slice(9):null
  const sourceId=bare&&z.uuid().safeParse(bare).success&&!evidence.some(e=>e.sourceId===i.sourceId)?bare:i.sourceId
  const sources=evidence.filter(e=>e.sourceId===sourceId&&/^[a-f0-9]{64}$/u.test(e.contentHash)&&norm(e.text).includes(norm(i.quote)))
  const [source]=sources
  if(!source)fail('输入必须引用本次实际读取的原文或已核验的交接引文。请核对材料编号并逐字复制包含数值的原句，保留单位。仅更换参数 id 无法修复引文；取得原文前将该算式留作待核。')
  const value=sourceNumber(i.quote,i.literal,i.unit,source.text)
  if(sources.slice(1).some(e=>e.contentHash!==source.contentHash||sourceNumber(i.quote,i.literal,i.unit,e.text)!==value))
   fail('同一数值对应不同原件版本或单位，请引用可以唯一定位的原文。')
  return add({...i,sourceId,value,contentHash:source.contentHash,...(source.locator?{locator:source.locator}:{})})
 })
 const get=key=>values.get(key)??fail('操作数须引用已登记的原始参数或先前计算结果。')
 const results=steps.map(s=>{
  const operands=s.operands.map(get),weights=s.weights?.map(get)
  const display=unitScale(s.unit)
  verifyStepUnits(s.operation,operands.map(x=>unitScale(x.unit)),weights?.map(x=>unitScale(x.unit)),display)
  if((s.operation==='weighted_mean')!==!!weights)fail('权重仅用于加权平均。')
  const baseValue=x=>x.value*unitScale(x.unit).factor
  const value=calculateModuleOperation(s.operation,operands.map(baseValue),weights?.map(baseValue))/display.factor
  if(!Number.isFinite(value))fail('数值超出复算范围。')
  return add({...s,value,basis:[...operands,...(weights??[])].some(x=>x.basis==='scenario')?'scenario':'source'})
 })
 const record={skillId:'R04',tool:calculationTool,title,inputs:parameters,steps:results}
 return {...record,hash:digest(record)}
}
export function verifiedCalculation(value){
 if(value?.skillId!=='R04'||value.tool!==calculationTool||!Array.isArray(value.inputs)||!Array.isArray(value.steps))return false
 try{const {hash,...record}=value;return hash===digest(record)}catch{return false}
}
export function verifyCalculationSources(receipts,task,materials,baseEvidence,reads){
 if(!receipts.length)return
 const context=calculationContext(task,materials,baseEvidence)
 if(!context)fail('复算超出本节正式登记的能力范围。')
 for(const read of reads)registerCalculationRead({...read,path:read.sourceRelativePath},context.materials,context.evidence)
 for(const {callId,...r} of receipts){
  if(!callId||!verifiedCalculation(r))fail('本节复算缺少真实工具回执。')
  const inputs=r.inputs.map(({value,contentHash,locator,...i})=>{
   if(!context.evidence.some(e=>e.sourceId===i.sourceId&&e.contentHash===contentHash&&
    (locator==null||locator===e.locator)&&norm(e.text).includes(norm(i.quote))))fail('复算输入缺少本节已核原文或对应定位。')
   return i
  })
  const steps=r.steps.map(({value,basis,...s})=>s)
  const replay=calculateWorksheet({title:r.title,inputs,steps},context.evidence)
  if(replay.inputs.some((input,i)=>input.value!==r.inputs[i].value||input.contentHash!==r.inputs[i].contentHash)||
   replay.steps.some((s,i)=>s.value!==r.steps[i].value||s.basis!==r.steps[i].basis))fail('复算与已核原文、参数、公式或情景口径不一致。')
 }
}

// Only registered files with successful, matching content reads become available to the calculator.
export function calculationContext(task,materials,baseEvidence){
 if(!calculationAllowed(task))return null
 const evidence=[]
 for(const e of baseEvidence){
  if(!['content','official_policy','official_public'].includes(e.kind)||typeof e.quote!=='string'||!e.quote.trim())continue
  const sourceId=e.materialId??e.sourceId
  const contentHash=e.contentHash??e.sourceHash??materials.find(m=>m.sourceId===sourceId)?.sha256
  if(sourceId&&contentHash)evidence.push({sourceId,contentHash,text:e.quote,locator:e.locator})
 }
 return {materials:materials.map(({sourceId,path,sha256})=>({sourceId,path,sha256})),evidence}
}
export function registerCalculationRead(output,materials,evidence){
 if(output?.status!=='ok')return
 const file=materials.find(m=>m.path===output.path&&m.sha256===output.contentHash)
 if(!file)return
 const pieces=Array.isArray(output.pages)?output.pages.filter(p=>!p.needsOcr).map(p=>({text:p.text,locator:'物理页 '+p.page})):
  [{text:output.text,locator:'行 '+output.startLine+'–'+output.endLine}]
 for(const piece of pieces)if(typeof piece.text==='string'&&piece.text)evidence.push({sourceId:file.sourceId,contentHash:file.sha256,...piece})
}

