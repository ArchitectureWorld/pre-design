
import test from 'node:test'
import a from 'node:assert/strict'
import {recoverHistoricalCarry} from '../src/repair-writer.mjs'
const evidence=[{kind:'content',quote:'现状基准年为2020年。'}]
const path='paragraphs.1', previous='压力来自4处旧污染点；原有管护仍按既有制度执行。';
const draft={id:'draft',evidence,blocks:[{id:'b',items:[{id:'p',paragraphs:['前段',previous],evidenceIndexes:[0]}]}]};
const plan={draftId:'draft',blockId:'b',itemId:'p',evidenceIndexes:[0],originalEvidenceIndexes:[0],
 edits:[{path,previous,requiredPeriod:'2020年',facts:[{index:0,text:'基准年为2020年'}],evidenceIndexes:[0]}]};
const raw=t=>JSON.stringify({changes:[{path,text:t}]});
test('date only recovery retains original paragraph and all other fields',()=>{
 const p=recoverHistoricalCarry(draft,plan,raw('以2020年为基准，曾记录4处污染点和另有12处排污口。'));
 a.equal(p.blocks[0].items[0].paragraphs[1],'以2020年为基准，'+previous+'现状待核。');
 const q=structuredClone(p);q.blocks[0].items[0].paragraphs[1]=previous;a.deepEqual(q,draft)
});
test('requires single matching archived field, certified year, and surplus numerics',()=>{
 for(const z of [raw('以2020年为基准，'+previous),raw('2019年记载4处，另有12处。'),raw('2020年有4处。'),'{','{"changes":[{"path":"sectionText","text":"2020年有4处，有12处。"}]}'])a.equal(recoverHistoricalCarry(draft,plan,z),null);
 const denied=[{...plan,edits:[...plan.edits,...plan.edits]},{...plan,edits:[{...plan.edits[0],requiredPeriod:'2019年'}]},{...plan,edits:[{...plan.edits[0],previous:'2020年已记录4处。'}]}];
 for(const p of denied)a.equal(recoverHistoricalCarry(draft,p,raw('2020年有4处，有12处。')),null);
});
