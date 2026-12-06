import test from 'node:test'
import assert from 'node:assert/strict'
import {z} from 'zod'
import {pageIntentSchema} from '../src/layout-library/page-intent.mjs'
import {chooseLayout,resolvePage,exportReusable,packageDigest} from '../src/layout-library/contract.mjs'
import {compileNativeDesignPackageV3} from '../src/layout-library/native-design-compiler.mjs'
import {designSpecSchema,designSpecSchemaFor} from '../src/layout-library/design-spec.mjs'
import {validateReferenceProfile} from '../src/layout-library/reference-profile.mjs'
import {nativeDesignInput} from './fixtures/native-design-v3-fixture.mjs'
import {profileFixture,sourceSha256} from './fixtures/reference-workflow.mjs'
import {reuseGuideHtml} from '../src/layout-library/reuse-guide-ui.js'

function pairedPackage(){
 const input=nativeDesignInput(),profile=input.designSpec.profile
 profile.archetypes[0].expression={relationships:['explanation'],visualPriority:'image',familyId:'family-1'}
 const comparison={...structuredClone(profile.archetypes[0]),id:'comparison',expression:{relationships:['comparison'],visualPriority:'balanced',familyId:'family-2'}}
 profile.archetypes.push(comparison)
 profile.deckPattern={archetypeOrder:['archetype-1','comparison']}
 input.designSpec.masterLayoutGraph.push({id:'layout-2',kind:'layout',parentId:'master-1',archetypeId:'comparison',evidenceIds:['evidence-1']})
 input.prototypes.push({...structuredClone(input.prototypes[0]),id:'compare-page',label:'对照分析',archetypeId:'comparison'})
 return compileNativeDesignPackageV3(input)
}
const item=()=>({title:'两种入口组织的条件与取舍',paragraphs:['入口组织需要协调公共到达与后勤通行。'],points:['南侧集中公共到达，东侧保留后勤通道。'],
 figure:{materialId:'11111111-1111-4111-8111-111111111111',caption:'入口组织示意'},evidenceIndexes:[0],presentation:{layout:'composition'}})

test('same complete content selects a different supported archetype for comparison and explanation',()=>{
 const pkg=pairedPackage(),page={id:'page-1',number:1,item:item()},before=structuredClone(pkg)
 page.item.pageIntent={purpose:'说明两个入口组织的取舍',relationship:'comparison',visualPriority:'balanced'}
 const comparison=resolvePage({page,globalPackage:pkg})
 assert.equal(comparison.layout.id,'compare-page')
 assert.deepEqual(comparison.layoutSelection,{version:1,method:'page-intent',archetypeId:'comparison',matched:{relationship:true,visualPriority:true}})
 page.item.pageIntent={relationship:'explanation',visualPriority:'image'}
 assert.equal(resolvePage({page,globalPackage:pkg}).layout.id,'mixed-page')
 assert.deepEqual(pkg,before,'selection cannot mutate the approved resource')
 assert.equal(page.item.points.length,1,'selection cannot rewrite project content')
})

test('capacity and explicit bindings take precedence over semantic affinity',()=>{
 const pkg=pairedPackage(),content={...item(),pageIntent:{relationship:'comparison'}}
 pkg.layouts[1].contentFitRules.maxClaimCharacters=1
 assert.equal(chooseLayout(pkg,content).id,'mixed-page')
 assert.throws(()=>chooseLayout(pkg,{...content,presentation:{archetypeId:'comparison'}}),/指定页面原型/)
 assert.equal(chooseLayout(pairedPackage(),content,'mixed-page').id,'mixed-page')
 assert.equal(chooseLayout(pairedPackage(),{...content,presentation:{archetypeId:'archetype-1'}}).id,'mixed-page')
})

test('old pages preserve selection order and purpose prose never enters exported resources',()=>{
 const pkg=pairedPackage(),page={id:'page-1',number:1,item:item()}
 assert.equal(chooseLayout(pkg,page.item).id,'mixed-page')
 assert.equal(resolvePage({page,globalPackage:pkg}).layoutSelection,undefined)
 page.item.pageIntent={purpose:'PRIVATE PROJECT PURPOSE',relationship:'comparison'}
 page.nativeLayout=resolvePage({page,globalPackage:pkg})
 const reusable=exportReusable(page,'可复用对照页')
 assert.deepEqual(reusable.designProfile.deckPattern.archetypeOrder,['comparison'])
 assert.deepEqual(reusable.designProfile.archetypes[0].expression,pkg.designProfile.archetypes[1].expression)
 assert(!JSON.stringify(reusable).includes('PRIVATE PROJECT PURPOSE'))
 const guide=reuseGuideHtml(pkg)
 assert.match(guide,/data-reference-expression/)
 assert.match(guide,/比较取舍/)
 assert.match(guide,/data-reference-rhythm/)
 assert.match(guide,/项目页数与顺序仍由内容决定/)
})

test('reference expressions require matching observations or explicit inferred provenance',()=>{
 const profile=profileFixture({page:1,factId:'background-1'})
 profile.archetypes[0].expression={relationships:['comparison'],visualPriority:'balanced'}
 const observations=[{pages:[{fileSha256:sourceSha256,pageNumber:1,pageType:'mixed',structure:'asymmetric-columns',density:'medium',facts:[{id:'background-1',property:'background',value:'#ffffff'}]}]}]
 assert.throws(()=>validateReferenceProfile(profile,{observations}),/表达关系/)
 observations[0].pages[0].facts.push({id:'expression-1',property:'expression',value:structuredClone(profile.archetypes[0].expression)})
 profile.evidence.push({id:'expression-proof',provenance:'observed',fileSha256:sourceSha256,pageNumber:1,factId:'expression-1'})
 profile.archetypes[0].evidenceIds.push('expression-proof')
 assert.doesNotThrow(()=>validateReferenceProfile(profile,{observations}))
 profile.archetypes[0].expression.relationships=['spatial']
 assert.throws(()=>validateReferenceProfile(profile,{observations}),/表达关系/)
})

test('new expression schemas are explicit while archived model schema hash stays frozen',()=>{
 assert.equal(packageDigest(z.toJSONSchema(designSpecSchema)),'db91df651e93c7f701129dc590d6451a5da7cf87fd39e14f6d76ece2ff111ad7')
 assert(!JSON.stringify(z.toJSONSchema(designSpecSchemaFor())).includes('visualPriority'))
 assert(JSON.stringify(z.toJSONSchema(designSpecSchemaFor(1))).includes('visualPriority'))
 assert.throws(()=>designSpecSchemaFor(2))
 for(const value of [{},{purpose:undefined},{relationship:'pretty'},{visualPriority:'automatic'},{purpose:'x',customerText:'private'}])assert(!pageIntentSchema.safeParse(value).success)
 assert(pageIntentSchema.safeParse({relationship:'spatial'}).success)
})
