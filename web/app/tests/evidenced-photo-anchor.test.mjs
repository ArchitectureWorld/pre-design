import test from 'node:test'
import a from 'node:assert/strict'
import {evidencedPhotoAnchor as run} from '../src/evidenced-photo-anchor.mjs'
const hash='ab'.repeat(32)
const fixture=()=>({selector:{phrase:'坡地林缘过渡',conclusionIndex:0,evidenceIndex:0},taskId:'terrain',
 approvedTaskIds:new Set(['terrain']),findingHash:hash,
 pageItem:{paragraphs:['该区资源类型多样。','场地坡地林缘过渡，地块级坡度以核实为前提。'],evidenceIndexes:[0],
 researchRefs:[{taskId:'terrain',findingHash:hash,conclusionIndexes:[0]}]},
 finding:{taskId:'terrain',status:'supported',conclusions:[{kind:'fact',text:'第八页描述场地坡地林缘过渡。',assumptions:[],evidenceIndexes:[0]}]},
 evidence:[{kind:'content',materialId:'doc',locator:'PDF 物理第 8 页',quote:'上游有村落，坡地林缘过渡。'}]})
test('second paragraph and exact cited fact ground a standalone visual observation',()=>{
 const f=fixture(),r=run(f);a.equal(r?.phrase,'坡地林缘过渡');a.equal(r?.sourceHash.length,64)
})
for(const [name,change] of Object.entries({
 'same wording from wrong card':f=>{f.finding.taskId='others'},
 'imported public material':f=>{f.evidence[0].kind='official_public'},
 'not on the page':f=>{f.pageItem.paragraphs.length=1},
 'live statement denies the feature':f=>{f.pageItem.paragraphs[1]='场地未见坡地林缘过渡。'},
 'ambiguous two occurrences':f=>{f.pageItem.paragraphs.push('坡地林缘过渡。')},
 'citation missing':f=>{f.pageItem.evidenceIndexes=[]},
 'version changed':f=>{f.findingHash='cd'.repeat(32)},
 'unapproved':f=>f.approvedTaskIds.clear(),
 'conditional idea is not observed fact':f=>f.finding.conclusions[0].kind='proposal',
 'photo cannot certify water quality':f=>{f.selector.phrase='岸线水质良好'},
 'cited quote denied it':f=>{f.evidence[0].quote='此处无坡地林缘过渡。'},
}))test('reject '+name,()=>{const f=fixture();change(f);a.equal(run(f),null)})
