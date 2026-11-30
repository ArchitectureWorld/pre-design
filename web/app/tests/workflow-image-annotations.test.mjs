import assert from 'node:assert/strict'
import test from 'node:test'
import {verifyAnnotationTarget} from '../src/annotation-target.mjs'
import {resolvePage} from '../src/layout-library/contract.mjs'
import {renderVisualDeck,visualPageMarkup} from '../src/workflow-visual-view.mjs'

const materialId='746d0479-3e91-467f-a879-044e9dce66f7'
const raster='data:image/png;base64,aGVsbG8='
const svg='data:image/svg+xml;base64,PHN2Zy8+'
const pageId='visual-page-outline-02-1-item-1',itemId='outline-02-1-item-1',blockId='outline-02-1'
const diagram={title:'关联示意',direction:'horizontal',visualApproach:'logic',nodes:[{id:'a',label:'甲'},{id:'b',label:'乙'}],edges:[{from:'a',to:'b'}]}
const webFigure={source:'web',publicationUrl:'https://example.org/context',evidenceExcerpt:'站点周边场地背景图片',caption:'网络图'}
const webKey=JSON.stringify(['web',webFigure.publicationUrl,webFigure.evidenceExcerpt])
const basic={
 id:pageId,itemId,blockId,number:1,chapterTitle:'站点区位',sectionTitle:'交通关系',itemCount:1,
 item:{id:itemId,title:'站点位置',paragraphs:['两处交通节点相邻。'],points:[],evidenceIndexes:[0]},
}
const sourcePage={...basic,item:{...basic.item,figure:{materialId,caption:'源地图'}},nativeAssets:{images:[{materialId,dataUrl:raster}]}}
const compositePage={...basic,item:{...basic.item,figures:[{materialId,caption:'源地图'},webFigure],illustration:{kind:'effect',caption:'概念示意',prompt:'画地铁站和接驳道路。'},diagram},
 nativeAssets:{images:[{materialId,dataUrl:raster},{materialId:webKey,format:'svg',dataUrl:svg}],
  generated:{illustration:{provider:'test',model:'test',promptId:'image-prompt',dataUrl:raster},diagram:{presentation:'elk-logic-diagram-v1',engine:'elkjs',dataUrl:svg}}}}
const withLayout=page=>({...page,nativeLayout:resolvePage({page})})

test('展示页图像以资料、网络、生成插画和矢量关系图的稳定页面键供批注',()=>{
 const source=visualPageMarkup(withLayout(sourcePage),{imageAnnotations:true})
 assert.match(source,/<img[^>]*data-visual-media="figure-0"/)
 const combined=visualPageMarkup(withLayout(compositePage),{imageAnnotations:true})
 assert.deepEqual([...combined.matchAll(/<img[^>]*data-visual-media="([^"]+)"/g)].map(m=>m[1]),['figure-0','figure-1','figure-2','diagram'])
 assert.match(combined,/<img[^>]*data:image\/svg\+xml;base64/)
 assert.doesNotMatch(renderVisualDeck({projectName:'示例',pages:[withLayout(compositePage)],version:1}),/data-visual-media|批注此图/)
})

test('图像批注锚点必须命中同一项目、稿件、成果版本及实际存在的图片',async()=>{
 const project={id:'project-1',state:{stateObjects:[]}}
 const draftId='draft-1',visualId='visual-1'
 const query=async(sql,args)=>{
  if(sql.includes('workflow_drafts')&&args[0]===project.id&&args[1]===draftId)return [{outline_version:2,document:{blocks:[{id:blockId,items:[{id:itemId}]}]}}]
  if(sql.includes('workflow_visuals')&&args[0]===project.id&&args[1]===visualId&&args[2]===draftId)return [{document:{pages:[withLayout(compositePage)]}}]
  return []
 }
 const reference=mediaId=>({id:pageId+'#media-'+mediaId,kind:'image',title:'配图批注',mediaId,pageId,visualId,itemId,blockId,workflowDraftId:draftId,outlineVersion:2})
 for(const key of ['figure-0','figure-1','figure-2','diagram'])await verifyAnnotationTarget(query,project,pageId,reference(key))
 for(const ref of [reference('figure-3'),reference('timeline'),{...reference('diagram'),visualId:'old'},{...reference('diagram'),pageId:'visual-page-other'},{...reference('diagram'),kind:'page'},{...reference('diagram'),mediaId:undefined}]){
  await assert.rejects(verifyAnnotationTarget(query,project,pageId,ref),{statusCode:409})
 }
})
