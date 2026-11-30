import {z} from 'zod'
import {nativeFigures,illustrationKey,workflowIllustrations} from './layout-library/composition-render.mjs'
import {workflowError} from './workflow-contract.mjs'

export function imageEditTargets(draft,groups){
 const targets=new Map()
 for(const group of groups??[]){
  const block=draft.blocks.find(b=>b.id===group.blockId)
  for(const note of group.notes){
   const item=block?.items?.find(i=>i.id===note.itemId),index=/^figure-(\d+)$/.exec(note.mediaId)?.[1]
   if(note.kind!=='image'||!item||index===undefined)return []
   const key=nativeFigures(item)[Number(index)]?.generatedKey
   if(!key)return []
   const figure=workflowIllustrations(item).find(i=>illustrationKey(i)===key)
   const id=item.id+'#'+note.mediaId
   if(!targets.has(id))targets.set(id,{itemId:item.id,mediaId:note.mediaId,key,title:item.title,caption:figure.caption,currentPrompt:figure.prompt,notes:[]})
   targets.get(id).notes.push(note.text)
  }
 }
 return [...targets.values()]
}

const editSchema=z.object({itemId:z.string(),mediaId:z.string(),prompt:z.string().trim().min(1).max(1400)}).strict()
export function imageRevisionPrompt(targets){
 return '你负责已发布汇报的图片修订。按每张图的批注意见写一条可直接发送给图生图模型的画面修改指令。平台会传入被点中的原图，并沿用该页既有版式与主题。保留批注没有要求改变的主体、空间关系和镜头。无需重写报告或索取参考文件。返回唯一 JSON 对象 {"edits":[{"itemId":"原值","mediaId":"原值","prompt":"1400字内的具体修改指令"}]}，每个目标恰好一条。任务数据：'+JSON.stringify(targets)
}
export function applyImageEdits(response,draft,targets){
 let edits
 try{edits=z.object({edits:z.array(editSchema)}).strict().parse(JSON.parse(String(response).trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''))).edits}
 catch{throw workflowError('图片修订指令格式无效，请按原图编号返回修订。')}
 const byTarget=new Map(edits.map(e=>[e.itemId+'#'+e.mediaId,e]))
 const changed=new Map()
 if(!targets.length||edits.length!==targets.length||byTarget.size!==targets.length)throw workflowError('图片修订数量与提交批注不符。')
 for(const t of targets){
  const edit=byTarget.get(t.itemId+'#'+t.mediaId)
  if(!edit||edit.prompt===t.currentPrompt)throw workflowError('图片修订未匹配目标或没有改变。')
  if(!changed.has(t.itemId))changed.set(t.itemId,new Map())
  changed.get(t.itemId).set(t.key,edit.prompt)
 }
 const blocks=draft.blocks.filter(b=>b.items?.some(i=>changed.has(i.id))).map(b=>({...b,items:b.items.filter(i=>changed.has(i.id)).map(i=>{
  const update=img=>{
   const edit=changed.get(i.id).get(illustrationKey(img))
   if(!edit)return img
   const subject=i.presentation?.visualAnchor
   return {...img,prompt:subject&&!edit.includes(subject)?'本页主体：'+subject+'。'+edit:edit}
  }
  return i.illustrations?{...i,illustrations:i.illustrations.map(update)}:{...i,illustration:update(i.illustration)}
 })}))
 return {blocks,evidence:draft.evidence}
}
