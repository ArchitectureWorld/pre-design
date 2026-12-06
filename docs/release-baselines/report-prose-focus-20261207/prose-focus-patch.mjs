import {createHash} from 'node:crypto';

export const expected='f9c5fe570f137973539b93eed1eeaddbf4f86d9bda76cdb659192e6d1ab1a27b';

export function formalFocusPage(item,deepReport){
 // A tiny lead plus one supporting paragraph is a valid report layout. This
 // qualifies a layout shape only; factual/editorial/media gates still run.
 return !!(deepReport&&item.presentation?.layout==='focus'&&
   item.points.length===0&&item.paragraphs.length>=1&&item.paragraphs.length<=2&&
   item.paragraphs.every(line=>typeof line==='string'&&line.trim())&&
   item.evidenceIndexes.length>0);
}
export function patchProseFocus(s,{exact=true}={}){
 if(exact&&createHash('sha256').update(s).digest('hex')!==expected)throw Error('Baseline changed');
 const header='export function parseWorkflowResult(';
 const phrase='PPT 正文是对汇报对象陈述的正式成果，不能当作制作日志、会议纪要或页面提纲。';
 const edits=[
  [header,formalFocusPage.toString().replace(/^export /,'')+'\n'+header],
  ['    if(sectionPages){\n     if(!item.presentation','    const formalFocus=formalFocusPage(item,deepReport)\n    if(sectionPages){\n     if(!item.presentation'],
  ["(!deepReport&&item.paragraphs.length!==1)||!item.points.length)throw workflowError('每条页脚本须有一条本页结论、上屏要点及呈现方式。')","(!deepReport&&item.paragraphs.length!==1)||(!formalFocus&&!item.points.length))throw workflowError('每条页脚本须有本页结论与呈现方式，普通版式还须提供上屏要点。')"],
  ['if(requireStructured&&!item.points.length&&item.presentation','if(requireStructured&&!formalFocus&&!item.points.length&&item.presentation'],
  [phrase,phrase+' 深化稿的有据判断可用 focus 版式，以一至两段自然正文完整表达；正文已说清时 points 可为空数组，不要求重复列点。不改变图表、资料与视觉验收。'],
 ];
 for(const [a,b] of edits){if(s.split(a).length!==2||s.includes(b))throw Error('Ambiguous or already applied '+a.slice(0,44));s=s.replace(a,b);}
 return s;
}
