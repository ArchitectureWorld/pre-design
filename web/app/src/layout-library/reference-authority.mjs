function invalid(message,code){
 return Object.assign(new Error(message),{statusCode:409,code})
}

export function bindObservationSources(observations,sources){
 const keyed=new Map(observations.map(row=>[row.imageIndex,row]))
 if(keyed.size!==observations.length||observations.length!==sources.length||
   sources.some((_source,index)=>!keyed.has(index+1))){
  throw invalid('页面观察的图片序号缺失、重复或越界。','REFERENCE_OBSERVATION_INVALID')
 }
 return sources.map(({fileSha256,pageNumber},index)=>{
  const {imageIndex,...observation}=keyed.get(index+1)
  return {...observation,fileSha256,pageNumber}
 })
}

export function bindProfileSources(profile,observations){
 if(!Array.isArray(profile?.evidence))return profile
 const facts=new Map(observations.flatMap(batch=>batch.pages.flatMap(({fileSha256,pageNumber,facts})=>
  facts.map(({id})=>[id,{fileSha256,pageNumber}]))))
 const evidence=profile.evidence.map(item=>{
  if(item?.provenance!=='observed')return item
  const source=facts.get(item.factId)
  if(!source)throw invalid('设计规则引用了未知的视觉观察事实。','REFERENCE_PROFILE_INVALID')
  return {...item,...source}
 })
 return {...profile,evidence}
}

export function applyPrototypeCapacity(prototype,capacity){
 const maximum={maxImages:capacity.images,maxBodyPoints:capacity.bodyPoints,maxTableRows:capacity.tableRows}
 for(const [role,count] of [['image',maximum.maxImages],['body',maximum.maxBodyPoints]]){
  const slots=prototype.slots.filter(slot=>slot.role===role)
  const unrestricted=slots.length===1&&slots[0].index===undefined&&!slots[0].range
  if(unrestricted&&count)continue
  const indexed=slots.flatMap(slot=>slot.index!==undefined?[slot.index]:slot.range?
   Array.from({length:slot.range.end-slot.range.start},(_,offset)=>slot.range.start+offset):[-1])
  indexed.sort((a,b)=>a-b)
  if(indexed.length!==count||indexed.some((value,index)=>value!==index)){
   throw invalid('原型的'+(role==='image'?'图片':'正文')+'槽位没有完整、无重复地覆盖设计规范的 '+count+' 项容量。','NATIVE_DESIGN_CAPACITY_CONFLICT')
  }
 }
 return {...prototype,contentFitRules:{...prototype.contentFitRules,...maximum}}
}

export function applyCoverTitleBacking(prototype,colors,contrast){
 const images=prototype.slots.filter(slot=>slot.role==='image'&&slot.overlap==='allow')
 const slots=prototype.slots.map(slot=>{
  const style=slot.style??{}
  const titleColor=style.color??colors.accent
  if(slot.role!=='title'||style.background||slot.overlap!=='allow'||contrast(titleColor,colors.background)>=3)return slot
  const rect=slot.rect
  const overPhoto=images.some(image=>image.layer<slot.layer
   && Math.min(image.rect.x+image.rect.w,rect.x+rect.w)>Math.max(image.rect.x,rect.x)
   && Math.min(image.rect.y+image.rect.h,rect.y+rect.h)>Math.max(image.rect.y,rect.y))
  if(!overPhoto)return slot
  const backing=[colors.ink,colors.accent,'#000000','#ffffff'].find(value=>contrast(titleColor,value)>=3)
  return {...slot,style:{...style,background:backing}}
 })
 return {...prototype,slots}
}

export function normalizePrototypeMarkers(raw){
 if(!Array.isArray(raw?.prototypes))return raw
 return {...raw,prototypes:raw.prototypes.map(prototype=>{
  if(!Array.isArray(prototype?.slots))return prototype
  return {...prototype,slots:prototype.slots.map(slot=>{
   if(slot?.role!=='body'||slot.style?.textMarker!=='disc')return slot
   // Body already renders an HTML list with markers. This flag is only needed
   // for independent text blocks; stripping it here changes no visible intent.
   const {textMarker,...style}=slot.style
   return {...slot,style}
  })}
 })}
}
