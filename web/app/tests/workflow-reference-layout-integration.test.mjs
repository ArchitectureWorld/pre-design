import test from 'node:test'
import assert from 'node:assert/strict'
import {parseWorkflowResult} from '../src/workflow-contract.mjs'
import {compileResearchPlan} from '../src/research-matrix.mjs'
import {researchFindingHash} from '../src/report-research-refs.mjs'
import {assertInstanceContent,resolvePage,exportReusable} from '../src/layout-library/contract.mjs'
import {compileNativeDesignPackageV3} from '../src/layout-library/native-design-compiler.mjs'
import {renderNativePage} from '../src/layout-library/render.mjs'
import {draft} from './fixtures/outline.mjs'
import {nativeDesignInput} from './fixtures/native-design-v3-fixture.mjs'

function writingFixture(){
 const data=draft('e8221326-e03b-4b7e-8a69-2fcd23216924')
 data.chapters.find(c=>c.id==='01').tasks=['入口与场地']
 data.chapters.find(c=>c.id==='02').tasks=['周边服务与到达']
 data.evidence=[{...data.evidence[0],quote:'南侧入口连接既有街道。'},
  {...data.evidence[0],filename:'周边服务.txt',quote:'入口周边有可利用的服务空间。'}]
 const outline={flow:['01','02'],version:3,status:'confirmed',draft:data,waivers:[],retainedWaivers:[]}
 const findings=compileResearchPlan(outline).tasks.map((task,index)=>({taskId:task.id,skillIds:[task.skillIds[0]],status:'supported',answer:data.evidence[index].quote,
  conclusions:[{kind:'fact',text:data.evidence[index].quote,evidenceIndexes:[index],assumptions:[]}],gaps:[]}))
 const refs=[{taskId:'outline-02-1',conclusionIndexes:[0]}]
 const block={id:'outline-01-1',heading:'入口服务组织',sectionText:'首期服务拟沿南侧入口集中布置。',sectionEvidenceIndexes:[0,1],researchRefs:refs,
  items:[{title:'南侧入口服务',paragraphs:['南侧入口承接既有街道。','入口周边集中了可利用的服务空间。'],points:[],evidenceIndexes:[0,1],researchRefs:refs,
   pageIntent:{purpose:'说明首期服务集中布置的依据',relationship:'spatial',visualPriority:'text'},presentation:{layout:'columns',note:'两段连续说明入口条件与服务组织。'}}],internalNotes:[]}
 const parsed=parseWorkflowResult(JSON.stringify({blocks:[block]}),outline,block.id,{requireStructured:true,requireReport:true,sectionPages:true,deepReport:true,
  existingResearchFindings:findings,existingResearchReviewed:true,scopedResearch:{}})
 return {item:parsed.blocks[0].items[0],findings,outline,block:parsed.blocks[0]}
}

function textPackage(){
 const input=nativeDesignInput(),profile=input.designSpec.profile,archetype=profile.archetypes[0],layout=input.prototypes[0]
 archetype.roles=archetype.roles.filter(role=>!['image','body'].includes(role))
 archetype.capacity.images=0;archetype.capacity.bodyPoints=0
 archetype.expression={relationships:['explanation'],visualPriority:'text'}
 layout.slots=layout.slots.filter(slot=>!['image','body'].includes(slot.role))
 Object.assign(layout.contentFitRules,{maxImages:0,maxBodyPoints:0,maxBodyCharacters:0})
 const spatial={...structuredClone(archetype),id:'spatial',expression:{relationships:['spatial'],visualPriority:'text'}}
 profile.archetypes.push(spatial)
 input.designSpec.masterLayoutGraph.push({id:'layout-2',kind:'layout',parentId:'master-1',archetypeId:'spatial',evidenceIds:['evidence-1']})
 input.prototypes.push({...structuredClone(layout),id:'spatial-page',label:'空间依据说明',archetypeId:'spatial'})
 return compileNativeDesignPackageV3(input)
}

test('formal writer references and page intent survive selection and rendering without leaking into a shared resource',()=>{
 const {item,findings}=writingFixture(),page={id:'page-1',number:1,chapterTitle:'入口服务组织',item},before=structuredClone(item)
 assert.equal(item.researchRefs[0].findingHash,researchFindingHash(findings[1]))
 assert.doesNotThrow(()=>assertInstanceContent(page))
 page.nativeLayout=resolvePage({page,globalPackage:textPackage()})
 assert.equal(page.nativeLayout.layout.id,'spatial-page')
 const html=renderNativePage(page)
 for(const paragraph of item.paragraphs)assert(html.includes(paragraph))
 assert.deepEqual(page.item,before,'rendering does not discard the frozen references or rewrite the page plan')
 assert(!html.includes(item.researchRefs[0].findingHash))
 const exported=JSON.stringify(exportReusable(page,'空间说明页'))
 for(const privateValue of ['researchRefs','findingHash','outline-02-1',item.pageIntent.purpose,item.paragraphs[0]])
  assert(!exported.includes(privateValue),privateValue+' must stay in the project')
})

test('render admission checks research reference structure without pretending to approve new facts',()=>{
 const {item}=writingFixture()
 for(const refs of [[],[{taskId:'other-project',conclusionIndexes:[0]}],[{taskId:'outline-02-1',conclusionIndexes:[-1]}],[{taskId:'outline-02-1',conclusionIndexes:[0],findingHash:'unknown'}]])
  assert.throws(()=>assertInstanceContent({id:'page-1',item:{...item,researchRefs:refs}}))
 // Actual source permission and hash equality were checked by the writer's
 // approved handoff. Rendering only validates the declared field structure.
 assert.doesNotThrow(()=>assertInstanceContent({id:'page-1',item}))
})

test('single-page writing keeps its frozen references and cannot replace section reference scope',()=>{
 const {item,findings,outline,block}=writingFixture()
 const updated={...structuredClone(item),title:'南侧入口的服务组织'}
 const response={blocks:[{id:block.id,items:[updated],internalNotes:[]}]}
 const options={requireStructured:true,requireReport:true,sectionPages:true,deepReport:true,itemId:item.id,
  existingSectionText:block.sectionText,previousBlocks:[block],existingResearchFindings:findings,existingResearchReviewed:true,scopedResearch:{}}
 const result=parseWorkflowResult(JSON.stringify(response),outline,block.id,options).blocks[0]
 assert.deepEqual(result.items[0].researchRefs,item.researchRefs)
 assert.deepEqual(result.items[0].pageIntent,item.pageIntent)
 assert.equal(result.researchRefs,undefined,'the store retains the existing section on a page revision')
 response.blocks[0].researchRefs=block.researchRefs
 assert.throws(()=>parseWorkflowResult(JSON.stringify(response),outline,block.id,options),/节正文来源保持不变/)
})

test('image-only annotations cannot alter approved page wording, references, version or page intent',()=>{
 const {item,findings,outline,block}=writingFixture()
 const proposed={...structuredClone(item),title:'试图替换正式内容',paragraphs:['试图改写已审判断。'],evidenceIndexes:[79],
  researchRefs:[{taskId:'outline-09-1',conclusionIndexes:[0],findingHash:'f'.repeat(64)}],pageIntent:{relationship:'sequence'}}
 const result=parseWorkflowResult(JSON.stringify({blocks:[{id:block.id,items:[proposed],internalNotes:[]}]}),outline,undefined,{
  requireStructured:true,requireReport:true,sectionPages:true,deepReport:true,existingResearchFindings:findings,existingResearchReviewed:true,scopedResearch:{},
  previousBlocks:[block],noteTargets:[{blockId:block.id,itemIds:[item.id],notes:[{kind:'image',itemId:item.id,text:'调整图片构图。'}]}],
 }).blocks[0].items[0]
 for(const field of ['title','paragraphs','points','evidenceIndexes','researchRefs','pageIntent'])assert.deepEqual(result[field],item[field],field)
})
