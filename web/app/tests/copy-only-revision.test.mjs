import {test} from 'node:test'
import assert from 'node:assert/strict'
import {preservesCopyOnlyPage as keep} from '../src/copy-only-revision.mjs'
const item={id:'b-item-1',title:'Original',paragraphs:['Before'],points:['Point'],evidenceIndexes:[0,2],presentation:{layout:'table',note:'Existing archival context'},table:{columns:['A','B'],rows:[['200','Unavailable']]}}
const original={blocks:[{id:'b',items:[item],internalNotes:['Existing note']}]}
const valid={blocks:[{id:'b',items:[{...item,title:'New title',paragraphs:['After'],points:['New reason']}],internalNotes:[]}]}
const run=x=>keep(original,x,'b',item.id)
test('allows a copy edit with the original native table and evidence',()=>assert.equal(run(valid),true))
for(const [name,fn] of [
 ['dropped table',p=>delete p.table],
 ['changed number',p=>p.table.rows[0][0]='100'],
 ['changed evidence',p=>p.evidenceIndexes.push(3)],
 ['changed layout',p=>p.presentation.layout='focus'],
 ['changed internal production note',p=>p.presentation.note='Removed at request'],
 ['new diagram',p=>p.diagram={nodes:[]}],
 ['foreign page',p=>p.id='other-item'],
])test('rejects '+name,()=>{const x=structuredClone(valid);fn(x.blocks[0].items[0]);assert.equal(run(x),false)})
test('rejects extra blocks and internal instructions',()=>{
 const extra=structuredClone(valid);extra.blocks.push({id:'other'})
 assert.equal(run(extra),false)
 const notes=structuredClone(valid);notes.blocks[0].internalNotes=['New process note']
 assert.equal(run(notes),false)
 assert.equal(run({blocks:[{id:'b'}]}),false)
})
