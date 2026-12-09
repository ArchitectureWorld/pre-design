import {applyFieldPatch} from './field-patch.mjs'
const fail=()=>Object.assign(new Error('阶段稿剩余文字超出原返修位置，未保存。'),{code:'WORKFLOW_EDITORIAL_FIELD_SCOPE',statusCode:409})
const key=path=>JSON.stringify(path)
export async function prepareResidual(plan,archive,inspect){
 let x
 try {x=JSON.parse(archive)}catch{throw fail()}
 if(!x||Object.keys(x).length!==1||!Array.isArray(x.edits)||x.edits.length!==plan.edits.length)throw fail()
 const known=new Map(plan.edits.map(e=>[e.slot,e]))
 const patch=new Map()
 for(const e of x.edits){
  if(!e||Object.keys(e).length!==2||!known.has(e.slot)||patch.has(e.slot)||typeof e.value!=='string')throw fail()
  patch.set(e.slot,e)
 }
 const carried=[],rejected=new Set()
 for(const [slot,e] of patch){
  const field=known.get(slot)
  try{applyFieldPatch({...plan,edits:[field]},JSON.stringify({edits:[e]}));carried.push(field)}
  catch{rejected.add(key(field.path))}
 }
 const projected=applyFieldPatch({...plan,edits:carried},JSON.stringify({edits:carried.map(e=>patch.get(e.slot))}))
 const inspected=await inspect(projected)
 if(!Array.isArray(inspected?.edits))throw fail()
 const allowed=new Set(plan.edits.map(e=>key(e.path)))
 for(const edit of inspected.edits){
  if(!allowed.has(key(edit.path)))throw fail()
  rejected.add(key(edit.path))
 }
 const edits=plan.edits.filter(e=>rejected.has(key(e.path))),safe=plan.edits.filter(e=>!rejected.has(key(e.path)))
 if(!edits.length||!safe.length||edits.length>4)throw fail()
 const retained=applyFieldPatch({...plan,edits:safe},JSON.stringify({edits:safe.map(e=>patch.get(e.slot))}))
 return {plan:{source:JSON.parse(retained),edits},retainedSlots:safe.map(e=>e.slot)}
}
export const mergeResidual=(prepared,reply)=>applyFieldPatch(prepared.plan,reply)
