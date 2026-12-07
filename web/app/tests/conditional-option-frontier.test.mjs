import test from 'node:test'
import assert from 'node:assert/strict'
import {planConditionalOriginalOptions,conditionalOptionsCardIsScoped,conditionalOptionsResearchPrompt} from '../src/conditional-option-frontier.mjs'
const prereq=(id,chapterId,signed=true)=>({taskId:id,spec:{id,chapterId},state:signed?'approved':'blocked',reason:signed?null:'review',signedApproval:signed,candidateHash:signed?'a'.repeat(64):null})
const fixture=()=>{
 const dependencies=['facts','district','industry','resources']
 const spec={id:'options',chapterId:'07',depth:'conditional',sectionBinding:{basis:'section_id',sectionId:'S03.03',roles:{owner:['C03.01']}},
  materialIds:['source'],externalDependencies:[],requiredResults:[],dependsOn:dependencies}
 const row={taskId:'options',state:'blocked',reason:'dependency',researchCount:0,reviewCount:0,revision:0,candidateId:null,reviewId:null,feedback:[],hasRepairMarker:false,dependencies,spec}
 return {rows:[prereq('facts','01'),prereq('district','02',false),prereq('industry','02',false),prereq('resources','02'),row],
   taskId:'options',priorAttemptTaskIds:['facts','district','industry','resources'],sourceOnly:true,verifiedCurrentOutline:true}
}
test('coarse Chapter 02 context never appears as a hard gate for a registered conditional options task',()=>{
 const args=fixture(),plan=planConditionalOriginalOptions(args)
 assert.deepEqual(plan.hard,['facts']);assert.deepEqual(plan.contextOnly,['district','industry','resources'])
 assert.deepEqual(plan.usable,['resources']);assert.deepEqual(plan.unresolved,['district','industry'])
 assert.equal(plan.output,'conditional_options_without_selection')
 assert.equal(args.rows.at(-1).state,'blocked')
})
test('a genuine method requirement, live dependency, attempted task, custom binding or recommendation never qualifies',()=>{
 for(const mutate of [
  a=>{a.rows[0].state='blocked'},a=>{a.rows[1].state='running'},
  a=>{a.rows.at(-1).spec.requiredResults=[{taskIds:['district']}]},
  a=>{a.rows.at(-1).spec.referenceTaskIds=['industry']},a=>{a.rows.at(-1).spec.requiredResults=[{taskIds:['x']}]},
  a=>{a.rows.at(-1).spec.sectionBinding.basis='chapter_default'},a=>{a.rows.at(-1).spec.sectionBinding.sectionId='S03.04'},
  a=>{a.priorAttemptTaskIds.push(a.taskId)},a=>{a.rows.at(-1).researchCount=1},a=>{a.rows.at(-1).hasRepairMarker=true},
  a=>{a.verifiedCurrentOutline=false},a=>{a.sourceOnly=false},a=>{a.rows.at(-1).spec.externalDependencies=['interview']},
 ]){const a=fixture();mutate(a);assert.equal(planConditionalOriginalOptions(a),null,mutate.toString())}
})
test('checks actual conditional options and origin, not unsupported output or discarded citations',()=>{
 const c={finding:{taskId:'options',status:'conditional',answer:'两条备选仅供对比。',gaps:['核对开放条件与承载约束。'],
  conclusions:[{kind:'proposal',text:'利用档案所载水岸提出观察步道。',assumptions:['可核查到达和岸线使用条件。'],evidenceIndexes:[0]},
   {kind:'proposal',text:'用现有室内节点承载研学活动。',assumptions:['有合规室内点位供论证。'],evidenceIndexes:[]}]},
  evidence:[{kind:'content',materialId:'source'},{kind:'official_public',materialId:'unused-irrelevant'}]}
 const ok=c=>conditionalOptionsCardIsScoped(c,'options',['source'])
 assert.ok(ok(c))
 for(const change of [
  x=>{x.finding.conclusions[0].kind='fact'},x=>{x.finding.conclusions[0].evidenceIndexes=[1]},
  x=>{x.finding.conclusions[0].evidenceIndexes=[]},x=>{x.finding.conclusions[1].assumptions=[]},
  x=>{x.finding.conclusions[1].text=x.finding.conclusions[0].text},x=>{x.evidence[0].materialId='other'},
  x=>{x.finding.status='supported'},x=>{x.finding.gaps=[]},x=>{x.calculations=[{}]},
 ]){const x=structuredClone(c);change(x);assert.equal(ok(x),false,change.toString())}
})

test('conditional contract finishes after generic guidance and only allows scoped content without renumbering',()=>{
 const before='普通章节可分别写 fact 和 inference。'
 const suffix='\n任务数据：'+JSON.stringify({evidence:[0,1,2,3,4]})
 const output=conditionalOptionsResearchPrompt(before+suffix,[
  {kind:'content',materialId:'scope'}, {kind:'content',materialId:'other'},
  {kind:'metadata',materialId:'scope'}, null, {kind:'content',materialId:'scope'}
 ],['scope'])
 assert.ok(output.startsWith(before))
 assert.ok(output.endsWith(suffix))
 assert.match(output,/只用 proposal/u)
 assert.match(output,/这些内容编号：0、4。/u)
 assert.doesNotMatch(output,/这些内容编号：0、1/u)
 assert.throws(()=>conditionalOptionsResearchPrompt('没有数据边界',[],['scope']),TypeError)
 assert.throws(()=>conditionalOptionsResearchPrompt(before+suffix,[],['scope','scope']),TypeError)
})
