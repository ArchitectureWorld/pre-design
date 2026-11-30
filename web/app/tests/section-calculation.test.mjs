import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {calculateWorksheet,calculationAllowed,verifyCalculationSources} from '../src/section-calculation.mjs'
import {digest} from '../src/dossier/contract.mjs'
import {calculationReceipts} from '../../worker/material-read-receipts.mjs'

const text='中心试运营书列出可用面积200平方米、年度单价40元/平方米。低情景为25%，高情景为50%，年度固定费用0.1万元。'
const hash=createHash('sha256').update(text).digest('hex')
const evidence=[{sourceId:'source-1',contentHash:hash,text}]
const arg=(id,literal,unit,basis='source')=>({id,label:id,sourceId:'source-1',quote:text,literal,unit,basis})
const input={title:'两种使用情景',inputs:[arg('area','200','平方米'),arg('price','40','元/平方米/年','scenario'),arg('low','25%','比例','scenario'),arg('high','50%','比例','scenario'),arg('cost','0.1万','元/年')],
 steps:[{id:'full',label:'满用年收入',operation:'product',operands:['area','price'],unit:'元/年'},{id:'gross','label':'低使用率收入',operation:'product',operands:['full','low'],unit:'元/年'},{id:'net',label:'低使用率经营净额',operation:'difference',operands:['gross','cost'],unit:'元/年'},{id:'gross2',label:'高使用率收入',operation:'product',operands:['full','high'],unit:'元/年'},{id:'net2',label:'高使用率经营净额',operation:'difference',operands:['gross2','cost'],unit:'元/年'}]}
test('R04 仅使用已核原文的完整数值，保留原单位和情景条件，按顺序独立复算',()=>{
 const r=calculateWorksheet(input,evidence)
 assert.equal(r.tool,'preplanning_calculate');assert.equal(r.skillId,'R04');assert.match(r.hash,/^[a-f0-9]{64}$/)
 assert.deepEqual(r.steps.filter(s=>s.id==='net'||s.id==='net2').map(s=>[s.value,s.unit,s.basis]),[[1000,'元/年','scenario'],[3000,'元/年','scenario']])
 assert.equal(r.inputs[4].value,1000);assert.equal(r.inputs[0].contentHash,hash)
 assert.equal(calculateWorksheet(input,evidence).hash,r.hash)
 assert.throws(()=>calculateWorksheet(input,[]),/原文/)
 for(const bad of ['20','0.1','25','2500','-40']){const altered=structuredClone(input);altered.inputs[0].literal=bad;assert.throws(()=>calculateWorksheet(altered,evidence),/数值/)}
})
test('计算引用与单位不一致、零分母、非有限结果不产生成功回执',()=>{
 for(const step of [
  {id:'net',label:'重复编号',operation:'sum',operands:['unknown'],unit:'元/年'},
  {id:'x',label:'单位不一致',operation:'difference',operands:['area','cost'],unit:'平方米'},
  {id:'area',label:'重复参数',operation:'sum',operands:['area'],unit:'平方米'}
 ])assert.throws(()=>calculateWorksheet({...input,steps:[step]},evidence))
 const zero={...input,steps:[{id:'none',label:'相同值之差',operation:'difference',operands:['cost','cost'],unit:'元/年'},{id:'x',label:'除零',operation:'ratio',operands:['cost','none'],unit:'比例'}]}
 assert.throws(()=>calculateWorksheet(zero,evidence))
})
test('使用真实工具调用/结果配对留存R04；模型自报、失败和被篡改数值均不采信',()=>{
 const receipt=calculateWorksheet(input,evidence)
 const call={type:'tool/call',data:{callId:'tool-1',name:'preplanning_calculate'}}
 const result=obj=>({type:'tool/result',data:{message:{toolCallId:'tool-1',content:[{type:'text',text:JSON.stringify(obj)}]}}})
 const events=[call,result(receipt)]
 assert.equal(calculationReceipts(events)[0].callId,'tool-1')
 assert.equal(calculationReceipts([result(receipt)]).length,0)
 assert.equal(calculationReceipts([{...call,data:{...call.data,name:'web_fetch'}},result(receipt)]).length,0)
 const changed=structuredClone(receipt);changed.steps[0].value=999
 assert.equal(calculationReceipts([call,result(changed)]).length,0)
})
test('已绑定节共享正式登记的 R04 职责，自定义节只开放所属章已有的候选计算方法',()=>{
 assert.equal(calculationAllowed({chapterId:'10',sectionBinding:{sectionId:'S10.01',roles:{support:['R04']}}}),true)
 assert.equal(calculationAllowed({chapterId:'10',sectionBinding:{sectionId:'S10.01',roles:{reference:['R04']}}}),false)
 assert.equal(calculationAllowed({chapterId:'09',skillIds:['C09.01']}),true)
 assert.equal(calculationAllowed({chapterId:'01',skillIds:['C01.01']}),false)
})


test('真实 R04 复算随候选冻结交给独立审核与写稿，模型回复不能自填计算记录',async()=>{
 const {sectionCandidate,sectionReview,sectionHandoff,sectionPrompt}=await import('../src/section-agents.mjs')
 const task={id:'outline-10-1',title:'经营边界',chapterId:'10',depth:'quantitative',skillIds:['C10.02'],scope:{}}
 const raw={finding:{taskId:task.id,status:'conditional',skillIds:['C10.02'],answer:'基于已核参数推演情景。',conclusions:[{kind:'inference',text:'依据来源所列情景推演。',evidenceIndexes:[0],assumptions:['使用率按原文情景。']}],gaps:[]}}
 const source={kind:'content',materialId:'source-1',contentHash:hash,quote:text,filename:'材料.txt',locator:'第1行'}
 const calc={...calculateWorksheet(input,evidence),callId:'trusted-id'}
 const args={task,baseEvidence:[source],materials:[],materialReads:[],webReads:[],calculations:[calc]}
 const frozen=sectionCandidate(JSON.stringify(raw),args)
 assert.deepEqual(frozen.calculations,[calc])
 const foreign={...source,materialId:'other-project'}
 assert.throws(()=>sectionCandidate(JSON.stringify(raw),{...args,baseEvidence:[foreign]}),/本节.*原文|复算.*原文/)
 assert.throws(()=>sectionCandidate(JSON.stringify({...raw,calculations:[calc]}),args),/字段/)
 const review=sectionPrompt({role:'review',spec:task,candidate:frozen,feedback:[]},{name:'技术联调'},{draft:{conditions:[]}},{payload:{researchPlan:{skillCatalog:[]}}},[],null,'',false)
 assert.deepEqual(JSON.parse(review.split('\n任务数据：').at(-1)).verifiedCalculations,[calc])
 const decision=sectionReview(JSON.stringify({taskId:task.id,candidateHash:frozen.candidateHash,decision:'pass',issues:[]}),task,frozen)
 const handoff=sectionHandoff('run',[source],[],[task],[{taskId:task.id,candidate:frozen,review:decision}])
 assert.deepEqual(handoff.calculations,[{taskId:task.id,receipts:[calc]}])
})


test('计算按声明的显示单位换算万元和百分比，保留间隔及原文字形',()=>{
 const context='收入42 万元，成本17万元。实际比例为25％。',sourceId='finance'
 const sources=[{sourceId,text:context,contentHash:createHash('sha256').update(context).digest('hex')}]
 const parameter=(id,literal,unit)=>({id,label:id,sourceId,quote:context,literal,unit,basis:'source'})
 const steps=[{id:'net',label:'差额',unit:'万元',operation:'difference',operands:['a','b']}]
 const make=(a,b)=>calculateWorksheet({title:'单位复核',inputs:[parameter('a',a,'万元'),parameter('b',b,'万元')],steps},sources)
 assert.equal(make('42','17万').steps[0].value,25)
 assert.equal(make('42 万','17').inputs[0].value,42)
 const rate=calculateWorksheet({title:'比例口径',inputs:[parameter('p','25％','比例'),parameter('a','42 万','元')],steps:[{id:'result',label:'条件金额',operation:'product',operands:['p','a'],unit:'元'}]},sources)
 assert.equal(rate.steps[0].value,105000)
 assert.equal(calculateWorksheet({title:'百分数显示',inputs:[parameter('p','25%','%'),parameter('a','42 万','元')],steps:[{id:'result',label:'条件金额',operation:'product',operands:['a','p'],unit:'元'}]},sources).steps[0].value,105000)
})

function sourceWorksheet(source,parameters,steps){
 const sourceId='verified-original',contentHash=createHash('sha256').update(source).digest('hex')
 const inputs=parameters.map(([id,literal,unit,quote=source,basis='source'])=>({id,label:id,literal,unit,quote,basis,sourceId}))
 return calculateWorksheet({title:'原件复算',inputs,steps:steps.map(([id,operation,operands,unit])=>({id,label:id,operation,operands,unit}))},[{sourceId,text:source,contentHash}])
}

test('引用内的完整数字必须有相邻单位，不能借用别处的单位或省略已有期间',()=>{
 const source='可出租面积200平方米，运营费用16万元。年度租金假设按每平方米480元。'
 for(const [literal,unit,quote] of [
  ['200','元',source],['200','元','200'],['480','元',source],['480','元','480元'],
  ['480','元/平方米','每平方米480元'],['16万','元/年',source],
 ]){
  assert.throws(()=>sourceWorksheet(source,[['a',literal,unit,quote]],[['result','sum',['a'],unit]]),/单位|期间|量纲/,literal+' '+unit)
 }
 assert.throws(()=>sourceWorksheet('预算值为200。',[['a','200','元']],[['result','sum',['a'],'元']]),/单位|期间/)
})

test('乘除计算结果必须与操作数合成的量纲一致',()=>{
 const source='地块面积200平方米，建设预算16万元。'
 const params=[['area','200','平方米'],['cost','16万','元']]
 for(const [operation,operands,unit] of [['product',['area','cost'],'人'],['ratio',['cost','area'],'元'],['ratio',['area','area'],'平方米']]){
  assert.throws(()=>sourceWorksheet(source,params,[['x',operation,operands,unit]]),/单位|量纲/)
 }
 assert.equal(sourceWorksheet(source,params,[['price','ratio',['cost','area'],'元/平方米']]).steps[0].value,800)
 assert.equal(sourceWorksheet(source,params,[['share','ratio',['area','area'],'%']]).steps[0].value,100)
})

test('一年内的收支情景按面积、每平方米年度租金和明确费用期间逐步换算',()=>{
 const source='可出租面积8000平方米。年度租金假设按每平方米480元，商场稳定运营固定费用每年240万元。目标经营情景出租率60%、75%、90%。'
 const params=[['area','8000','平方米'],['price','480','元/(平方米·年)'],['cost','240万','元/年'],
  ['low','60%','比例',source,'scenario'],['mid','75%','%',source,'scenario'],['high','90%','比例',source,'scenario']]
 const steps=[['full','product',['area','price'],'万元/年'],...['low','mid','high'].flatMap(id=>[
  [id+'Income','product',['full',id],'元/年'],[id+'Net','difference',[id+'Income','cost'],'万元/年'],
 ])]
 const sheet=sourceWorksheet(source,params,steps)
 assert.deepEqual(sheet.inputs.map(i=>i.value),[8000,480,2400000,.6,75,.9])
 assert.deepEqual(sheet.steps.filter(s=>s.id.endsWith('Net')).map(s=>[s.value,s.unit,s.basis]),[[-9.6,'万元/年','scenario'],[48,'万元/年','scenario'],[105.6,'万元/年','scenario']])
 assert.equal(sourceWorksheet(source,params,steps).hash,sheet.hash)
})

test('含表头的原件按当前列取单位，不能借相邻列的数量级或币种',()=>{
 const table='| 方案 | 可租面积（平方米） | 固定费用（万元/年） |\n| --- | --- | --- |\n| 甲 | 240 | 36 |'
 const inputs=[['area','240','平方米'],['cost','36','元/年']]
 assert.equal(sourceWorksheet(table,inputs,[['annual','sum',['cost'],'元/年']]).steps[0].value,360000)
 assert.throws(()=>sourceWorksheet(table,[['x','240','元/年']],[['total','sum',['x'],'元/年']]),/单位|量纲/)
 const unitless='| 指标 | 读数 |\n| 费用（万元） | 未定 |\n| 容量 | 24 |'
 assert.throws(()=>sourceWorksheet(unitless,[['x','24','万元']],[['total','sum',['x'],'万元']]),/单位|量纲/)
})

test('同一原件已有完整读段时，旧交接的短句不能把每平方米的年租金当作总额',()=>{
 const quote='480元',original='年度租金按每平方米480元。',sourceId='original',contentHash=digest(original)
 const parameter={id:'p',label:'金额',literal:'480',unit:'元',sourceId,quote,basis:'source'}
 const payload={title:'原始读段',inputs:[parameter],steps:[{id:'x',label:'合计',operation:'sum',operands:['p'],unit:'元'}]}
 assert.throws(()=>calculateWorksheet(payload,[{sourceId,contentHash,text:quote},{sourceId,contentHash,text:original}]),/单位|期间/)
})

test('复算检查冻结的输入值，旧回执中即使未被公式引用的错误参数也退回',()=>{
 const task={chapterId:'10',skillIds:['C10.02']},source={kind:'content',materialId:'source-1',contentHash:hash,quote:text}
 const original=calculateWorksheet({...input,steps:[input.steps[0]]},evidence)
 const {hash:priorHash,...saved}=structuredClone(original)
 saved.inputs.find(i=>i.id==='cost').value=0.1
 const stored={...saved,hash:digest(saved),callId:'test-frozen-input'}
 assert.notEqual(stored.hash,priorHash)
 assert.throws(()=>verifyCalculationSources([stored],task,[],[source],[]),/复算|参数/)
})

test('保留财务原文中的负数，明确月费用不能作为年费用',()=>{
 const source='经营结果为负40万元，每月固定费用32万元。'
 assert.equal(sourceWorksheet(source,[['n','负40万','元']],[['value','sum',['n'],'元']]).steps[0].value,-400000)
 assert.throws(()=>sourceWorksheet(source,[['n','40万','元']],[['value','sum',['n'],'元']]),/数值/)
 assert.throws(()=>sourceWorksheet(source,[['n','32万','元/年']],[['value','sum',['n'],'元/年']]),/单位|期间/)
})

test('数字列表可共用原文末尾的单位，不能跨空白表格或猜测多层分母',()=>{
 const comparison='样本甲、乙租金分别420、510元每平方米每年。'
 const pair=[['x','420','元/平方米/年'],['y','510','元/平方米/年']]
 assert.equal(sourceWorksheet(comparison,pair,[['gap','difference',['y','x'],'元/(平方米·年)']]).steps[0].value,90)
 const delimited='| 费用 | 金额（万元/年） |\n\n| 新数据 | 22 |'
 assert.throws(()=>sourceWorksheet(delimited,[['n','22','元/年']],[['value','sum',['n'],'元/年']]),/单位|期间/)
 const nested='报价42元/(平方米/年)。'
 assert.throws(()=>sourceWorksheet(nested,[['n','42','元/平方米/年']],[['value','sum',['n'],'元/平方米/年']]),/单位|量纲|分母/)
})


test('复算识别已登记原件的 material 前缀，并把正式编号写回收执',()=>{
 const uuid='161b8891-e314-41af-b668-6761f60040f5'
 const request={...input,inputs:input.inputs.map(v=>({...v,sourceId:'material:'+uuid}))}
 const result=calculateWorksheet(request,[{...evidence[0],sourceId:uuid}])
 assert.ok(result.inputs.every(i=>i.sourceId===uuid))
 const altered=structuredClone(request);altered.inputs[0].quote='未曾读取的文字。'
 assert.throws(()=>calculateWorksheet(altered,[{...evidence[0],sourceId:uuid}]),/原文/)
 assert.throws(()=>calculateWorksheet(request,evidence),/原文/)
})
