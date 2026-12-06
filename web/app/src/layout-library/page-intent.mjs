import {z} from 'zod'

export const pageRelationships=['explanation','comparison','spatial','sequence','hierarchy','evidence','overview']
export const pageVisualPriorities=['text','image','data','balanced']
const relationship=z.enum(pageRelationships),visualPriority=z.enum(pageVisualPriorities)

// Optional handoff between writing and layout. It never supplies facts,
// overrides content capacity, or becomes a required public heading.
export const pageIntentSchema=z.object({
 purpose:z.string().trim().min(1).max(240).optional(),
 relationship:relationship.optional(),visualPriority:visualPriority.optional(),
}).strict().refine(value=>Object.values(value).some(value=>value!==undefined),'页面表达计划至少说明目的或信息关系。')

// Reusable reference knowledge contains controlled design values only.
export const referenceExpressionSchema=z.object({
 relationships:z.array(relationship).min(1).max(pageRelationships.length).refine(values=>new Set(values).size===values.length).optional(),
 visualPriority:visualPriority.optional(),
 familyId:z.string().regex(/^family-[1-9][0-9]{0,2}$/).optional(),
}).strict().refine(value=>Object.values(value).some(value=>value!==undefined))

const pageTypeRelationships={comparison:'comparison',map:'spatial',timeline:'sequence',relationship:'hierarchy',data:'evidence',text:'explanation',cover:'overview',section:'overview'}

export function pageIntentMatch(archetype,intent){
 if(!intent)return {score:0,relationship:false,visualPriority:false}
 const checked=pageIntentSchema.parse(intent),expression=archetype?.expression
 const relationships=expression?.relationships??(pageTypeRelationships[archetype?.pageType]?[pageTypeRelationships[archetype.pageType]]:[])
 const relation=!!checked.relationship&&relationships.includes(checked.relationship)
 const priority=!!checked.visualPriority&&expression?.visualPriority===checked.visualPriority
 return {score:(relation?4:0)+(priority?2:0),relationship:relation,visualPriority:priority}
}

export function rankLayoutsByPageIntent(layouts,profile,intent){
 if(!intent)return layouts
 pageIntentSchema.parse(intent)
 const order=profile?.deckPattern?.archetypeOrder??[]
 return layouts.map((layout,index)=>({layout,index,score:pageIntentMatch(profile?.archetypes?.find(a=>a.id===layout.archetypeId),intent).score,
  referenceOrder:order.includes(layout.archetypeId)?order.indexOf(layout.archetypeId):order.length}))
  .sort((a,b)=>b.score-a.score||a.referenceOrder-b.referenceOrder||a.index-b.index).map(row=>row.layout)
}

export function layoutSelectionReceipt(profile,item,layout,layoutId){
 if(!item.pageIntent)return undefined
 const match=pageIntentMatch(profile?.archetypes?.find(a=>a.id===layout.archetypeId),item.pageIntent)
 return {version:1,method:layoutId?'explicit-layout':item.presentation?.archetypeId?'explicit-archetype':match.score?'page-intent':'compatible-order',
  ...(layout.archetypeId?{archetypeId:layout.archetypeId}:{}),matched:{relationship:match.relationship,visualPriority:match.visualPriority}}
}
