import {isDeepStrictEqual} from 'node:util'

const hash=/^[0-9a-f]{64}$/u;
const versionText=text=>typeof text==='string'?text.replace(/（流程版本\d{1,8}(保留记录)?）/gu,(_m,kept)=>kept?'（既有流程保留记录）':'（既有流程）'):text;
const editorialTail=/(?:总档仅追加汇报质量要求|总档V\d{1,8}仅归并汇报表达与历史表述修订要求|本次总档仅补登记语言和引用修订要求)，不改变该待核状态，不重释为已核实。$/u;

// Anchored closing clauses only; all preceding professional text and typed
// data are still compared exactly. Closing phrases are not decision evidence.
const scopeClosing=/(?:^|(?<=。))本轮(?:逐项核对|重绑定)不改变该口径。$/u;
const chapterClosing=/(?:^|(?<=。))本轮按已确认流程(?:逐项核对|重绑定核对)，任务题名与题意不变。$/u;
const questionClosing=/(?:^|(?<=。))本轮(?:逐项核对|重绑定)沿用原草案口径，待用户确认。$/u;
const trimClosing=(text,pattern)=>typeof text==='string'?text.replace(pattern,''):text;
function lockedPlan(outline){
 const {draft}=outline;
 // Summary and feedback are the review narrative, not workflow inputs.
 // All conditions, tasks, evidence, and decision constraints are retained.
 const {summary:_narrative,feedback:_comments,scales,chapters,questions,conditions,...remaining}=draft;
 return {...remaining,...(scales?{scales:{...scales,direct:trimClosing(scales.direct,scopeClosing)}}:{}),
  chapters:chapters.map(c=>({...c,reason:trimClosing(versionText(c.reason),chapterClosing)})),
  questions:questions.map(q=>({...q,reason:trimClosing(versionText(q.reason),questionClosing)})),
  conditions:conditions.map(c=>({...c,detail:typeof c.detail==='string'?trimClosing(versionText(c.detail).replace(editorialTail,''),scopeClosing):c.detail})),
 };
}
function validFrame(a){
 return a&&typeof a.projectId==='string'&&a.projectId.length>0&&hash.test(a.inputHash??'')&&hash.test(a.currentInputHash??a.inputHash??'')&&
  a.inputHash===(a.currentInputHash??a.inputHash)&&typeof a.confirmedAt==='string'&&Number.isFinite(Date.parse(a.confirmedAt))&&
  Number.isSafeInteger(a.version)&&a.version>0&&Array.isArray(a.flow)&&a.flow.length>0&&new Set(a.flow).size===a.flow.length&&
  Array.isArray(a.waivers)&&Array.isArray(a.retainedWaivers)&&Array.isArray(a.draft?.chapters)&&Array.isArray(a.draft?.questions)&&
  Array.isArray(a.draft?.conditions)&&Array.isArray(a.draft?.evidence)&&a.draft.evidence.length>0&&
  a.flow.every(id=>a.draft.chapters.some(c=>c.id===id&&Array.isArray(c.tasks)&&c.tasks.length));
}
export function sameLockedDraftCarryScope(previous,current){
 if(!validFrame(previous)||!validFrame(current)||previous.projectId!==current.projectId||
    previous.inputHash!==current.inputHash||current.version<=previous.version||!isDeepStrictEqual(previous.flow,current.flow)||
    !isDeepStrictEqual(previous.waivers,current.waivers)||!isDeepStrictEqual(previous.retainedWaivers,current.retainedWaivers))return false;
 return isDeepStrictEqual(lockedPlan(previous),lockedPlan(current));
}
export function sameCarryEvidencePrefix(embedded,outline){
 if(!Array.isArray(embedded)||!Array.isArray(outline)||!outline.length||embedded.length<outline.length)return false;
 return outline.every((expected,i)=>{
  const actual=embedded[i];
  if(isDeepStrictEqual(actual,expected))return true;
  if(!expected||!actual||Object.hasOwn(expected,'filename')||!Object.hasOwn(actual,'filename')||typeof actual.filename!=='string')return false;
  const {filename,...fields}=actual;
  return isDeepStrictEqual(fields,expected);
 });
}
