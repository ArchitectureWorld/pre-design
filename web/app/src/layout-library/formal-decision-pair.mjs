export const FORMAL_DECISION_PAIR='formal-decision-pair'
const media=['figure','figures','illustration','illustrations','chart','diagram','timeline','table','textBlocks','caseStudy']
const widthInCjk=value=>[...value].reduce((w,c)=>w+(/\s/u.test(c)?.34:/[\x00-\x7f]/u.test(c)?.57:1),0)

export function formalDecisionPairSlots(item,theme,{top,left=84,width=1432,bottom=804,W=1600,H=900}={}){
 // The explicit authored template marker is essential, not an inference from
 // the number of paragraphs or decorative words. All copy remains in the item.
 if(item?.presentation?.archetypeId!==FORMAL_DECISION_PAIR||item.presentation.layout!=='focus'||
    !Array.isArray(item.paragraphs)||item.paragraphs.length!==2||item.paragraphs.some(p=>typeof p!=='string'||!p.trim())||
    !Array.isArray(item.points)||item.points.length||!item.evidenceIndexes?.length||item.pageRole||media.some(k=>item[k]!==undefined)||
    !Number.isFinite(top)||theme?.background!=='#fbfaf7'||theme?.ink!=='#172a3d')return null
 const gap=40,pad=38,x1=left,x2=left+(width+gap)/2,w=(width-gap)/2
 const font=Math.max(27,Math.min(34,(theme.bodySize??28)+4)),lh=1.48
 const available=w-2*pad-font*.7
 if(available<420)return null
 const wraps=text=>text.split(/\r?\n/u).reduce((sum,p)=>sum+Math.max(1,Math.ceil(widthInCjk(p)*font/available)),0)
 const lines=item.paragraphs.map(wraps)
 if(Math.min(...lines)<2)return null
 const y=top+35,max=bottom-y-30
 const h=Math.min(max,Math.max(410,Math.ceil(Math.max(...lines)*font*lh+2*pad+45)))
 if(max<395||h<Math.max(...lines)*font*lh+2*pad+24)return null
 const normalized=(x,y,w,h)=>({x:x/W,y:y/H,w:w/W,h:h/H})
 return [x1,x2].map((x,index)=>({
  id:'decision-prose-'+(index+1),role:'claim',index,rect:normalized(x,y,w,h),
  style:{fontSize:font,lineHeight:lh,fontWeight:index===0?500:400,background:index===0?'#e0ebf5':'#edf0f1',
   padding:pad,verticalAlign:'top'}
 }))
}

export function renderFormalDecisionParagraph(source,escape){
 // Only emphasize an existing lead clause. Punctuation and body stay intact.
 const value=String(source)
 const i=value.search(/[:：]/u)
 if(i<4||i>23||/[\r\n。！？]/u.test(value.slice(0,i))||value.slice(i+1).trim().length<20)
  return escape(value)
 return '<strong>'+escape(value.slice(0,i+1))+'</strong>'+escape(value.slice(i+1))
}
