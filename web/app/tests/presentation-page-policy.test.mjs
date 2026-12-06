import assert from 'node:assert/strict'
import test from 'node:test'
import {nativeDiagramSchema} from '../src/layout-library/composition-contract.mjs'
import {diagramValueIssue,pageVisualIssue,isCalculationOnly} from '../src/presentation-page-policy.mjs'

const base={title:'粮仓与居民活动室的通行关系',paragraphs:['粮仓和活动室的使用者共用一条窄巷。'],points:['粮仓运货','居民步行'],presentation:{layout:'focus',note:'左图右文'}}
const scene={kind:'example',caption:'粮仓窄巷时段对比',prompt:'同一窄巷里分时表现粮仓运货与居民步行。'}

test('每页视觉表达有明确主题，装饰图标不算配图',()=>{
 assert.match(pageVisualIssue({...base,presentation:{...base.presentation,icon:'site'}}),/配图/)
 assert.match(pageVisualIssue({...base,illustration:scene}),/对应/)
 assert.equal(pageVisualIssue({...base,illustration:scene,presentation:{...base.presentation,visualAnchor:'窄巷'}}),null)
 assert.match(pageVisualIssue({...base,illustration:{...scene,prompt:'用抽象色块和窄巷纹理表达邻接'},presentation:{...base.presentation,visualAnchor:'窄巷'}}),/抽象色块/)
 assert.match(pageVisualIssue({...base,illustration:{...scene,prompt:'抽象海边日落'},presentation:{...base.presentation,visualAnchor:'窄巷'}}),/相关/)
 assert.match(pageVisualIssue({...base,illustration:scene,presentation:{...base.presentation,visualAnchor:'大海'}}),/主题/)
})

test('只有计算表可申明无配图，空表或长段话不作为例外',()=>{
 const table={columns:['期间','建设投资','经营现金流'],rows:[['2027','1,200 万元','-300万元'],['2028','600','180'],['2029','200','240'],['2030','0','300']]}
 const candidate={...base,table,presentation:{...base.presentation,visualException:'calculation'}}
 assert(isCalculationOnly(table))
 assert.equal(pageVisualIssue(candidate),null)
 assert.match(pageVisualIssue({...candidate,table:{...table,rows:table.rows.slice(0,2)}}),/计算/)
 assert.match(pageVisualIssue({...candidate,table:undefined}),/计算/)
})

test('原件与结构化关系图都能承担正文的视觉说明',()=>{
 assert.equal(pageVisualIssue({...base,figure:{materialId:'fixture',caption:'粮仓窄巷'},presentation:{...base.presentation,visualAnchor:'粮仓'}}),null)
 const diagram={nodes:[{id:'store',label:'粮仓'},{id:'gate',label:'居民活动室'}],edges:[{from:'store',to:'gate',label:'共用通道'}]}
 assert.equal(pageVisualIssue({...base,diagram,presentation:{...base.presentation,visualAnchor:'居民活动室'}}),null)
 const comparison={...base,diagram,presentation:{...base.presentation,visualAnchor:'粮仓与居民活动室'}}
 assert.equal(pageVisualIssue(comparison),null)
 assert.match(pageVisualIssue({...comparison,diagram:{nodes:diagram.nodes.slice(0,1),edges:[]}}),/相关/)

})


test('租金关系图内部节点可用安全的混合大小写，测算表识别数学负号',()=>{
 const relation={nodes:[{id:'rentA',label:'样本甲基础租金'},{id:'rentB',label:'样本乙基础租金'}],edges:[{from:'rentA',to:'rentB'}]}
 assert(nativeDiagramSchema.safeParse(relation).success)
 assert(!nativeDiagramSchema.safeParse({...relation,nodes:[{id:'<unsafe>',label:'样本'},relation.nodes[1]]}).success)
 assert(isCalculationOnly({
  columns:['指标','60%情景','覆盖门槛','75%情景','90%情景'],
  rows:[['出租率','60%','62.5%','75%','90%'],['全年计租面积','4800','5000','6000','7200'],['计租面积距门槛','−200','0','+1000','+2200'],['出租率距门槛','−2.5','0','+12.5','+27.5']],
 }))
})

test('多场景插图要求单一画面及有效的正文锚点和流程节点',()=>{
 const diagram={nodes:[{id:'store',label:'粮仓'},{id:'gate',label:'居民活动室'}],edges:[{from:'store',to:'gate'}]}
 const image={id:'store',kind:'effect',caption:'粮仓运货转角',nodeId:'store',textAnchor:'粮仓运货',prompt:'粮仓的独立装卸转角，不要拼贴。'}
 const item={...base,diagram,illustrations:[image],presentation:{...base.presentation,visualAnchor:'粮仓'}}
 assert.equal(pageVisualIssue(item),null)
 assert.match(pageVisualIssue({...item,illustrations:[{...image,nodeId:'missing'}]}),/流程节点/)
 assert.match(pageVisualIssue({...item,illustrations:[{...image,textAnchor:'生态入口'}]}),/正文/)
 assert.match(pageVisualIssue({...item,illustrations:[{...image,prompt:'把日夜做成拼贴。'}]}),/分别提交/)
})

test('少量空间的简单串联用正文，带条件的真实分流保留图',()=>{
 const nodes=[{id:'street',label:'街巷'},{id:'porch',label:'门廊'},{id:'yard',label:'庭院'}]
 const chain=[{from:'street',to:'porch'},{from:'porch',to:'yard'}]
 assert.match(diagramValueIssue({nodes,edges:chain,purpose:'sequence'}),/改用正文/)
 const branch=[{from:'street',to:'porch',label:'雨天活动'},{from:'street',to:'yard',label:'晴天活动'}]
 assert.equal(diagramValueIssue({nodes,edges:branch,purpose:'branching'}),null)
 assert.equal(diagramValueIssue(undefined),null)
})
