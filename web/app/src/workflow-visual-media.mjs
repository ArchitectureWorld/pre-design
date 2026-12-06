import {imageActivityTarget} from './activity-targets.mjs'
import {createLayoutAssetResolver} from './layout-library/assets.mjs'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {compileFlux3Workflow} from '../../worker/comfyui-client.mjs'
import {fail} from './layout-library/contract.mjs'
import {FULL_GRAPHIC_PRESENTATION,workflowIllustrations,illustrationKey,nativeFigures,effectiveDiagramApproach} from './layout-library/composition-render.mjs'
import {createLogicGraphic} from './workflow-visual-vector.mjs'
import {GRAPHIC_CANVAS,renderGraphicReference} from './workflow-visual-reference.mjs'
import {mediaPrompt,resolveMediaStyle} from './layout-library/media-style.mjs'
import {illustrationCanvas,mediaDirection,mediaTheme} from './workflow-visual-theme.mjs'

import {imagePageBrief,imagePagePrompt,imageEditRecipe,bindPageImage,hasPageImageBinding} from './workflow-image-alignment.mjs'

const digest=value=>createHash('sha256').update(value).digest('hex')
const mediaError=(message,code)=>fail(message,503,code)
export const unavailableLayoutMedia=()=>fail('原稿所需的图片缺少可核验的完整回执，已停止排版。',409,'WORKFLOW_LAYOUT_MEDIA_UNAVAILABLE')

const imageBytes=asset=>Buffer.from(asset.dataUrl.split(',')[1],'base64')
async function verifiedOutput(saved,presentation){
 const asset=saved?.output
 if(saved?.state!=='completed'||!saved.prompt_id||asset?.promptId!==saved.prompt_id||asset?.requestKey!==saved.request_key||
  asset.presentation!==presentation||!asset.provider||!asset.model||!Number.isInteger(asset.width)||!Number.isInteger(asset.height)||
  !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(asset.dataUrl??''))throw unavailableLayoutMedia()
 return verifyPublishedRaster(asset)
}

export async function verifyPublishedRaster(asset){
 if(!asset?.promptId||!asset?.dataUrl?.startsWith('data:image/webp;base64,'))throw unavailableLayoutMedia()
 const data=imageBytes(asset)
 if(digest(data)!==asset.sha256)throw unavailableLayoutMedia()
 try{
  const raster=sharp(data,{limitInputPixels:40_000_000,failOn:'warning'})
  const info=await raster.metadata()
  if(info.format!=='webp'||(info.pages??1)!==1||info.width!==asset.width||info.height!==asset.height)throw unavailableLayoutMedia()
  await raster.resize(1,1).raw().toBuffer()
 }catch{throw unavailableLayoutMedia()}
 return asset
}
async function luminance(asset){
 const {data,info}=await sharp(imageBytes(asset),{limitInputPixels:40_000_000}).removeAlpha().resize(96,72,{fit:'fill'}).raw().toBuffer({resolveWithObject:true})
 let sum=0
 for(let i=0;i<data.length;i+=info.channels)sum+=(data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722)
 return sum/(data.length/info.channels)
}
export async function nightLightingCheck(day,night){
 const [basis,result]=await Promise.all([luminance(day),luminance(night)])
 return {dayLuminance:Math.round(basis),nightLuminance:Math.round(result),accepted:result>=14&&result<=basis*.80}
}
function focusPixels(asset,focus){
 return {left:Math.floor(focus.x*asset.width),top:Math.floor(focus.y*asset.height),
  width:Math.floor(focus.w*asset.width),height:Math.floor(focus.h*asset.height)}
}
async function focusGuide(asset,focus,enlarge=false){
 const region=focusPixels(asset,focus)
 let image=sharp(imageBytes(asset)).extract(region)
 if(enlarge)image=image.resize(896,896,{fit:'inside'})
 const raster=await image.webp({quality:94}).toBuffer()
 return {dataUrl:'data:image/webp;base64,'+raster.toString('base64'),sha256:digest(raster)}
}
async function mergeLocalEdit(original,focus,result){
 const {left,top,width,height}=focusPixels(original,focus)
 const opacity=Buffer.alloc(width*height)
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  opacity[y*width+x]=Math.min(255,Math.round(255*Math.min(x,y,width-1-x,height-1-y)/8))
 }
 const patch=await sharp(result).resize(width,height,{fit:'fill'}).removeAlpha()
  .joinChannel(opacity,{raw:{width,height,channels:1}}).png().toBuffer()
 return sharp(imageBytes(original)).composite([{input:patch,left,top}]).webp({quality:94}).toBuffer()
}
async function nightGuide(day){
 const raster=await sharp(imageBytes(day)).removeAlpha().linear([.34,.40,.49],[2,4,8]).webp({quality:94}).toBuffer()
 return {dataUrl:'data:image/webp;base64,'+raster.toString('base64'),sha256:digest(raster),width:day.width,height:day.height}
}


function styleFor(page) {
 const layout=page.nativeLayout
 return page.mediaStyle??(layout ? resolveMediaStyle(layout.designProfile,layout.theme,layout.layout) : undefined)
}

function imageStyleFor(page) {
 const layout=page.nativeLayout
 const chosen=page.mediaStyle||layout?.resourceRefs?.length||Object.keys(layout?.manual?.theme??{}).length||layout?.designProfile?.rules?.some(rule=>rule.property.startsWith('media-'))
 return chosen?styleFor(page):undefined
}

async function toneFigure(asset,style) {
 if(asset.format==='svg')throw fail('矢量图请通过版式颜色调整。',409)
 const hue=style.palette?.dominant??style.pageColors.accent
 const rgb=hue.slice(1).match(/../gu).map(value=>Number.parseInt(value,16))
 const warmth=(rgb[0]-rgb[2])/255
 const saturation=({muted:.82,natural:1,vivid:1.08})[style.treatment?.saturation]??.95
 const contrast=({soft:.94,balanced:1,strong:1.06})[style.treatment?.contrast]??1
 const channels=[contrast+warmth*.045,contrast,contrast-warmth*.045]
 const input=Buffer.from(asset.dataUrl.slice(asset.dataUrl.indexOf(',')+1),'base64')
 const output=await sharp(input,{limitInputPixels:40000000})
  .modulate({saturation}).linear(channels,channels.map(value=>128*(1-value))).webp({quality:92}).toBuffer()
 return {...asset,format:'webp',dataUrl:'data:image/webp;base64,'+output.toString('base64'),sha256:digest(output),
  toneEdit:{kind:'color-grade',originalSha256:asset.sourceHash,style}}
}


function requests(page,theme,style){
 const {item}=page
 if(item.illustration?.siteView)return []
 const values=[]
 const direction=mediaDirection(theme)
 const figures=nativeFigures(item)
 for(const image of workflowIllustrations(item)){
  const {prompt}=image
  const kind=illustrationKey(image),figureIndex=figures.findIndex(figure=>figure.generatedKey===kind)
  const stage=item.diagram?.nodes.find(node=>node.id===image.nodeId)?.label
  const subject=image.kind==='effect'?'概念效果图':'示例插图'
  values.push({kind,figureIndex,image,prompt:[
   `Generate a professional architectural planning ${subject} as a standalone artwork for a planning report. Paint the scene across the entire frame.`,
   `Page takeaway: ${item.paragraphs[0]??item.title}. Scene brief: ${prompt}.`,
   'Translate the takeaway into one observable situation. Show who is present, what they are doing or interacting with, and how the place and its objects make that relationship legible. Compose a clear foreground action, a legible middle ground and a setting with depth, purposeful light and material texture. A hypothetical scene is an illustration, never an invented record of the site.',
   ...(stage?['Depict this specific physical stage only: '+stage+'.']:[]),
   direction,mediaPrompt(style),
   'Use a single continuous scene and one camera viewpoint. No collage, split screen, panels, inset pictures, arrows or overlaid diagrams.',
   'Illustrative only. Use the visual subject, gestures and relationships to communicate the idea. Do not render the words from the brief. No type, headings, captions, text, numbers or logos.',
  ].join(' ')})
 }
 const redraw=[
  'Redraw the complete supplied infographic for a professional Chinese architectural planning report.',
  'Match the reference arrangement. Render every node or event label verbatim, including each Chinese character, date, digit and letter.',
  'Draw each original connector with its arrowhead at the original target. Preserve its direction and points of attachment. Add no nodes, connections, words, title, legend or decorative elements.',
  direction,mediaPrompt(style,{structural:true}),
  'Keep the reference’s exact card and route colors, high contrast and clean background. Render the entire original composition as a single sharp image.',
 ].join(' ')
 if(item.diagram&&effectiveDiagramApproach(page)!=='logic'){
  const labels=new Map(item.diagram.nodes.map(node=>[node.id,node.label]))
  const connections=item.diagram.edges.map(edge=>`${labels.get(edge.from)} → ${labels.get(edge.to)}`)
  const approach=page.diagramApproach??item.diagram.visualApproach??'logic'
  const scenePrompt=approach==='illustrated'?[
   'Paint a wide, wholly unlettered architectural concept vignette using fine pencil and soft landscape watercolor. The image is an illustration, with clean spatial cues, no annotations, and plain blank walls.',
   `Subject: the physical environment and people using spaces related to ${item.title}. Visual cues include ${[...labels.values()].map(label=>label.replace(/(^|[^A-Za-z])[A-Z](?=$|[^A-Za-z])/g,'$1').replaceAll('｜',' ')).join('、')}. These words are context only and must never appear in the image.`,
   'Keep the important people, activities and transitions visible in the middle third of the wide landscape.',
   direction,mediaPrompt(style),
   'All surfaces are blank and entirely wordless. Never draw signs, captions, road names, letters in any language, numerals, dimensions, plotted boundaries, annotations, arrow markers, or icons.',
  ].join(' '):undefined
  const sceneDirection=scenePrompt?' Keep the upper scene entirely free of writing and preserve the linked cards and arrows beneath it. All text must be inside the cards.':' Keep the simple diagram compact, readable and free of imagery.'
  const laneDirection=item.diagram.edges.length>=5?' Keep parallel arrow lanes separate. Preserve the route colors and dashed lines exactly as shown. Never fuse different colored lines.':''
  const avoidanceDirection=item.diagram.edges.some(edge=>/避让/.test(edge.label??''))?' Preserve the dashed avoidance connector and the short label 避让 shown on it.':''
  values.push({kind:'diagram',scenePrompt,approach,prompt:`${redraw}${sceneDirection}${laneDirection}${avoidanceDirection} Exact labels: ${JSON.stringify([...labels.values()])}. Exact directed connectors: ${JSON.stringify(connections)}.`})
 }
 if(item.timeline){
  const events=item.timeline.events.map(event=>event.description?`${event.label}：${event.description}`:event.label)
  values.push({kind:'timeline',prompt:`${redraw} Exact events in order: ${JSON.stringify(events)}. Connect only consecutive events from earlier to later.`})
 }
 return values
}

export async function createWorkflowVisualMedia(db,{getClient,renderReference=renderGraphicReference,runProjectAgent=(_id,_role,action)=>action()}){
 await db.query(`CREATE TABLE IF NOT EXISTS workflow_visual_media(
  project_id uuid NOT NULL, request_key text NOT NULL, state text NOT NULL,
  prompt_id text, output jsonb, PRIMARY KEY(project_id,request_key)
 )`)
 const resolveReferences=createLayoutAssetResolver(db)
 const find=async(projectId,key)=>(await db.query('SELECT * FROM workflow_visual_media WHERE project_id=$1 AND request_key=$2',[projectId,key])).rows[0]
 return async function prepare(pages,project,_draft,{signal,report,policy,toneOnly=false,reuseMediaOnly=false,oldDays,jobId,sourceVisualId}={}){
  const out=[]
  const assignment=(page,key,stage)=>({signal,report,jobId,taskId:page.id+':'+key,stage,
   target:imageActivityTarget(page,sourceVisualId??_draft.id,key)})
  const withImage=(page,key,action)=>runProjectAgent(project.id,'image',action,assignment(page,key,'generating_visual_media'))
  const pointDays=new Map(oldDays),pointSources=new Map(),uploadedSiteReferences=new Map()
  async function loadReference(materialId){
   if(!pointSources.has(materialId)){
    const [resolved]=await resolveReferences([{item:{figure:{materialId,caption:'点位参考'}}}],project,db,{signal})
    const source=resolved.nativeAssets?.images?.[0]
    if(!source?.sourceHash||!source.width||!source.height)throw mediaError('点位参考必须是可核验的位图。','WORKFLOW_SITE_REFERENCE_INVALID')
    pointSources.set(materialId,source)
   }
   return pointSources.get(materialId)
  }
  let client
  const probed=new Set()
  const connect=async()=>{
   if(!client){
    if(!getClient)throw mediaError('平台生图服务暂不可用。','WORKFLOW_IMAGE_NOT_READY')
    signal?.throwIfAborted()
    client=await getClient(policy)
   }
   return client
  }
  async function generate(page,request,theme,style){
   signal?.throwIfAborted()
   const diagram=['diagram','timeline'].includes(request.kind),site=request.site
   const edited=diagram||!!site?.primary||!!request.original
   const preserveStructure=(!!request.original&&request.editRecipe?.preserveStructure!==false)||diagram||!!site?.primary&&(site.role!=='eye'||!!site.cameraBasis)
   const mode=edited?'edit':'generate'
   const presentation=site?'site-view-v2':diagram?FULL_GRAPHIC_PRESENTATION:request.kind==='scene-art'?'diagram-scene-art-v1':'illustration-v1'
   const dimensions=site?.dimensions??request.dimensions??(diagram?GRAPHIC_CANVAS:request.kind==='scene-art'?{width:1024,height:416}:illustrationCanvas(page,{width:1024,height:640},request.figureIndex))
   const requestBase=[presentation,edited?'layout-themed-v1-expanded-edit':'layout-themed-v1',page.itemId,request.kind,
    dimensions,theme,request.prompt,request.scenePrompt,diagram?page.item[request.kind]:undefined,site?.lineage,...(request.original?[request.original.sha256]:[]),...(request.editRecipe?.id?[request.editRecipe.id]:[])]
   const brief=request.image?imagePageBrief(project,page,request.image):undefined
   const prompt=brief?imagePagePrompt(request.prompt,brief):request.prompt
   const key=digest(JSON.stringify(brief?[...requestBase,brief.fingerprint,prompt]:requestBase))
   let saved=await find(project.id,key)
   if(reuseMediaOnly){
    if(!saved&&brief){
     // Layout-only of an existing draft must not spend a model call. This is the
     // exact historical request for this page, not a match by caption/prompt alone.
     const historicalKey=digest(JSON.stringify(requestBase))
     return verifiedOutput(await find(project.id,historicalKey),presentation)
    }
    if(brief&&!hasPageImageBinding(saved?.output,brief))throw unavailableLayoutMedia()
    return verifiedOutput(saved,presentation)
   }
   if(saved?.state==='completed'){
    if(brief&&!hasPageImageBinding(saved.output,brief))throw unavailableLayoutMedia()
    return brief?verifiedOutput(saved,presentation):saved.output
   }
   if(saved&&!saved.prompt_id)throw mediaError('生图提交状态待核对，请管理员查看原请求记录。','WORKFLOW_IMAGE_SUBMISSION_UNKNOWN')
   report?.({stage:'generating_visual_media'})
   const backend=await connect()
   let compiled
   if(!saved){
    const probeKey=mode+':'+preserveStructure
    if(!probed.has(probeKey)){
     const timeout=AbortSignal.timeout(30000)
     const readiness=await backend.probe({mode,preserveStructure,signal:signal?AbortSignal.any([signal,timeout]):timeout})
     signal?.throwIfAborted()
     if(!readiness.ready)throw mediaError('平台生图模型暂不可用，请检查服务后重试。','WORKFLOW_IMAGE_NOT_READY')
     probed.add(probeKey)
    }
    if(site?.primary||request.original){
     const upload=async(asset,index)=>{
      const data=imageBytes(asset),hash=digest(data)
      if(uploadedSiteReferences.has(hash))return uploadedSiteReferences.get(hash)
      const input={data,contentType:'image/webp',filename:'site-reference-'+index+'.webp'}
      let receipt
      try{receipt=await backend.uploadImage(input,signal)}
      catch(error){
       signal?.throwIfAborted()
       if(!['TIMEOUT','NETWORK_ERROR'].includes(error.code))throw error
       // Only an immutable input upload can be retried. Submission still requires a unique receipt.
       receipt=await backend.uploadImage(input,signal)
      }
      uploadedSiteReferences.set(hash,receipt.referenceImage)
      return receipt.referenceImage
     }
     const referenceImage=await upload(request.original??site.primary,0)
     const secondary=site?.secondary
     const auxiliaryReferenceImage=secondary?await upload(secondary,1):undefined
     compiled=await compileFlux3Workflow({mode,prompt,...dimensions,referenceImage,auxiliaryReferenceImage,
      preserveStructure,referenceDenoise:request.original?(request.editRecipe?.referenceDenoise??.46):site.role==='day'?0.62:site.role==='night'?0.46:site.cameraBasis?0.42:0.28,requestId:key})
    }else if(diagram){
     const scene=request.scenePrompt?await generate(page,{kind:'scene-art',prompt:request.scenePrompt},theme,style):undefined
     let data
     try{data=await renderReference(page.item,request.kind,scene,{theme,signal})}
     catch{signal?.throwIfAborted();throw mediaError('作图参考未能生成，请核对节点数量和文字长度。','WORKFLOW_IMAGE_REFERENCE_FAILED')}
     const {referenceImage}=await backend.uploadImage({data,contentType:'image/png',filename:`${request.kind}.png`},signal)
     compiled=await compileFlux3Workflow({mode,prompt,...dimensions,referenceImage,preserveStructure:true,requestId:key})
    }else{
     compiled=await compileFlux3Workflow({mode,prompt,...dimensions,requestId:key})
    }
   }
   return withImage(page,request.kind,async reportInstance=>{
    saved=await find(project.id,key)
    if(saved?.state==='completed'){
     if(brief&&!hasPageImageBinding(saved.output,brief))throw unavailableLayoutMedia()
     return brief?verifiedOutput(saved,presentation):saved.output
    }
    if(saved&&!saved.prompt_id)throw mediaError('生图提交状态待核对，请管理员查看原请求记录。','WORKFLOW_IMAGE_SUBMISSION_UNKNOWN')
    if(!saved){
     if(!compiled)throw mediaError('此前的出图请求已失效，请重新提交。','WORKFLOW_IMAGE_PENDING')
     signal?.throwIfAborted()
     const claim=await db.query("INSERT INTO workflow_visual_media(project_id,request_key,state) VALUES($1,$2,'dispatching') ON CONFLICT DO NOTHING RETURNING request_key",[project.id,key])
     if(!claim.rowCount)throw mediaError('本次出图正在处理，请稍后打开成果。','WORKFLOW_IMAGE_BUSY')
     let receipt
     try{
      if(signal?.aborted){
       await db.query("DELETE FROM workflow_visual_media WHERE project_id=$1 AND request_key=$2 AND state='dispatching'",[project.id,key])
       signal.throwIfAborted()
      }
      receipt=await backend.submit(compiled,{signal})
     }
     catch(error){
      if(error.code==='SUBMISSION_REJECTED'){
       await db.query("DELETE FROM workflow_visual_media WHERE project_id=$1 AND request_key=$2 AND state='dispatching'",[project.id,key])
       signal?.throwIfAborted()
       throw mediaError('生图服务拒绝本次请求，请检查配置后重试。','WORKFLOW_IMAGE_REJECTED')
      }
      signal?.throwIfAborted()
      throw mediaError('生图提交状态待核对，请管理员查看原请求记录。','WORKFLOW_IMAGE_SUBMISSION_UNKNOWN')
     }
     await db.query("UPDATE workflow_visual_media SET state='submitted',prompt_id=$3 WHERE project_id=$1 AND request_key=$2",[project.id,key,receipt.promptId])
     saved={prompt_id:receipt.promptId}
    }
    let result
    await reportInstance?.({stage:'waiting_for_image'})
    try{result=await backend.wait(saved.prompt_id,{signal})}
    catch(error){
     signal?.throwIfAborted()
     if(error.code==='EXECUTION_FAILED'){
      await db.query("DELETE FROM workflow_visual_media WHERE project_id=$1 AND request_key=$2 AND state='submitted'",[project.id,key])
      throw mediaError('生图模型执行失败，请重试。','WORKFLOW_IMAGE_FAILED')
     }
     throw mediaError('生图尚未返回可确认的图片，已有任务可以继续查询。','WORKFLOW_IMAGE_PENDING')
    }
    await reportInstance?.({stage:'generating_visual_media'})
    const image=result.images?.[0],data=image?.data
    if(!data||!['png','jpeg','webp'].includes(image.format))throw mediaError('生图服务没有返回有效的位图。','WORKFLOW_IMAGE_INVALID')
    const composed=site?.localEdit?await mergeLocalEdit(site.localEdit.source,site.localEdit.focus,data):data
    const {data:raster,info:{width,height}}=await sharp(composed,{limitInputPixels:40_000_000,failOn:'warning'}).rotate().resize({width:1600,height:1200,fit:'inside',withoutEnlargement:true}).webp({quality:90}).toBuffer({resolveWithObject:true})
    let output={dataUrl:'data:image/webp;base64,'+raster.toString('base64'),sha256:digest(raster),width,height,promptId:saved.prompt_id,requestKey:key,provider:'Comfyui-PIC',model:'Klein',...(request.original?{editedFromSha256:request.original.sha256,editedFromPromptId:request.original.promptId}:{}),...(request.editRecipe?.id?{editRecipe:request.editRecipe.id}:{}),workflow:edited&&!diagram?'flux3-klein-i2i':diagram?'flux3-klein-i2i-structure':'flux3-klein-t2i',presentation,theme,...(site?{lineage:site.lineage}:{}),...(style?{mediaStyle:style}:{}),...(request.approach?{approach:request.approach}:{})}
    if(brief)output=bindPageImage(output,brief)
    await db.query("UPDATE workflow_visual_media SET state='completed',output=$3 WHERE project_id=$1 AND request_key=$2",[project.id,key,output])
    return output
   })
  }
  for(const page of pages){
   signal?.throwIfAborted()
   const theme=mediaTheme(page.nativeLayout)
   const {reuseGenerated,editOriginals,...outputPage}=page
   const assets={...page.nativeAssets}
   if(page.figureTonePlan?.length){
    const style=styleFor(page)
    if(!style)throw fail('请先应用项目版式，再按风格调色。',409)
    const selected=new Set(page.figureTonePlan)
    assets.images=await Promise.all((assets.images??[]).map(asset=>selected.delete(asset.materialId)?withImage(page,'tone-'+asset.materialId,()=>toneFigure(asset,style)):asset))
    if(selected.size)throw fail('这页已有图片的位置或原件已经变化，请重新选择。',409)
    if(assets.images.length===1)assets.image=assets.images[0]
   }
   const style=imageStyleFor(page),view=page.item.illustration?.siteView
   if(view&&!toneOnly){
    const root=view.aerialId?await loadReference(view.aerialId):undefined
    if(root&&root.sourceHash!==view.aerialHash)throw mediaError('点位鸟瞰原件版本已更新。','WORKFLOW_SITE_REFERENCE_CHANGED')
    const day=pointDays.get(view.pointId)
    if(view.role!=='day'&&!day)throw mediaError('近景与夜景必须以该点位的总体概念图为设计母图。','WORKFLOW_SITE_DAY_MISSING')
    const ground=view.role==='eye'&&view.groundId?await loadReference(view.groundId):undefined
    const focused=view.role==='eye'&&view.eyeFocus?await focusGuide(day,view.eyeFocus):undefined
    const dark=view.role==='night'?await nightGuide(day):undefined
    const localBase=view.role==='day'?root:dark
    const localGuide=localBase&&view.dayFocus?await focusGuide(localBase,view.dayFocus,true):undefined
    const geometry=root??day
    const ratio=geometry?Math.min(2.5,Math.max(.55,geometry.width/geometry.height)):1.6
    const span=1024,short=16*Math.round((ratio>=1?span/ratio:span*ratio)/16)
    const dimensions=ratio>=1?{width:span,height:short}:{width:short,height:span}
    const humanCamera=view.role==='eye'&&!focused&&['aerial','exterior','concept'].includes(view.scale)
    const original=editOriginals?.illustration
    const eyeGuide=humanCamera&&!ground&&!original?await generate(page,{kind:'eye-composition',dimensions,image:page.item.illustration,
     prompt:[
      'Photographic human-eye-level architectural scene, from 1.6 meters above the walkable ground and looking approximately horizontally or slightly up. A walkable foreground at the viewer’s feet, and vertical buildings or terrain rising in front of the viewer. Show how people use the space at believable scale. Never an overhead view, aerial view or a crop of a drone photograph.',
      'The same established proposal and materials: '+view.concept,
      'Place the ground-level camera here: '+view.camera,
      ...(view.referenceContext?['Observed surroundings and limits: '+view.referenceContext]:[]),
      mediaDirection(theme),mediaPrompt(style),'One scene, no text, arrows, collage or overlays.',
     ].join(' ')},theme,style):undefined
    const eyeFrame=humanCamera?(ground??eyeGuide):undefined
    const cameraBasis=eyeFrame?(ground?'ground-photo':'ground-composition'):undefined
    const secondary=original&&view.role!=='day'?day:eyeFrame?day:ground??(focused?day:undefined)
    const overview={
     aerial:'Use the primary original as the broad aerial frame. Keep recognizable terrain, water edges, the existing structures and connected approaches stable.',
     exterior:'Keep the broad exterior camera, visible paths, vegetation and buildings from the primary original. Do not convert it into an invented plan or aerial.',
     ground:'Work from the observed ground-level scale. Keep the verifiable approach, landmarks and framing. Do not invent an overview beyond the visible ground context.',
     interior:'Keep the recognizable interior envelope, openings and circulation from the primary original.',
     concept:'Build one cohesive concept scene from the brief. This is a hypothetical spatial proposal. Do not pass it off as a surveyed or photographed site.',
    }
    const directions={
     day:(overview[view.scale??(root?'aerial':'concept')]??overview.concept)+' Put the proposed intervention only in the supported area. Show the distinct activity in context and keep existing and proposed elements legibly different.',
     night:'Use the same established design and camera with believable evening or blue-hour light. Preserve layout, paths, structures, scale and material identity. Only show the permitted occupancy and lighting in the brief.',
     eye:'Reframe the established design at the closer vantage described in the camera brief. The designed structure, openings, routes, sizes, material and recognizable anchors stay the same. A secondary confirmed original can only inform its visible surroundings and camera, never replace the design.',
    }
    const primary=eyeFrame??focused??localGuide??dark??day??root
    const site={role:view.role,dimensions,primary,secondary,cameraBasis,...(localGuide?{localEdit:{source:localBase,focus:view.dayFocus}}:{}),
     lineage:{pointId:view.pointId,role:view.role,aerialId:view.aerialId,aerialHash:view.aerialHash,
      ...(day?{dayPromptId:day.promptId,daySha256:day.sha256}:{}),...(dark?{exposureGuideSha256:dark.sha256}:{}),...(ground?{groundId:view.groundId,groundHash:ground.sourceHash}:{}),...(focused?{eyeFocus:view.eyeFocus,eyeReferenceCropSha256:focused.sha256}:{}),...(localGuide?{dayFocus:view.dayFocus,[dark?'nightReferenceCropSha256':'dayReferenceCropSha256']:localGuide.sha256}:{}),
      ...(cameraBasis?{cameraBasis,...(eyeGuide?{cameraGuideSha256:eyeGuide.sha256}:{})}:{})}}
    const eyeContext=focused?(ground?'The first reference is the close-up of the proposed design from its aerial master. The second reference is the ground environment only.':'The first reference is a close-up of the design in the second image. Use the second image for terrain context only.'):null
    const localContext=localGuide?'Only edit inside the selected region. Preserve every visible physical anchor and the relationships beyond it. ':''
    const viewpoint=eyeFrame?'The first image defines the person-height camera, with standing eye level near 1.6 meters and foreground ground. Keep its camera orientation and vanishing points. The second image is the approved design master for matching the same site, buildings, paths, materials and landmarks. Its overhead viewpoint is not part of this shot. ': ''
    const prompt=original?['Edit the supplied published image in place. Preserve its viewpoint and the established design. If present, the second image is its design master.',page.item.illustration.prompt,mediaDirection(theme),mediaPrompt(style)].join(' '):['Architectural planning proposal for one specific place. '+localContext+viewpoint+(eyeContext?
     eyeContext+' '+directions.eye:directions[view.role]),
     'Shared spatial design and intended use: '+view.concept,
     ...(view.referenceContext?['Observed reference relationships and limits: '+view.referenceContext]:[]),
     ...(view.role==='night'?['Lighting: '+view.lighting]:[]),...(view.role==='eye'?['Camera and spatial approach: '+view.camera]:[]),
     'One continuous frame. Use subtle atmosphere, credible human scale, texture and light. Include only people, activities and objects suited to the proposed scene; use them to clarify occupation and circulation, never fill the scene with decorative crowds. Keep an unobstructed view of the architecture and landscape anchors.',
     mediaDirection(theme),mediaPrompt(style),'No text, labels, lines over the image, map boundaries, logos or montage.'].join(' ')
    const output=await generate(page,{kind:'illustration',site,prompt,original,image:page.item.illustration},theme,style)
    await runProjectAgent(project.id,'review',async()=>{
     await verifyPublishedRaster(output)
     if(view.role==='night'){
      const lightingQa=await nightLightingCheck(day,output)
      if(!lightingQa.accepted)throw mediaError('点位夜景与日景的实际光照差异不足，未发布。','WORKFLOW_SITE_NIGHT_UNFIT')
      output.lineage={...output.lineage,lightingQa}
     }
    },assignment(page,'illustration','checking_image'))
    if(view.role==='day')pointDays.set(view.pointId,output)
    assets.generated={...assets.generated,illustration:output}
   }
   if(!toneOnly&&page.item.diagram&&effectiveDiagramApproach(page)==='logic'){
    const layout=page.nativeLayout
    let sceneGrid
    if(layout?.platformReportLayout==='scene-route-linked'){
     const frame=layout.layout.slots.find(slot=>slot.role==='image')
     sceneGrid={width:layout.canvas.width*frame.rect.w,gap:.9*frame.style.fontSize}
    }
    assets.generated={...assets.generated,diagram:await createLogicGraphic(page.item.diagram,theme,sceneGrid)}
   }
   for(const request of toneOnly?[]:requests(page,theme,style)){
    const original=editOriginals?.[request.kind]
    const candidate=!reuseMediaOnly&&!original?reuseGenerated?.[request.kind]:undefined
    const reused=request.image
     ?hasPageImageBinding(candidate,imagePageBrief(project,page,request.image))?await verifyPublishedRaster(candidate):undefined
     :candidate
    if(original){
     request.original=original
     request.dimensions={width:original.width,height:original.height}
     const pageBrief=request.image?imagePageBrief(project,page,request.image):undefined
     request.editRecipe=imageEditRecipe(pageBrief,request.image?.prompt)
     request.prompt=request.editRecipe.prefix+request.prompt
    }
    assets.generated={...assets.generated,[request.kind]:reused??await generate(page,request,theme,style)}
   }
   signal?.throwIfAborted()
   out.push({...outputPage,finalVisual:true,...(Object.keys(assets).length?{nativeAssets:assets}:{})})
  }
  return out
 }
}
