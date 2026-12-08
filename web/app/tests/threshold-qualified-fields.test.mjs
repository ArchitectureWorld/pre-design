
import test from 'node:test'
import a from 'node:assert/strict'
import {qualifyWriterPlan,applyQualifiedFields,applyThresholdQualification} from '../src/repair-writer.mjs'
import {approvedQualificationScope} from '../src/historical-qualification-scope.mjs'
const text='校核洪水位37.85m以下受防洪约束。'
const E={kind:'content',materialId:'mat',locator:'p4',quote:'校核洪水位37.85m，泄量155m³/s。',pages:[4]}
const A={kind:'fact',assumptions:[],text:'校核洪水位37.85m。',evidenceIndexes:[0]}
const make=()=>{
 const S={draftId:'new',projectId:'p',ownerId:'own'},draft={...S,id:'new',evidence:[E],blocks:[{id:'b',sectionText:text,body:text,sectionEvidenceIndexes:[0],items:[{id:'i',paragraphs:[text],evidenceIndexes:[0],table:{rows:[[text]]}}]}]};
 const choice={...S,blockId:'b',itemId:'i',targets:['sectionText','paragraphs.0','table.rows.0.0'].map(path=>({path,previous:text,conclusions:[0],thresholdOnly:true}))}
 const proof={...S,taskId:'b',completed:true,approved:true,reviewPass:true,candidate:{evidence:[E],finding:{taskId:'b',conclusions:[A]}}}
 return {draft,choice,proof}
}
test('three proved fields can remove only an unsupported footprint with exact text preserved',()=>{
 const {draft,choice,proof}=make(),scope=approvedQualificationScope({draft,choice,proof});
 const plan=qualifyWriterPlan({draft,scope,evidence:draft.evidence,targets:choice.targets});
 const result=applyThresholdQualification(draft,plan),b=result.blocks[0],s='校核洪水位37.85m为工程参数，淹没范围待核。';
 a.equal(b.body,s);a.equal(b.sectionText,s);a.equal(b.items[0].paragraphs[0],s);a.equal(b.items[0].table.rows[0][0],s);
 a.throws(()=>applyQualifiedFields(draft,plan,JSON.stringify({changes:choice.targets.map(({path})=>({path,text:s+'可以选址。'}))})),{code:'QUALIFIED_COPY_SCOPE'})
})
test('does not accept an unapproved hypothesis or promote a topic if the signed metric is for another value',()=>{
 const x=make();x.proof.candidate.finding.conclusions=[{...A,kind:'inference'}];a.equal(approvedQualificationScope(x),null);
 const y=make();y.proof.candidate.finding.conclusions=[{...A,text:'设计洪水位32m。'}];
 const scope=approvedQualificationScope(y);a.equal(qualifyWriterPlan({draft:y.draft,scope,evidence:y.draft.evidence,targets:y.choice.targets}),null)
})
