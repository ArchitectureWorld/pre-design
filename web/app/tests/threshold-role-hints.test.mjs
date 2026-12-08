import test from 'node:test'
import a from 'node:assert/strict'
import {thresholdRoleHints} from '../src/threshold-role-hints.mjs'
const source={kind:'content',quote:'2000年一遇校核洪水位75.35m，最大泄量693.64m³/s。'}
const v=text=>({kind:'inference',text,evidenceIndexes:[0]})
test('lifts the exact geographic claim when evidence only provides an engineering quantity',()=>{
 const text='校核洪水位75.35m以下空间受防洪调度约束。';
 a.deepEqual(thresholdRoleHints({conclusions:[v(text)]},[source]),[
  {target:'finding.conclusions[0]',original:text.slice(0,-1),evidenceIndexes:[0],reason:'threshold-geography-needs-source'}
 ]);
});
test('separate parameter or explicitly provisional checks are not treated as geographic fact',()=>{
 const results=['校核洪水位75.35m，最大泄量待核。','校核洪水位75.35m以下空间是否属于防洪调度约束范围，尚待核实。','若校核洪水位75.35m以下是淹没范围，需要验证。'];
 a.deepEqual(thresholdRoleHints({conclusions:results.map(v)},[source]),[]);
});
test('supports direct proof of the threshold relation and does not borrow another number',()=>{
 const text='设计潮位3.4m以下场地属于防护区域。'
 a.deepEqual(thresholdRoleHints({conclusions:[v(text)]},[source]),[]);
 a.deepEqual(thresholdRoleHints({conclusions:[v(text)]},[{kind:'content',quote:text}]),[]);
});
test('same-clause indirect antecedents are surfaced, not silently treated as scoped facts',()=>{
 const list=[v('设计洪水位73.95m、校核洪水位75.35m，校核洪水位以下空间受防洪约束。'),
  v('校核洪水位75.35m、设计洪水位73.95m意味着库区该高程以下空间受防洪调蓄与调度约束，范围需另核。')];
 const hints=thresholdRoleHints({conclusions:list},[source]);
 a.deepEqual(hints.map(h=>h.original),['校核洪水位以下空间受防洪约束','该高程以下空间受防洪调蓄与调度约束']);
});
test('does not borrow levels across sentences or flag a doubted inference as an assertion',()=>{
 a.deepEqual(thresholdRoleHints({conclusions:[v('校核洪水位75.35m。该高程以下空间受防洪约束。'),v('校核洪水位75.35m，是否该高程以下空间受防洪约束尚待核实。')]},[source]),[]);
});

test('a potential footprint used as a siting restriction still needs direct spatial evidence',()=>{
 const text='校核洪水位75.35m（吴淞高程）对应的可能淹没范围构成场地利用的防洪安全约束：永久设施应避让该范围。';
 const management={kind:'content',quote:'在已划定的管理范围内，严控开发利用。'};
 const finding={conclusions:[{...v(text),evidenceIndexes:[0,1],assumptions:['具体范围尚未推算。']}]};
 a.deepEqual(thresholdRoleHints(finding,[source,management]).map(x=>x.evidenceIndexes),[[0]]);
});
test('does not reject spatial validation as an action or borrow an unrelated boundary',()=>{
 const text=['以校核洪水位75.35m作为输入，核实可能淹没范围。','若以设计洪水位73.95m计算影响范围，须先查核地形。','校核洪水位75.35m对应的可能淹没范围尚无依据；不把它当作选址排除线。','设计潮位3.4m。管理范围内按现有分区执行。'];
 a.deepEqual(thresholdRoleHints({conclusions:text.map(v)},[source]),[]);
});
test('does not flag an exactly cited modeled effect and its restriction',()=>{
 const text='设计潮位3.4m淹没范围为海堤以北50m。';
 a.deepEqual(thresholdRoleHints({conclusions:[v(text)]},[{kind:'content',quote:text}]),[]);
});
test('detects modeled range asserted in the main answer and not in the source',()=>{
 const text='校核潮位4.2米所确定的影响范围为沿岸500m。';
 const datum={kind:'content',quote:'对于该工况，校核潮位4.2米。'};
 const finding={answer:text,conclusions:[v('校核潮位4.2米是该工况参数。')]};
 a.deepEqual(thresholdRoleHints(finding,[datum]).map(x=>x.target),['finding.answer']);
});
