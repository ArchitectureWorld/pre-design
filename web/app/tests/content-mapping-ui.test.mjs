import test from 'node:test'
import assert from 'node:assert/strict'
const mod=await import('../src/layout-library/content-mapping-ui.js').catch(()=>({}))
const slots=[{role:'text',binding:'heading',purpose:'heading'},{role:'text',binding:'body',purpose:'body'}]
const source={sourceFingerprint:'a'.repeat(64),sources:[{source:{field:'paragraphs',index:0},quote:'完整<原文>'},{source:{field:'points',index:0},quote:'另一段'}]}
test('explicit UI selection emits exact source references without guessing or modifying prose',()=>{assert.equal(typeof mod.mappingForSelections,'function');const result=mod.mappingForSelections(slots,source,{heading:'0',body:'1'});assert.deepEqual(result,{sourceFingerprint:source.sourceFingerprint,entries:[{source:{field:'paragraphs',index:0},quote:'完整<原文>',targetKey:'heading'},{source:{field:'points',index:0},quote:'另一段',targetKey:'body'}]});assert.equal(source.sources[0].quote,'完整<原文>')})
test('mapping UI rejects duplicate selections, missing targets and unknown options',()=>{for(const selection of [{heading:'0',body:'0'},{heading:'0'},{heading:'0',body:'9'}])assert.throws(()=>mod.mappingForSelections(slots,source,selection))})
