import {createHash,randomUUID} from 'node:crypto'
import {mkdir,readFile,readdir,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {zstdDecompressSync} from 'node:zlib'
import sharp from 'sharp'
import {z} from 'zod'
import {compileFlux3Workflow} from '../../../worker/comfyui-client.mjs'
import {taskProgress} from '../task-progress.mjs'
import {contrast} from './accessible-theme.mjs'
import {validateCompositionLayout} from './composition-contract.mjs'
import {nativeFigures} from './composition-render.mjs'
import {decodeLayoutResponse} from './response.mjs'
import {validateReferenceProfile} from './reference-profile.mjs'
import {RENDERER_V3,renderNativeDocument} from './render.mjs'
import {measureHtml,verifyPages} from './validation.mjs'
import {tableHeaderMap,tableMergeMap} from './table-structure.mjs'

const KIND='page-image-design'
const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex')
const fail=(message,statusCode=409,code='PAGE_IMAGE_DESIGN')=>Object.assign(new Error(message),{statusCode,code})
const uuid=z.string().uuid()
const pageId=z.string().min(1).max(150)
export const pageDesignInput=z.object({draftId:uuid,pageId,referenceJobId:uuid,includeScene:z.boolean().default(true),resumeFrom:uuid.optional()})
const unit=z.number().finite().min(0).max(1)
const rect=z.object({x:unit,y:unit,w:unit.min(.008),h:unit.min(.008)}).strict().refine(r=>r.x+r.w<=1.000001&&r.y+r.h<=1.000001)
const color=z.string().regex(/^#[0-9a-f]{6}$/i)
const region=z.object({id:z.string().max(64),rect,fontSize:z.number().int().min(16).max(90).optional(),visibleText:z.boolean().optional()}).strict()
const observationGeometry=z.object({
 regions:z.array(region.extend({fontSize:z.number().finite().positive().max(320).optional(),rows:z.number().int().positive().optional(),columns:z.number().int().positive().optional()})).min(1).max(32),
 decorations:z.array(z.object({rect,fill:color}).strict()).max(12).default([])
}).strict()
const geometry=z.object({regions:z.array(region).min(1).max(32),decorations:z.array(z.object({rect,fill:color}).strict()).max(12).default([])}).strict()
const binding=JSON.parse(await readFile(new URL('./skill-bindings.json',import.meta.url),'utf8')).projectPipelines[KIND]
const skillIds=[...new Set(Object.values(binding.stages).flatMap(s=>s.skills))]

function inputs(item,scene){
 const entries=[{id:'title',role:'title',content:item.title}]
 for(const [role,values] of [['claim',item.paragraphs],['body',item.points],['image',nativeFigures(item)],['chart',item.chart?[item.chart]:[]],['timeline',item.timeline?[item.timeline]:[]],['diagram',item.diagram?[item.diagram]:[]],['table',item.table?[item.table]:[]],['source',item.evidenceIndexes?.length?[item.evidenceIndexes]:[]]]){
  if(!values.length)continue
  if(role==='image')values.forEach((content,index)=>entries.push({id:'image-'+index,role,index,content}))
  else entries.push({id:role,role,content:values})
 }
 for(const [index,block] of (item.textBlocks??[]).entries())entries.push({id:'text-'+index,role:'text',binding:block.key,content:block.text})
 if(scene)entries.push({id:'scene',role:'scene',content:'项目主题概念背景插图，仅供版面视觉使用'})
 return entries
}
function validateRegions(raw,requirements,observing=false){
 const parsed=(observing?observationGeometry:geometry).parse(raw)
 if(observing)parsed.regions=parsed.regions.map(({rows,columns,...r})=>r)
 const expected=new Set(requirements.map(r=>r.id))
 if(parsed.regions.some(r=>!expected.delete(r.id))||expected.size)throw fail('分层没有逐项绑定页面脚本。',409,'PAGE_LAYER_BINDING')
 return parsed
}
async function recoverObservation(workers,previous,imageHash){
 const stage=previous?.execution_metadata?.stages?.find(s=>s.stage==='observe-page-layers')
 const receipt=stage?.execution,session=receipt?.sessionId
 if(!workers.config?.privateRoot||!/^layout-[0-9a-f-]{36}$/.test(session??'')||receipt.outcome!=='completed'||
   receipt.referenceImages?.[0]?.sha256!==imageHash)return null
 const root=join(workers.config.privateRoot,'layout-library',session.slice(7),'dsh','sessions')
 try{
  const dirs=(await readdir(root,{withFileTypes:true})).filter(d=>d.isDirectory())
  if(dirs.length!==1)return null
  const path=join(root,dirs[0].name,session,'session.v4.jsonl.zstd')
  if((await stat(path)).size>2*1024*1024)return null
  const lines=zstdDecompressSync(await readFile(path),{maxOutputLength:16*1024*1024}).toString().split('\n').filter(Boolean)
  const events=lines.map(line=>JSON.parse(line))
  if(events.findLast(e=>e.type==='turn/end')?.data?.reason?.kind!=='completed')return null
  const response=events.findLast(e=>e.type==='assistant/message')?.data?.message?.content?.filter(b=>b.type==='text').map(b=>b.text).join('')
  return response?{raw:decodeLayoutResponse(response),receipt}:null
 }catch{return null}
}
function styleSource(analysis){
 const profile=validateReferenceProfile(analysis.profile)
 if(!profile.evidence.some(e=>e.provenance==='observed'))throw fail('请先用 V14 分析有可见页面的版式参考。')
 return {
  profileHash:hash(profile),
  evidence:profile.evidence.filter(e=>e.provenance==='observed').map(({fileSha256,pageNumber})=>({fileSha256,pageNumber})).filter((e,index,list)=>list.findIndex(x=>x.fileSha256===e.fileSha256&&x.pageNumber===e.pageNumber)===index),
  designSystem:profile.designSystem,
  observations:(analysis.componentObservations??[]).map(o=>({source:o.source,components:o.components.map(({kind,purpose,rect})=>({kind,purpose,rect}))}))
 }
}
function resolveScript(state,body){
 const draft=state?.current
 const currentVisual=state.visuals?.current
 const ready=draft?.approval?.draftId===draft?.id||draft?.generationMode==='one-pass'&&currentVisual?.draftId===draft.id&&!currentVisual.stale
 if(!draft||draft.id!==body.draftId||draft.stale||!ready)throw fail('请先生成当前整套图文成果。')
 for(const block of draft.blocks){
  const item=(block.items??[]).find(i=>'visual-page-'+i.id===body.pageId)
  if(item)return {id:body.pageId,itemId:item.id,item,chapterTitle:draft.chapters.find(c=>c.id===block.chapterId)?.title??block.title,sectionTitle:block.title,number:1,finalVisual:true}
 }
 throw fail('当前阶段稿没有这张页面。',404)
}
function pageCanvas(system){
 const ratio=Math.max(.25,Math.min(4,system.canvas.width/system.canvas.height))
 if(ratio>=1)return {width:1280,height:16*Math.round(80/ratio)}
 return {width:16*Math.round(80*ratio),height:1280}
}
function briefOf(requirements){
 return requirements.map(({id,role,content})=>({id,role,...(role==='table'?{rows:content[0].rows.length,columns:content[0].columns.length}:['image','scene'].includes(role)?{}:{characterCount:JSON.stringify(content).length})}))
}
function promptOf(page,style,brief){
 const system=style.designSystem
 return [
  'Design one refined, polished landscape architectural planning presentation slide as a full-bleed digital composition. No perspective mockup, border frame or other slide.',
  'Use visual hierarchy, rhythm, alignment, strong editorial typography placeholders, restrained accent lines and meaningful whitespace. Choose the arrangement based on the content capacities; do not default to equal columns or identical cards.',
  'All text, numbers and table cells will be typeset separately. Render only short understated blank bars as typographic placeholders and an empty table grid. Absolutely no glyphs, labels, numbers, seals, identity marks or caption text anywhere.',
  'Use a single coherent background and restrained palette. Graphic concept artwork is wordless, free from signage or annotations and separated into its own clearly identifiable zone. It is only an atmospheric illustration, never a factual map or data depiction.',
  'Visual direction (observed style only): '+JSON.stringify({colors:system.colors,spacing:system.spacing,typography:system.typography,layoutEvidence:style.observations.filter(o=>o.components.some(c=>c.kind==='table')===brief.some(b=>b.role==='table')).slice(0,2)}),
  'Required visual zones and text capacity: '+JSON.stringify(brief),
  'Subject cues for the artwork only. Do not draw these words: '+JSON.stringify([page.chapterTitle,page.item.title])
 ].join('\n')
}

async function renderLayers(page,geometry,requirements,raster,canvas,style,resolveAssets){
 const system=style.designSystem,palette=system.colors
 const ink=[palette.ink,'#20272c','#000000','#ffffff'].find(c=>contrast(c,palette.background)>=4.5)
 const theme={...system.typography,...palette,ink,muted:contrast(palette.muted,palette.background)>=4.5?palette.muted:ink,accent:contrast(palette.accent,palette.background)>=4.5?palette.accent:ink}
 const byId=new Map(geometry.regions.map(r=>[r.id,r]))
 const slots=requirements.filter(r=>r.role!=='scene').map(({id,role,index,binding})=>{
  const {rect,fontSize}=byId.get(id)
  const font=fontSize??(role==='title'?theme.titleSize: role==='source'?theme.captionSize:Math.max(16,Math.round(theme.bodySize*.82)))
  return {id,role,rect,...(index===undefined?{}:{index}),...(binding?{binding}:{}),style:{fontSize:font,lineHeight:role==='table'?1.2:1.35,...(role==='table'?{tableDensity:'compact'}:{})}}
 })
 const prototypeSvg='<svg xmlns="http://www.w3.org/2000/svg" width="'+canvas.width+'" height="'+canvas.height+'" viewBox="0 0 '+canvas.width+' '+canvas.height+'">'+geometry.decorations.map(({rect:r,fill})=>'<rect x="'+r.x*canvas.width+'" y="'+r.y*canvas.height+'" width="'+r.w*canvas.width+'" height="'+r.h*canvas.height+'" fill="'+fill+'"/>').join('')+'</svg>'
 const decorations=[],decorativeAssets=[]
 const scene=byId.get('scene')
 if(scene){
  if(scene.visibleText!==false)throw fail('背景图可能含有生成文字，无法安全回填和导出。')
  if(slots.some(s=>Math.min(s.rect.x+s.rect.w,scene.rect.x+scene.rect.w)-Math.max(s.rect.x,scene.rect.x)>.003&&Math.min(s.rect.y+s.rect.h,scene.rect.y+scene.rect.h)-Math.max(s.rect.y,scene.rect.y)>.003))throw fail('可见背景图与内容区重叠，需重做分层。')
  const r=scene.rect,left=Math.floor(r.x*canvas.width),top=Math.floor(r.y*canvas.height)
  const data=await sharp(raster).extract({left,top,width:Math.min(canvas.width-left,Math.floor(r.w*canvas.width)),height:Math.min(canvas.height-top,Math.floor(r.h*canvas.height))}).png().toBuffer()
  decorations.push({assetId:'generated-scene',placement:'background',rect:r})
  decorativeAssets.push({id:'generated-scene',dataUrl:'data:image/png;base64,'+data.toString('base64')})
 }
 const item={...page.item}
 const counts={maxTitleCharacters:item.title.length,maxClaimCharacters:item.paragraphs.join('').length,maxBodyPoints:item.points.length,maxBodyCharacters:item.points.join('').length,maxImages:nativeFigures(item).length,maxTableRows:item.table?.rows.length??0,maxTableColumns:item.table?.columns.length??0,maxTextBlocks:item.textBlocks?.length??0,maxTextCharacters:(item.textBlocks??[]).map(b=>b.text).join('').length,overflow:'reject'}
 const layout=validateCompositionLayout({id:'whole-page',kind:'composition',slots,prototypeSvg,decorations,contentFitRules:counts},theme,contrast)
 const [result]=await resolveAssets([{...page,nativeLayout:{renderer:RENDERER_V3,canvas,theme,layout,decorativeAssets}}])
 if(item.illustration||item.illustrations?.length)throw fail('本轮页面含另行指定的生成插图，先完成正式插图任务后再试排。')
 return result
}

export function createPageImageDesign({db,app,workers,workflows,project,resolveLayoutAssets,controllers,archivedProject,runProjectAgent=(_id,_role,action)=>action()}){
 const jobById=async(p,id)=>(await db.query('SELECT id,status,progress,result,error,execution_metadata FROM jobs WHERE id=$1 AND project_id=$2 AND kind=$3',[id,p.id,KIND])).rows[0]
 const directory=(p,id)=>join(p.workspace,'.page-image-design',id)
 const asset=async(p,id,name)=>readFile(join(directory(p,id),name))
 const artifactJobId=id=>id.startsWith(KIND+'-')&&id.endsWith('-html')?uuid.safeParse(id.slice(KIND.length+1,-5)).data:undefined
 const artifactName=(title,id)=>((title??'单页设计').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,100)||'单页设计')+' · 整页生图 · '+id.slice(0,8)+'.html'
 async function listArtifacts(p,id=null){
  const {rows}=await db.query(`SELECT j.id,j.result,j.created_at,
    COALESCE(j.result->>'pageTitle',page_result.title) AS title
    FROM jobs j
    LEFT JOIN workflow_drafts d ON d.project_id=j.project_id AND d.id::text=j.result->>'draftId'
    LEFT JOIN LATERAL (
     SELECT item->>'title' AS title FROM jsonb_array_elements(d.document->'blocks') block
     CROSS JOIN LATERAL jsonb_array_elements(block->'items') item
     WHERE ('visual-page-'||(item->>'id'))=j.result->>'pageId' LIMIT 1
    ) page_result ON j.result->>'pageTitle' IS NULL
    WHERE j.project_id=$1 AND j.kind=$2 AND j.status='completed'
      AND j.result->>'htmlHash' IS NOT NULL AND ($3::uuid IS NULL OR j.id=$3)
    ORDER BY j.created_at DESC,j.id DESC`,[p.id,KIND,id])
  return rows.map(row=>({id:KIND+'-'+row.id+'-html',filename:artifactName(row.title,row.id),title:row.title??'单页设计',
   kind:KIND,status:'pending_review',createdAt:row.created_at,bytes:row.result.htmlBytes}))
 }
 async function readArtifact(p,artifactId){
  const id=artifactJobId(artifactId)
  if(!id)throw fail('没有这份整页设计成果。',404)
  const [meta]=await listArtifacts(p,id)
  const row=meta&&await jobById(p,id)
  if(!row?.result?.htmlHash)throw fail('没有这份整页设计成果。',404)
  const data=await asset(p,id,'page.html')
  if(hash(data)!==row.result.htmlHash)throw fail('HTML 文件校验失败。')
  return {data,filename:meta.filename,contentType:'text/html; charset=utf-8'}
 }

 app.get('/api/page-image-design/archived-artifacts',async req=>{
  const {rows}=await db.query(`SELECT p.id,p.name FROM projects p
    WHERE p.owner_id=$1 AND p.archived_at IS NOT NULL AND EXISTS (
     SELECT 1 FROM jobs j WHERE j.project_id=p.id AND j.kind=$2 AND j.status='completed' AND j.result->>'htmlHash' IS NOT NULL
    ) ORDER BY p.archived_at DESC LIMIT 50`,[req.user.id,KIND])
  const groups=await Promise.all(rows.map(async p=>(await listArtifacts(p)).map(item=>({...item,projectName:p.name}))))
  return groups.flat().sort((a,b)=>b.createdAt-a.createdAt)
 })
 app.get('/api/page-image-design/archived-artifacts/:artifactId',async(req,reply)=>{
  const artifactId=z.string().max(100).parse(req.params.artifactId),id=artifactJobId(artifactId)
  if(!id)throw fail('没有这份整页设计成果。',404)
  const {rows:[row]}=await db.query(`SELECT j.project_id FROM jobs j JOIN projects p ON p.id=j.project_id
    WHERE j.id=$1 AND j.kind=$2 AND j.status='completed' AND p.owner_id=$3 AND p.archived_at IS NOT NULL`,[id,KIND,req.user.id])
  if(!row)throw fail('没有这份整页设计成果。',404)
  const p=await archivedProject(req.user.id,row.project_id),file=await readArtifact(p,artifactId)
  return reply.header('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`).type(file.contentType).send(file.data)
 })
 app.get('/api/page-image-design/references',async req=>{
  const {rows}=await db.query("SELECT id,payload->>'name' AS name FROM jobs WHERE owner_id=$1 AND kind='layout-reference' AND result->'analysis'->'profile'->'evidence' @> '[{\"provenance\":\"observed\"}]'::jsonb ORDER BY created_at DESC LIMIT 35",[req.user.id])
  return rows
 })
 app.get('/api/projects/:id/page-image-design',async req=>{
  const p=await project(req),q=pageDesignInput.pick({draftId:true,pageId:true}).parse(req.query)
  return (await db.query("SELECT id,status,progress,result,error FROM jobs WHERE project_id=$1 AND kind=$2 AND payload->>'draftId'=$3 AND payload->>'pageId'=$4 ORDER BY created_at DESC LIMIT 1",[p.id,KIND,q.draftId,q.pageId])).rows[0]??null
 })
 app.get('/api/projects/:id/page-image-design/:jobId',async req=>{
  const p=await project(req),row=await jobById(p,uuid.parse(req.params.jobId))
  if(!row)throw fail('没有此页面任务。',404)
  return row
 })
 app.get('/api/projects/:id/page-image-design/:jobId/files',async req=>{
  const p=await project(req),id=uuid.parse(req.params.jobId),row=await jobById(p,id)
  if(!row?.result?.imageHash)throw fail('页面图片尚未生成。',404)
  const image=await asset(p,id,'composition.png')
  if(hash(image)!==row.result.imageHash)throw fail('页面图片校验失败。')
  const html=row.status==='completed'?(await asset(p,id,'page.html')).toString():null
  if(html!==null&&hash(html)!==row.result.htmlHash)throw fail('HTML 文件校验失败。')
  return {image:'data:image/png;base64,'+image.toString('base64'),html,layers:row.result.layers??null}
 })
 return {
  listArtifacts,readArtifact,
  async prepare(p,body,actor){
   const page=resolveScript(await workflows.current(p),body)
   if(page.item.illustration||page.item.illustrations?.length||page.item.diagram||page.item.timeline||page.item.chart)throw fail('本入口支持已确认的文字、表格和项目原图页，页面内的流程图、图表和专项生图仍走其专用入口。')
   if(inputs(page.item,body.includeScene).length>32)throw fail('本页内容单元过多，请先拆页。')
   const {rows:[v]}=await db.query("SELECT result->'analysis' AS analysis FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='layout-reference'",[actor.id,body.referenceJobId])
   if(!v?.analysis?.profile)throw fail('所选参考尚未完成 V14 风格分析。')
   const design=styleSource(v.analysis),scriptHash=hash(page)
   if(body.resumeFrom){
    const {rows:[previous]}=await db.query('SELECT status,payload,result FROM jobs WHERE id=$1 AND project_id=$2 AND kind=$3',[body.resumeFrom,p.id,KIND])
    if(!previous?.result?.imageHash||!['failed','interrupted','cancelled'].includes(previous.status)||previous.payload.scriptHash!==scriptHash||
      previous.payload.design.profileHash!==design.profileHash||previous.payload.referenceJobId!==body.referenceJobId||previous.payload.includeScene!==body.includeScene)
     throw fail('重试需要相同的脚本、参考风格与出图设置。')
   }
   return {...body,scriptHash,design,skillIds}
  },
  async execute(job){
   const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(18*60000)])
   controllers.set(job.id,controller)
   const trace={pipeline:KIND,skillIds,stages:[]},result={referenceJobId:job.payload.referenceJobId,draftId:job.payload.draftId,pageId:job.payload.pageId,scriptHash:job.payload.scriptHash,profileHash:job.payload.design.profileHash,referenceEvidence:job.payload.design.evidence}
   const runStage = (role,action) => runProjectAgent(job.project_id,role,action,{signal,jobId:job.id,taskId:job.payload.pageId,stage:role==='image'?'generating_visual_media':'checking_presentation',
    target:{kind:'page',id:job.payload.pageId,pageId:job.payload.pageId,version:job.payload.draftId,title:result.pageTitle},report:progress=>{
    void db.query("UPDATE jobs SET progress=$2 WHERE id=$1 AND status='running'",[job.id,taskProgress(progress.stage)]).catch(()=>{})
   }})
   let stage
   async function next(key,label){
    stage={stage:key,skillIds:binding.stages[key].skills,status:'running',startedAt:new Date().toISOString()}
    trace.stages.push(stage)
    await db.query("UPDATE jobs SET progress=$2,result=$3,execution_metadata=$4 WHERE id=$1 AND status='running'",[job.id,{...taskProgress('generating'),stage:key,label},result,trace])
    signal.throwIfAborted()
   }
   function done(data){stage.status='completed';stage.finishedAt=new Date().toISOString();Object.assign(stage,data)}
   async function runModel(role,prompt,images=[],policy=job.policy_snapshot,timeout=220000){
    const value=await runStage('layout',reportInstance=>workers.runLayoutReference({jobId:randomUUID(),prompt,policy,images,modelRole:role,onEvent:reportInstance,signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)])}))
    stage.execution=value.execution
    return decodeLayoutResponse(value.response)
   }
   async function observe(prompt,image,prior){
    const policy=job.policy_snapshot,vision=policy.routes.vision
    const alternate=vision.fallbacks?.[0]
    const retryPolicy=alternate&&{...policy,routes:{...policy.routes,vision:{primary:alternate,fallbacks:vision.fallbacks.slice(1)}}}
    if(retryPolicy&&prior?.execution_metadata?.stages?.some(s=>s.stage==='observe-page-layers'&&s.status==='failed')){
     stage.routeSwitch={reason:'previous-vision-stage-failed',from:vision.primary,to:alternate}
     return runModel('vision',prompt,[image],retryPolicy)
    }
    try{return await runModel('vision',prompt,[image],policy,retryPolicy?115000:220000)}
    catch(error){
     if(signal.aborted||!retryPolicy||!['TimeoutError','AbortError','TransportClosedError'].includes(error.name))throw error
     stage.routeSwitch={reason:'vision-timeout',from:vision.primary,to:alternate}
     return runModel('vision',prompt,[image],retryPolicy)
    }
   }
   try{
    const {rows:[p]}=await db.query('SELECT * FROM projects WHERE id=$1',[job.project_id])
    const body=job.payload,page=resolveScript(await workflows.current(p),body)
    if(hash(page)!==body.scriptHash)throw fail('确认后的页脚本已变化。')
    result.pageTitle=page.item.title
    const {design}=body,canvas=pageCanvas(design.designSystem),requirements=inputs(page.item,body.includeScene),brief=briefOf(requirements)
    await next('freeze-source','绑定参考风格与已确认页脚本')
    await mkdir(directory(p,job.id),{recursive:true,mode:0o700})
    done({scriptHash:body.scriptHash,profileHash:design.profileHash})
    await next('whole-page-image','正在生成整页构图')
    let raster,previous
    if(body.resumeFrom){
     previous=await jobById(p,body.resumeFrom)
     raster=await asset(p,body.resumeFrom,'composition.png')
     if(hash(raster)!==previous?.result?.imageHash)throw fail('原构图文件校验失败。')
     stage.reusedFrom=body.resumeFrom
    }else{
     raster=await runStage('image',async reportInstance=>{
      const backend=await workers.workflowImageClient(job.policy_snapshot)
      const readiness=await backend.probe({mode:'generate',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])})
      if(!readiness.ready)throw fail('平台生图服务未就绪。',503)
      const compiled=await compileFlux3Workflow({mode:'generate',prompt:promptOf(page,design,brief),...canvas,requestId:job.id})
      const receipt=await backend.submit(compiled,{signal})
      stage.imageReceipt={promptId:receipt.promptId,workflow:compiled.metadata.workflowId,policyRevision:job.policy_snapshot.revision}
      await db.query('UPDATE jobs SET execution_metadata=$2 WHERE id=$1',[job.id,trace])
      await reportInstance?.({stage:'waiting_for_image'})
      const output=await backend.wait(receipt.promptId,{signal})
      await reportInstance?.({stage:'generating_visual_media'})
      if(!output.images?.[0]?.data)throw fail('生图服务没有返回整页图片。')
      return sharp(output.images[0].data,{limitInputPixels:40000000}).resize(canvas.width,canvas.height,{fit:'fill'}).png().toBuffer()
     })
    }
    await writeFile(join(directory(p,job.id),'composition.png'),raster,{mode:0o600,flag:'wx'})
    result.imageHash=hash(raster)
    done({outputHash:result.imageHash})
    await next('observe-page-layers','正在识别整页图的独立图层')
    const image={name:'本任务生成的整页构图',data:raster.toString('base64'),mimeType:'image/png',sha256:result.imageHash}
    const instruction='JSON only: {"regions":[{"id":"title","rect":{"x":0.05,"y":0.08,"w":0.9,"h":0.10},"fontSize":42}],"decorations":[{"rect":{"x":0,"y":0,"w":1,"h":0.02},"fill":"#456766"}]}. Rectangles normalized [0,1], origin top-left. Regions must use each required ID once, no collisions. For scene only set visibleText true or false after visually checking, retain only a clean crop wholly within artwork and without text, else true. Decorations are only observed plain-colored rectangles, optional. Give table enough room to typeset all rows and columns, prioritize readability. '
    const recovered=await recoverObservation(workers,previous,result.imageHash)
    let observed
    if(recovered){
     try{observed=validateRegions(recovered.raw,requirements,true);stage.execution=recovered.receipt;stage.reusedObservationFrom=body.resumeFrom}catch{}
    }
    if(!observed)observed=validateRegions(await observe(instruction+'Identify the actual position and approximate outer box of each text, image and table area. For any missing placeholder identify genuinely empty space. Keep the composition recognizable. Required zones: '+JSON.stringify(brief),image,previous),requirements,true)
    done({outputHash:hash(observed)})
    await next('verify-layer-geometry','主模型核定图层与脚本容量')
    const refine='Use the observed regions as the baseline, preserving visual hierarchy and position. Refine to eliminate collisions and reserve enough height for text wrapping and table data at a readable type size on '+canvas.width+'x'+canvas.height+' px. Preserve scene coordinates and visibleText exactly. Do not repeat or rewrite any content. Only give optional fontSize between 16 and 90 CSS pixels, never add fields named rows, columns, notes, or text. '
    const scriptRequirements=requirements.map(({id,role,content})=>({id,role,content:role==='image'?content.caption:content}))
    let layers=validateRegions(await runModel('parent',instruction+refine+JSON.stringify({observed,scriptRequirements})),requirements)
    if(JSON.stringify(layers.regions.find(r=>r.id==='scene'))!==JSON.stringify(observed.regions.find(r=>r.id==='scene'))){
     layers={...layers,regions:layers.regions.map(r=>r.id==='scene'?observed.regions.find(t=>t.id==='scene'):r)}
    }
    done({outputHash:hash(layers)})
    result.layers=layers
    const latest=resolveScript(await workflows.current(p),body)
    if(hash(latest)!==body.scriptHash)throw fail('页面脚本在任务运行期间发生变化。')
    await next('restore-and-check','回填原文、表格数据并检查页面')
    const restore=()=>runStage('layout',()=>renderLayers(page,layers,requirements,raster,canvas,design,pages=>resolveLayoutAssets(pages,p)))
    let restored,qa
    try{restored=await restore();qa=await runStage('layout',()=>verifyPages([restored],{signal}))}catch(error){
     if(!['LAYOUT_PAGE_UNFIT','LAYOUT_INVALID','PAGE_IMAGE_DESIGN'].includes(error.code))throw error
     done({qa:error.code})
     await next('fit-repair','根据排版检查修正图层容量')
     const repaired=validateRegions(await runModel('parent',instruction+refine+'Correct the reported geometry and overflow. Preserve the scene rectangle and keep every editable region outside it. '+JSON.stringify({observed,layers,scriptRequirements,qa:error.message})),requirements)
     layers={...repaired,regions:repaired.regions.map(r=>r.id==='scene'?observed.regions.find(t=>t.id==='scene'):r)}
     result.layers=layers
     restored=await restore()
     qa=await runStage('layout',()=>verifyPages([restored],{signal}))
    }
    done({geometryQa:qa})
    await next('verify-export','核对文字、表格和 HTML 交付文件')
    if(hash(restored.item)!==hash(page.item))throw fail('回填后脚本内容发生变化。')
    const html=renderNativeDocument([restored],{title:page.item.title,visualOutput:true})
    const table=page.item.table
    const headers=table?tableHeaderMap(table):null,merged=table?tableMergeMap(table):null
    const exact={title:[page.item.title],paragraph:page.item.paragraphs,point:page.item.points,localText:(page.item.textBlocks??[]).map(b=>b.text),
     columns:table?.columns.filter((_c,i)=>headers.get(i)!==null)??[],
     cells:table?.rows.flatMap((row,r)=>row.filter((_c,i)=>merged.get(r+':'+i)!==null))??[]}
    const readings=await measureHtml(html,{signal,contentSelectors:{
     title:'[data-layout-slot=title] h2',paragraph:'[data-layout-slot=claim] p',point:'[data-layout-slot=body] li',localText:'[data-text-block]',
     columns:'[data-layout-slot=table] thead th',cells:'[data-layout-slot=table] tbody td'
    }})
    if(readings.pages!==1||readings.issues.length||Object.keys(exact).some(key=>JSON.stringify(exact[key])!==JSON.stringify(readings.content[key])))throw fail('导出文件未通过原文、单元格或页面几何校核。')
    result.qa={...qa,skillIds:['Q07','Q08'],exactFields:Object.values(exact).flat().length,editableHtml:true,visualApproval:'pending'}
    await writeFile(join(directory(p,job.id),'page.html'),html,{encoding:'utf8',mode:0o600,flag:'wx'})
    result.htmlHash=hash(html)
    result.htmlBytes=Buffer.byteLength(html)
    done({qa:result.qa,outputHash:result.htmlHash})
    await db.query("UPDATE jobs SET status='completed',result=$2,progress=$3,execution_metadata=$4,finished_at=now() WHERE id=$1 AND status='running'",[job.id,result,taskProgress('completed'),trace])
   }catch(error){
    if(stage?.status==='running'){stage.status='failed';stage.error=error.code??error.name;if(error.execution)stage.execution=error.execution}
    const {rows:[row]}=await db.query('SELECT status FROM jobs WHERE id=$1',[job.id])
    const status=row?.status==='cancelling'?'cancelled':'failed'
    const message=error.statusCode&&error.statusCode<500?error.message:error instanceof z.ZodError?'分层结果未通过坐标与角色校验。':'本次'+(stage?.stage??'页面设计')+'未完成，请查看运行记录。'
    await db.query("UPDATE jobs SET status=$2,result=$3,progress=$4,execution_metadata=$5,error=$6,finished_at=now() WHERE id=$1 AND status IN ('running','cancelling')",[job.id,status,result,taskProgress(status),trace,message])
   }finally{controllers.delete(job.id)}
  }
 }
}
