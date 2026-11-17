import {z} from 'zod'
const id=z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),unit=z.number().finite().min(0).max(1)
const sourceSchema=z.object({fileSha256:z.string().regex(/^[a-f0-9]{64}$/),pageNumber:z.number().int().positive()}).strict()
const componentSchema=z.object({id,kind:z.enum(['group','text','image','table','decoration']),purpose:z.enum(['label','heading','subheading','body','conclusion']).optional(),parentId:id.optional(),rect:z.object({x:unit,y:unit,w:unit.positive(),h:unit.positive()}).strict()}).strict()
const schema=z.object({source:sourceSchema,components:z.array(componentSchema).min(1).max(64)}).strict()
const invalid=()=>{throw Object.assign(Error('组件观察缺少有效来源、结构或位置。'),{code:'REFERENCE_COMPONENT_INVALID'})}
/** Image-observed components only. No native text/font claims, bytes or sharing grant. */
export function validateComponentObservation(raw,allowedSources){
 const parsed=schema.safeParse(raw);if(!parsed.success)invalid()
 const value=parsed.data
 if(!allowedSources?.some(s=>s.fileSha256===value.source.fileSha256&&s.pageNumber===value.source.pageNumber))invalid()
 const byId=new Map(value.components.map(c=>[c.id,c]));if(byId.size!==value.components.length)invalid()
 for(const c of value.components){
  if(c.rect.x+c.rect.w>1.000001||c.rect.y+c.rect.h>1.000001||c.purpose&&c.kind!=='text')invalid()
  const seen=new Set([c.id]);let parent=c.parentId
  while(parent){const p=byId.get(parent);if(!p||p.kind!=='group'||seen.has(parent))invalid();seen.add(parent);parent=p.parentId}
 }
 return {...value,evidenceKind:'image',editability:'unknown',shareAllowed:false}
}
const mappingSchema=z.array(z.object({componentId:id,slotIds:z.array(id).min(1).max(32)}).strict()).max(64)
/** Structural audit, not proof that image observations or rendered appearance are correct. */
export function auditComponentMapping(observation,slots,raw){
 const fail=()=>{throw Object.assign(Error('组件映射缺失、重复或类型不兼容。'),{code:'REFERENCE_COMPONENT_MAPPING_INVALID'})}
 const parsed=mappingSchema.safeParse(raw);if(!parsed.success)fail()
 const components=new Map(observation.components.map(c=>[c.id,c])),targets=new Map(slots.map(s=>[s.id,s])),seen=new Set(),used=new Set()
 if(targets.size!==slots.length)fail()
 const roles={text:['text','title','claim','body','source'],image:['image'],table:['table'],decoration:[],group:[]}
 for(const row of parsed.data){
  const c=components.get(row.componentId);if(!c||seen.has(c.id))fail();seen.add(c.id)
  for(const slotId of row.slotIds){const slot=targets.get(slotId);if(!slot||used.has(slotId)||!roles[c.kind]?.includes(slot.role))fail();used.add(slotId)}
 }
 const unmapped=observation.components.filter(c=>c.kind!=='group'&&!seen.has(c.id)).map(c=>c.id)
 return {complete:unmapped.length===0,unmapped,mapped:[...seen],visualAcceptance:'pending',editability:'unknown',shareAllowed:false}
}
