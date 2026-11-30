import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {partitionMaterialUploads,materialUploadIssue} from '../src/material-policy.mjs'
import {flowEditorState} from '../src/outline-flow.js'
import {chapterCapabilityLabel} from '../src/outline-view.js'
import {currentWorkflowVisual} from '../src/workflow-ui.js'
import { ProjectWorkers } from '../../worker/runtime.mjs'
test('discards a dead worker after a failed bridge call without replaying that operation', async () => {
 const workers = new ProjectWorkers({}), p={id:'project'};let starts=0,closes=0
 workers.start=async()=>{starts++;return{rpc:async()=>{if(starts===1)throw new Error('ECONNREFUSED');return {revision:1}},harness:{close:async()=>{closes++}},temp:'/tmp/pre-web-test-nonexistent'}}
 await assert.rejects(workers.call(p,{operation:'confirm'}),/ECONNREFUSED/)
 assert.equal(starts,1)
 assert.deepEqual(await workers.call(p,{operation:'state'}),{revision:1})
 assert.equal(starts,2);assert.equal(closes,1)
})
function ui(){
 const actions=[],elements=new Map();const el=()=>({classList:{add(){},remove(){},toggle(){}},value:'',textContent:'',style:{}})
 const context=vm.createContext({console,currentWorkflowVisual,chapterCapabilityLabel,partitionMaterialUploads,materialUploadIssue,flowEditorState,crypto:{randomUUID:()=>String(Math.random())},sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},document:{addEventListener(){}},setTimeout,AbortController,
 state:{currentProjectId:'A',stage:'overview',scripts:{},annotations:[]},projectRecords:[{id:'A',name:'A'}],$:(id)=>{if(!elements.has(id))elements.set(id,el());return elements.get(id)},closeProjectMenu(){},closeLibrary(){},setStage(stage){context.state.stage=stage;actions.push(stage)},enterWorkspace(){actions.push('workspace')},toast(){}})
 return {context,actions,elements}
}
const source=(await readFile(new URL('../src/prototype-api.js',import.meta.url),'utf8')).replace(/^import .*\n/gm,'')
test('proposal review exposes actual quality issues in the existing evidence sidebar',()=>{
 const {context}=ui();context.updateProjectSwitcher=()=>{};
 vm.runInContext(source+'\nglobalThis.test={applySnapshot};',context)
 const payload={data:{canonical_name:'测试'},quality:{issues:['约860平方米未经测绘核验','产权资料待补充']}}
 const value={id:'A',name:'测试',revision:0,materials:[],annotations:[],core:{stateObjects:[],proposals:[{proposalId:'p',status:'pending_review',envelope:{target_object_id:'PS01',change_set:{payload}}}]}}
 context.test.applySnapshot(value)
 assert.match(context.state.scripts['script-1-1'].evidence,/860平方米未经测绘核验/)
 assert.match(context.state.scripts['script-1-1'].evidence,/产权资料待补充/)
 value.core={stateObjects:[{objectId:'PS01',value:payload}],proposals:[]};context.test.applySnapshot(value)
 assert.match(context.state.scripts['script-1-1'].evidence,/860平方米未经测绘核验/)
})
test('章节草案保留专业文字审阅入口，已确认文本不冒充可视化成果',()=>{
 const {context}=ui();context.updateProjectSwitcher=()=>{};context.graphData=[]
 vm.runInContext(source+'\nglobalThis.test={applySnapshot,allScriptEntries,allVisualEntries};',context)
 const payload={data:{canonical_name:'真实专业对象'}}
 context.test.applySnapshot({id:'A',name:'测试',revision:1,materials:[],annotations:[],outline:{draft:{chapters:[{id:'01',tasks:['计划任务'],gaps:[]}]}},core:{stateObjects:[{objectId:'PS02',value:payload}],proposals:[{proposalId:'review-me',status:'pending_review',envelope:{target_object_id:'PS01',change_set:{payload}}}]}})
 assert.ok(context.test.allScriptEntries().some(s=>context.state.scripts[s.script.id].proposalId==='review-me'))
 const confirmed=context.test.allScriptEntries().find(section=>context.state.scripts[section.script.id].objectId==='PS02')
 assert.ok(confirmed,'已确认专业文字仍进入脚本预览')
 assert.match(context.state.scripts[confirmed.script.id].body,/真实专业对象/)
 assert.equal(context.test.allVisualEntries().length,0,'专业文字确认不会创建可视化成果')
})
test('LAN HTTP mutations work without secure-context crypto.randomUUID',async()=>{
 const {context}=ui();context.crypto={getRandomValues:array=>webcrypto.getRandomValues(array)};
 vm.runInContext(source+'\nglobalThis.test={server,mutate};',context);context.test.server.current={id:'A',revision:0}
 const ids=[];context.request=async(path,body)=>{ids.push(body.requestId);return{id:'job'}}
 vm.runInContext('api=request;refreshCurrent=async()=>{};',context)
 await context.test.mutate('chat',{text:'first'});await context.test.mutate('chat',{text:'second'})
 for(const id of ids)assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
 assert.notEqual(ids[0],ids[1])
})
test('a delayed project load cannot override navigation to the overview', async()=>{
 const {context,actions}=ui();vm.runInContext(source+'\nglobalThis.test={server,openExistingProject};',context)
 let resolve;context.pending=new Promise(r=>resolve=r)
 vm.runInContext('refreshCurrent=()=>pending;updatePipelineUI=()=>{};watchProject=()=>{};',context)
 const loading=context.test.openExistingProject('A');await Promise.resolve()
 context.state.currentProjectId=null;context.state.stage='overview';context.test.server.navigation=(context.test.server.navigation||0)+1
 resolve();await loading;assert.ok(!actions.includes('workspace'))
})
test('an unacknowledged browser mutation keeps the same request identity on retry',async()=>{
 const {context}=ui();vm.runInContext(source+'\nglobalThis.test={server,mutate};',context);context.test.server.current={id:'A',revision:0}
 const ids=[];context.request=async(path,body)=>{ids.push(body.requestId);if(ids.length===1)throw new Error('response lost');return{id:'job'}}
 vm.runInContext('api=request;refreshCurrent=async()=>{};',context)
 await assert.rejects(context.test.mutate('chat',{text:'same message'}));await context.test.mutate('chat',{text:'same message'})
 assert.equal(ids[0],ids[1])
})
test('a cancelled creation does not upload files from the next project',async()=>{
 const {context,actions}=ui();context.state.files=[{name:'A.txt',file:{}}];context.state.projectName='A';context.state.projectType='公共建筑'
 vm.runInContext(source+'\nglobalThis.test={server,startProcessing};',context)
 let resolve;context.pending=new Promise(r=>resolve=r);const calls=[]
 context.request=(path)=>{calls.push(path);return context.pending}
 vm.runInContext('api=request;',context)
 const creation=context.test.startProcessing();await Promise.resolve()
 context.state.files=[{name:'B.txt',file:{}}];context.state.projectName='B';context.state.currentProjectId=null;context.test.server.navigation++
 resolve({id:'A'});await creation
 assert.deepEqual(calls,['/projects']);assert.equal(context.state.currentProjectId,null)
})
test('folder selection retains same-name files in different directories and filters DWG for PDF replacement',()=>{
 const {context}=ui();context.state.files=[];context.renderFiles=()=>{}
 vm.runInContext(source+'\nglobalThis.test={addFiles};renderFiles=()=>{};',context)
 context.test.addFiles([{name:'平面.dwg',size:12*1024*1024,type:'',webkitRelativePath:'资料/建筑/平面.dwg'},{name:'平面.dwg',size:12*1024*1024,type:'',webkitRelativePath:'资料/结构/平面.dwg'},{name:'模型.rvt',size:1,type:''},{name:'README',size:0,type:''}])
 assert.equal(context.state.files.length,2);assert.equal(context.state.rejectedMaterials.length,2)
 assert.equal(context.state.rejectedMaterials[0].path,'资料/建筑/平面.dwg')
 assert.equal(context.state.rejectedMaterials[1].path,'资料/结构/平面.dwg')
})

test('项目入口只处理当前总览里的单一有效目标，晚到的登录结果不会抢回导航',async()=>{
 const {context,actions}=ui(),notices=[],requests=[]
 const id='87f2b61e-4d3d-4698-ba65-fb6d77fe82a4'
 context.projectRecords=[{id,name:'当前账号可访问的项目'}]
 context.URLSearchParams=URLSearchParams
 context.location={search:''}
 context.toast=msg=>notices.push(msg)
 context.fetch=async url=>{requests.push(url);throw Error('不应读取项目')}
 vm.runInContext(source+'\nglobalThis.test={openInitialProjectLink};',context)
 for(const search of ['?project=invalid','?view=skills','?project='+id+'&view=unknown','?project='+id+'&project='+id,'?project=af2601ee-95b5-4a51-9da0-166540f6bb6d']){
  context.location.search=search
  await context.test.openInitialProjectLink(0)
 }
 assert.equal(notices.length,5)
 context.location.search='?project='+id+'&view=skills'
 await context.test.openInitialProjectLink(-1)
 assert.equal(notices.length,5)
 assert.deepEqual(requests,[])
 assert.deepEqual(actions,[])
})


test('已授权项目的 agents 直达展开动态，skills 直达继续打开原面板',async()=>{
 const {context}=ui(),id='87f2b61e-4d3d-4698-ba65-fb6d77fe82a4',opens=[],notices=[]
 Object.assign(context,{URLSearchParams,projectRecords:[{id}],location:{search:''},recordOpen:(id,options)=>opens.push([id,options.openAgents,options.openSkills]),toast:t=>notices.push(t)})
 vm.runInContext(source+'\nopenExistingProject=globalThis.recordOpen;globalThis.test={openInitialProjectLink};',context)
 for(const view of ['agents','skills']){context.location.search='?project='+id+'&view='+view;await context.test.openInitialProjectLink(0)}
 context.location.search='?project='+id+'&view=agents&follow=live';await context.test.openInitialProjectLink(0)
 for(const suffix of ['view=agents&unexpected=1','view=skills&follow=live','view=agents&follow=other','view=agents&follow=live&follow=live']){
  context.location.search='?project='+id+'&'+suffix;await context.test.openInitialProjectLink(0)
 }
 assert.deepEqual(opens,[[id,true,false],[id,false,true],[id,true,false]]);assert.equal(notices.length,4)
})
