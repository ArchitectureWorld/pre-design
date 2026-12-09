import {applyFieldPatch} from './field-patch.mjs'
const fail=()=>Object.assign(new Error('归档仍有无法自动校订的公开文案，未保存。'),{code:'WORKFLOW_ARCHIVED_FIELD_COPY',statusCode:409})
const productionTail=/(?:策划|报告|汇报)依据限定于本项目[一二三四五六七八九十两]{1,3}份(?:初始)?(?:原件|材料)，区分(?:材料|资料)事实、可行方向与未验证条件，不沿用旧稿或其他项目(?:成果|结论)。$/u
const datedMirror=/；上述均为((?:19|20)\d{2})年编制的历史记载。$/u

function publicCopy(value){
 let text=value.replace(productionTail,'')
 const mirror=datedMirror.exec(text)
 if(mirror&&text.slice(0,mirror.index).includes(mirror[1]+'年')&&
    text.slice(0,mirror.index).includes('编制完成')){
   text=text.slice(0,mirror.index)+'；上述为编制时的历史记载。'
 }
 // Do not normalize a physical-original inspection or mandatory-original rule.
 if(!/(?:仅|必须|须|需要|需|提交|查验|核对|验收|出示)[^。；，、]{0,12}原件/u.test(text))
   text=text.replaceAll('用地确权或批复原件','正式用地确权文件或批复文件')
 return text
}
export function recoverArchivedCopy(plan,response){
 let value
 try{value=JSON.parse(response)}catch{throw fail()}
 if(!value||Object.keys(value).length!==1||!Array.isArray(value.edits))throw fail()
 let changed=false
 const edits=value.edits.map(edit=>{
  if(!edit||Object.keys(edit).length!==2||typeof edit.slot!=='string'||typeof edit.value!=='string')throw fail()
  const value=publicCopy(edit.value)
  changed||=value!==edit.value
  return {slot:edit.slot,value}
 })
 if(!changed)throw fail()
 // Original field scope and quantity/unit validation are still enforced.
 return applyFieldPatch(plan,JSON.stringify({edits}))
}
