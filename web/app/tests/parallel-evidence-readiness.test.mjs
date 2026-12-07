import test from 'node:test'
import assert from 'node:assert/strict'
import {splitEvidencePrerequisites,applyParallelEvidenceReadiness,sealedParallelEvidence,legacySectionContractText} from '../src/dossier/parallel-evidence-readiness.mjs'
const upstream=[{id:'basics-info',chapterId:'01'},{id:'scope',chapterId:'01'},{id:'metrics',chapterId:'02'}]
const inventory={sectionBinding:{basis:'exact_title',sectionId:'S06.06',roles:{owner:['C06.02']}}}
test('only an explicit source inventory option can bypass non-binding framing; typed prerequisites override it',()=>{
 assert.deepEqual(splitEvidencePrerequisites(inventory,upstream,{enabled:true,planningDepth:'inventory',methodResultIds:['scope','other']}),
  {hard:['scope','other','metrics'],context:['basics-info']})
 assert.deepEqual(splitEvidencePrerequisites(inventory,upstream,{planningDepth:'inventory'}),
  {hard:['basics-info','scope','metrics'],context:[]})
})
test('unknown, reworded, comparative, quantitative and external-dependency tasks retain the verified chain',()=>{
 const guardCases=[
  [inventory,{enabled:true,planningDepth:'quantitative'}],
  [inventory,{enabled:true,planningDepth:'inventory',externalDependencies:['03']}],
  [{sectionBinding:{...inventory.sectionBinding,basis:'adopted_template'}},{enabled:true,planningDepth:'inventory'}],
  [{sectionBinding:{...inventory.sectionBinding,sectionId:'S03.04'}},{enabled:true,planningDepth:'inventory'}],
  [{sectionBinding:{...inventory.sectionBinding,sectionId:'S06.01'}},{enabled:true,planningDepth:'inventory'}],
  [{},{enabled:true,planningDepth:'inventory'}],
 ]
 for(const [task,opts] of guardCases)assert.deepEqual(splitEvidencePrerequisites(task,upstream,opts),{hard:['basics-info','scope','metrics'],context:[]})
})

test('versioned scheduling adds no unapproved context content and holds registered typed producer edges',()=>{
 const a={id:'registered-basic-fact',chapterId:'01',dependsOn:[]}
 const b={id:'other-basic-fact',chapterId:'01',dependsOn:[]}
 const c={id:'terrain-inventory',chapterId:'06',depth:'inventory',sectionBinding:inventory.sectionBinding,dependsOn:[a.id,b.id],
  requiredResults:[{taskIds:[b.id]}],externalDependencies:[]}
 const d={id:'verified-output-required',chapterId:'09',depth:'inventory',sectionBinding:{basis:'exact_title',sectionId:'S03.04',roles:{owner:['C03.02']}},
  dependsOn:[a.id,b.id,c.id],externalDependencies:[]}
 const original=[a,b,c,d],scoped=applyParallelEvidenceReadiness(original,{parallelEvidence:sealedParallelEvidence})
 assert.strictEqual(applyParallelEvidenceReadiness(original,{}),original)
 assert.deepEqual(scoped[2].dependsOn,[b.id]);assert.deepEqual(scoped[2].contextualTaskIds,[a.id])
 assert.match(scoped[2].independentSourceRule,/未审核的前序章节不是事实/)
 assert.equal(scoped[2].requiredResults,c.requiredResults)
 assert.deepEqual(scoped[3],d)
 assert.throws(()=>applyParallelEvidenceReadiness(original,{parallelEvidence:{...sealedParallelEvidence,digest:'bad'}}),{code:'SECTION_PLAN_INVALID'})
})
test('legacy projection removes guarded lines without touching previous contract bytes',()=>{
 const text='common\n // BEGIN parallel-inventory-pilot\n pilot\n // END parallel-inventory-pilot\nlegacy\n'
 assert.equal(legacySectionContractText(text),'common\nlegacy\n')
 assert.throws(()=>legacySectionContractText('x\n// END parallel-inventory-pilot\n'))
})
