// This recovery is for an unrendered, server-generated conditional graphic only.
// It is not allowed to remove authored visual assets or to reinterpret approved text.
const permitted=[
 '定性图件不能承载数量、比例、日期或测算值；量化内容仍须走实际依据或获准情景演算。',
 '已审结论及前提超过定性图件容量，请保留为连续正文，不截断或改写已审含义。',
]
const absent=(x,k)=>!Object.hasOwn(x,k)
const noAsset=(x)=>['table','diagram','figure','figures','illustration','illustrations','chart','timeline','textBlocks'].every(k=>absent(x,k))
const text=(x)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=2000
export function exactConditionalTextProjection(page,approvedRows,error){
 if(error?.code!=='WORKFLOW_INVALID'||!permitted.includes(error.message)||!page||!noAsset(page)||Object.hasOwn(page,'pageRole'))return null
 const basis=page.presentation?.qualitativeBasis
 if(basis?.version!==1||!['comparison','dependencies'].includes(basis.kind)||Object.keys(basis).length!==2||
    !Array.isArray(page.researchRefs)||!page.researchRefs.length||!Array.isArray(page.evidenceIndexes)||!page.evidenceIndexes.length||
    !Array.isArray(page.paragraphs)||!page.paragraphs.length||!page.paragraphs.every(text)||!Array.isArray(page.points)||!page.pageIntent)return null
 const lookup=new Map()
 if(!Array.isArray(approvedRows)||!approvedRows.length)return null
 for(const row of approvedRows){
  const key=row?.taskId+':'+row?.conclusionIndex
  if(!row||lookup.has(key))return null
  lookup.set(key,row)
 }
 const wanted=new Set(), additional=[]

 for(const ref of page.researchRefs){
  if(!Array.isArray(ref?.conclusionIndexes)||!ref.conclusionIndexes.length||!/^[a-f0-9]{64}$/u.test(ref.findingHash??''))return null
  for(const index of ref.conclusionIndexes){
   const key=ref.taskId+':'+index,row=lookup.get(key)
   if(wanted.has(key)||!row||row.findingHash!==ref.findingHash||row.status!=='conditional'||!['proposal','inference'].includes(row.kind)||
    !text(row.text)||!Array.isArray(row.assumptions)||!row.assumptions.length||!row.assumptions.every(text)||
    !Array.isArray(row.evidenceIndexes)||!row.evidenceIndexes.length||!row.evidenceIndexes.every(i=>page.evidenceIndexes.includes(i)))return null
   wanted.add(key)
   // Exact labels plus verbatim contents keep each proposal connected to its own conditions.
   const line='成立前提：'+row.assumptions.join('；')
   if(!text(line))return null
   const canReuseFollowing=page.paragraphs.some((p,i)=>p===row.text&&page.paragraphs[i+1]===line)
   if(!canReuseFollowing)additional.push(row.text,line)
  }
 }
 if(wanted.size!==lookup.size||page.paragraphs.length+page.points.length+additional.length>28||
    [...page.paragraphs,...additional].reduce((n,s)=>n+[...s].length,0)>1000)return null
 const {qualitativeBasis,archetypeId,...presentation}=page.presentation
 return {...page,paragraphs:[...page.paragraphs,...additional],presentation:{...presentation,layout:'columns'},pageIntent:{...page.pageIntent,visualPriority:'text'}}
}
