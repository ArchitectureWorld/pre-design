import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {buildSectionTasks,sectionCandidate,sectionHandoff,sectionReview,requireSectionReceipt,sectionInputHash,frozenGroundingEvidence,validateFinalGrounding,sectionReviewRevisionScope,applySectionReviewRevision} from '../src/section-agents.mjs'

const one={id:'outline-06-1',chapterId:'06',title:'场地联系',skillIds:['C06.01'],depth:'inventory'}
const two={id:'outline-08-1',chapterId:'08',title:'空间联系',skillIds:['C08.01'],depth:'conditional'}
const plan={tasks:[two,one],executionOrder:['06','08'],skillHash:'frozen',externalDependencies:[],skillCatalog:[]}
const outline={version:2,flow:['08','06'],draft:{chapters:[{id:'06'},{id:'08',dependsOn:['06']}],evidence:[]}}
const digest=s=>createHash('sha256').update(s).digest('hex')
function model(task,text,index=0){return {finding:{taskId:task.id,skillIds:task.skillIds,status:'supported',answer:text,conclusions:[{kind:'fact',text,evidenceIndexes:[index],assumptions:[]}],gaps:[]}}}
function original(task,id,text){
 const file={sourceId:id,name:'现场记录.txt',path:'原始资料/'+id,kind:'material',sha256:digest(text)}
 const read={contentHash:file.sha256,sourceRelativePath:file.path,status:'ok',kind:'text',startLine:1,endLine:1,text}
 const raw={...model(task,text),materials:[{materialId:id,quote:text,summary:text,startLine:1,endLine:1}]}
 return {raw,params:{task,baseEvidence:[],materials:[file],materialReads:[read],webReads:[]}}
}
test('确认章节间依赖按节绑定且不会改变汇报顺序',()=>{
 const tasks=buildSectionTasks(plan,outline)
 assert.deepEqual(tasks.map(t=>t.id),[two.id,one.id])
 assert.deepEqual(tasks[0].dependsOn,[one.id])
 assert.deepEqual(tasks[1].dependsOn,[])
})
test('未读原件或他节的研究卡拒收，独立证据正确映射到整稿',()=>{
 const a=original(one,'a','场地邻接河岸。'),b=original(two,'b','现有步道连接入口。')
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),{...a.params,materialReads:[]}),/收执/)
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),{...a.params,task:two}),/研究卡/)
 const ca=sectionCandidate(JSON.stringify(a.raw),a.params),cb=sectionCandidate(JSON.stringify(b.raw),b.params)
 const verified=[{taskId:one.id,candidate:ca,review:{decision:'pass'}},{taskId:two.id,candidate:cb,review:{decision:'pass'}}]
 const result=sectionHandoff('job',[],[],[one,two],verified)
 assert.deepEqual(result.findings.map(f=>f.conclusions[0].evidenceIndexes),[[0],[1]])
 assert.equal(result.evidence[1].materialId,'b')
 assert.throws(()=>sectionHandoff('job',[],[],[one,two],verified.slice(0,1)),/审核/)
})
test('审阅结果必须绑定当前候选，带遗留问题不能放行',()=>{
 const data=original(one,'a','入口朝向道路。'),candidate=sectionCandidate(JSON.stringify(data.raw),data.params),taskId=one.id
 const candidateHash=digest(JSON.stringify('invalid'))
 assert.throws(()=>sectionReview(JSON.stringify({taskId,candidateHash,decision:'pass',issues:[]}),one,candidate),/候选/)
 const {candidateHash:valid}=candidate
 assert.deepEqual(sectionReview(JSON.stringify({taskId,candidateHash:valid,decision:'pass',issues:[]}),one,candidate),{decision:'pass',issues:[],modelDecision:'pass',modelIssues:[]})
 assert.throws(()=>sectionReview(JSON.stringify({taskId,candidateHash:valid,decision:'pass',issues:['还有未核实的数据']}),one,candidate),/问题/)
})
test('执行回执必须来自本次模型请求，研究指纹与入口无关',()=>{
 const claim={attemptId:'abc',role:'research'},valid={attemptId:'abc',role:'research',sessionId:'section-research-abc',outcome:'completed',actualRoute:{provider:'test',model:'text'},parent:{requests:[{model:'text'}]}}
 assert.doesNotThrow(()=>requireSectionReceipt(claim,valid))
 assert.throws(()=>requireSectionReceipt(claim,{...valid,parent:{requests:[]}}),/收执/)
 const job={id:'one',payload:{inputFingerprint:'outline',researchPlan:plan},policy_snapshot:{revision:3},dossierTask:{snapshotHash:'materials'}}
 assert.equal(sectionInputHash(job),sectionInputHash({...job,id:'two',payload:{...job.payload,generatePresentation:true}}))
 assert.notEqual(sectionInputHash(job),sectionInputHash({...job,dossierTask:{snapshotHash:'changed'}}))
})

test('审核以用户确认的本节为范围，只显示已用能力并区分可做与暂缓',async()=>{
 const {sectionPrompt}=await import('../src/section-agents.mjs')
 const chapter={id:'06',canDo:['可说明位置关系'],cannotDo:['客流测算'],gaps:['缺少客流调查']}
 const spec=buildSectionTasks({...plan,tasks:[{...one,skillIds:['C06.01','C06.04']}]},{draft:{chapters:[chapter]}})[0]
 const a=original(one,'a','入口连接河岸。'),candidate=sectionCandidate(JSON.stringify(a.raw),a.params)
 const role='review',prompt=sectionPrompt({spec,candidate,role},{name:'测试'},{draft:{conditions:[]}},
  {payload:{researchPlan:{skillCatalog:[{id:'C06.01',name:'空间'},{id:'C06.04',name:'安全'}]}}},[],null,'',false)
 const data=JSON.parse(prompt.split('任务数据：').at(-1))
 assert.deepEqual(spec.scope.canDo,['可说明位置关系'])
 assert.equal(data.task.scope.canDo,undefined)
 assert.equal(data.task.scope.knownGaps,undefined)
 assert.equal(data.task.title,spec.title)
 assert.deepEqual(data.task.scope.cannotDo,['客流测算'])
 assert.deepEqual(data.task.skillIds,['C06.01'])
 assert.ok(!prompt.includes('C06.04'))
 assert.match(prompt,/局部缺口/)
})

test('研究结论有真实原文时可接收带名称及说明的资料缺口，额外业务字段仍须拒收',()=>{
 const a=original(one,'a','东门连接沿街步道。')
 a.raw.finding.gaps=[{item:'通道宽度',detail:'原件未载明宽度。',status:'insufficient'},'缺少客流观测。']
 const accepted=sectionCandidate(JSON.stringify(a.raw),a.params)
 assert.deepEqual(accepted.finding.gaps,['通道宽度：原件未载明宽度。','缺少客流观测。'])
 assert.deepEqual(accepted.finding.conclusions[0].evidenceIndexes,[0])
 a.raw.finding.gaps[0].unconfirmedValue=8
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),a.params),/字段/)
})


test('研究员把阻塞写成 blocked 时保留缺口与原始事实，独立审核决定仍单独校验',()=>{
 const a=original(one,'a','原件记载尚未确定开馆日期。')
 a.raw.finding.status='blocked'
 a.raw.finding.gaps=['所需的开馆日期尚未确定。']
 const candidate=sectionCandidate(JSON.stringify(a.raw),a.params)
 assert.equal(candidate.finding.status,'insufficient')
 assert.equal(candidate.finding.conclusions[0].text,'原件记载尚未确定开馆日期。')
 const review=sectionReview(JSON.stringify({taskId:one.id,candidateHash:candidate.candidateHash,decision:'pass',issues:[]}),one,candidate)
 assert.equal(review.decision,'blocked')
 assert.equal(review.modelDecision,'pass');assert.deepEqual(review.modelIssues,[]);assert.deepEqual(review.issues,[])
 assert.deepEqual(review.platformGate.gaps,a.raw.finding.gaps)
 a.raw.finding.gaps=[]
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),a.params),/缺口/)
 a.raw.finding.status='approved';a.raw.finding.gaps=['原口径不清。']
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),a.params),/字段/)
})


test('来源列表被装在单一研究卡内时仍须核验真实原件，重复放置的来源表拒收',()=>{
 const a=original(one,'a','两条通道在馆内分开。')
 a.raw.finding.materials=a.raw.materials;delete a.raw.materials
 const saved=sectionCandidate(JSON.stringify(a.raw),a.params)
 assert.equal(saved.evidence[0].quote,'两条通道在馆内分开。')
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),{...a.params,materialReads:[]}),/收执/)
 a.raw.materials=[]
 assert.throws(()=>sectionCandidate(JSON.stringify(a.raw),a.params),/字段/)
})


test('逐节研究保留全部有据结论，材料路径与编号仅在原文收执一致时采用',()=>{
 const task={id:'outline-01-1',chapterId:'01',title:'项目基本情况',depth:'inventory',skillIds:['C01.01']}
 const file={sourceId:'real-source',kind:'material',name:'资料.txt',path:'原始资料/资料.txt',sha256:'a'.repeat(64)}
 const read={sourceRelativePath:file.path,contentHash:file.sha256,status:'ok',kind:'text',startLine:1,endLine:1,text:'任务书写明用地兼顾现状服务。'}
 const original={materialId:'local-alias',path:file.path,title:'资料',publisher:'来源',date:'某年',quote:read.text,summary:'服务',startLine:1,endLine:1}
 const conclusions=Array.from({length:18},(_,i)=>({kind:'fact',text:'有据结论 '+(i+1),evidenceIndexes:[0],assumptions:[]}))
 const candidate={finding:{taskId:task.id,skillIds:task.skillIds,status:'supported',answer:'概况',conclusions,gaps:[]},materials:[original]}
 const input={task,baseEvidence:[],materials:[file],materialReads:[read],webReads:[]}
 const checked=sectionCandidate(JSON.stringify(candidate),input)
 assert.deepEqual(checked.finding.conclusions,conclusions)
 assert.equal(checked.evidence[0].materialId,file.sourceId)
 assert.throws(()=>sectionCandidate(JSON.stringify({...candidate,materials:[{...original,quote:'不在原文中的推定'}]}),input),/引文/)
 assert.throws(()=>sectionCandidate(JSON.stringify({...candidate,materials:[{...original,path:'原始资料/另外一份.txt'}]}),input),/来源|路径/)
})


test('最终核证只开放有读取收执的固定证据，研究员须仍逐条提交完整卡',()=>{
 const f={sourceId:'known',kind:'material',name:'资料.txt',path:'原始资料/资料.txt',sha256:'a'.repeat(64)}
 const good='原件记载了可核对的使用条件。',bad='原件并没有这条表述。'
 const read={sourceRelativePath:f.path,contentHash:f.sha256,status:'ok',kind:'text',startLine:1,endLine:1,text:good}
 const a={response:JSON.stringify({materials:[{materialId:f.sourceId,quote:good,summary:'使用条件',startLine:1,endLine:1}],policySources:[]}),materialReads:[read]}
 const b={response:JSON.stringify({materials:[{materialId:f.sourceId,quote:bad,summary:'误引',startLine:1,endLine:1}],policySources:[]})}
 const table=frozenGroundingEvidence([], [a,b], [f])
 assert.equal(table.length,1)
 assert.equal(table[0].quote,good)
 const result=model(one,'仍以有据条件为准。')
 assert.deepEqual(validateFinalGrounding(JSON.stringify(result),1),result)
 assert.throws(()=>validateFinalGrounding(JSON.stringify(result),18),/逐条/)
 assert.throws(()=>validateFinalGrounding(JSON.stringify({...result,materials:[{materialId:f.sourceId,quote:good}]}),1),/证据表/)
 assert.throws(()=>sectionCandidate(JSON.stringify(model(one,'伪造编号',1)),{task:one,baseEvidence:table,materials:[],materialReads:[],webReads:[]}),/已读取/)
})

test('唯一研究卡前后允许自然说明，完整保留已结束任务中的条件与十五项缺口',()=>{
 const entry={kind:'content',locator:'第1行',materialId:'source',quote:'原件载明既有入口。'}
 const doc=model(one,'既有入口已登记。')
 doc.finding.status='completed'
 doc.finding.conclusions.push({kind:'inference',text:'后续使用需完成踏勘。',evidenceIndexes:[0],assumptions:['以现场开放为前提。']})
 doc.finding.gaps=Array.from({length:15},(_,i)=>'具体验证事项 '+i)
 const wrap=(tail)=>'已核对原件。\n\x60\x60\x60json\n'+JSON.stringify(doc)+'\n\x60\x60\x60\n'+tail
 const input={task:one,baseEvidence:[entry],materials:[],materialReads:[],webReads:[]}
 const result=sectionCandidate(wrap('事实的假设数组均为 []，保留原条件。'),input)
 assert.equal(result.finding.status,'conditional')
 assert.deepEqual(result.finding.gaps,doc.finding.gaps)
 assert.throws(()=>sectionCandidate(wrap('另附建议： {"finding":{}}'),input))
 assert.throws(()=>sectionCandidate(wrap('另一个对象如下。\n[]'),input))
 assert.throws(()=>sectionCandidate(wrap('另一个对象如下。\n[1,2]'),input))
})

test('仅有审核明示的结论可以定点返修，保留其余结论和全部缺口',()=>{
 const full=model(one,'原判断。')
 full.finding.conclusions=Array.from({length:18},(_,i)=>({...full.finding.conclusions[0],text:'原判断 '+i}))
 full.finding.gaps=['继续核对正式材料。']
 const original=sectionCandidate(JSON.stringify(full),{task:one,baseEvidence:[{kind:'content',quote:'原文可核。'}],materials:[],materialReads:[],webReads:[]})
 const review={decision:'revise',issues:['conclusions[2] 不可表述为直接事实。'],issueDetails:[{target:'conclusions[2]'}]}
 const scope=sectionReviewRevisionScope(original,review)
 const fresh={kind:'inference',text:'该项仍需核对。',evidenceIndexes:[],assumptions:['后续取得正式材料。']}
 const response={taskId:one.id,candidateHash:original.candidateHash,updates:[{index:2,conclusion:fresh}]}
 const result=applySectionReviewRevision(JSON.stringify(response),original,scope)
 assert.deepEqual(result.finding.gaps,original.finding.gaps)
 assert.deepEqual(result.finding.conclusions.map((x,i)=>i===2?original.finding.conclusions[i]:x),original.finding.conclusions)
 assert.deepEqual(result.finding.conclusions[2],fresh)
 assert.throws(()=>applySectionReviewRevision(JSON.stringify({...response,answer:'改变总判断'}),original,scope))
 assert.throws(()=>applySectionReviewRevision(JSON.stringify({...response,updates:[{index:3,conclusion:fresh}]}),original,scope))
})

test('逐字回显的证据表和原反馈不占审核附注额度，不能冒充新依据',()=>{
 const e={kind:'content',quote:'有据文字。'}
 const evidence=Array.from({length:35},()=>({...e,summary:'材料摘要。'.repeat(60)}))
 const candidate={candidateHash:'a'.repeat(64),finding:model(one,'场地事实。').finding,evidence}
 const feedback=Array.from({length:8},()=> '此前意见。'.repeat(150))
 const echoed={taskId:one.id,candidateHash:candidate.candidateHash,decision:'revise',issues:['需核对准确对应的内容。'],
  evidence:evidence.map((r,index)=>({index,...r})),feedback,approvedDependencies:[]}
 const result=sectionReview(JSON.stringify(echoed),one,candidate,evidence,{feedback,approvedDependencies:[]})
 assert.equal(result.decision,'revise')
 assert.deepEqual(result.issues,echoed.issues)
 assert.throws(()=>sectionReview(JSON.stringify({...echoed,evidence:echoed.evidence.map((e,i)=>i?e:{...e,summary:'变更'})}),one,candidate,evidence,{feedback,approvedDependencies:[]}),/审核附注/)
})

test('补查原文的定向返修保留18条，只替换审核点名的多段答案与缺口',()=>{
 const doc=model(one,'一、现场情况。\n二、其余原答保持。\n三、材料时间。')
 doc.finding.conclusions=Array.from({length:18},(_,i)=>({...doc.finding.conclusions[0],text:'原判断 '+i}))
 doc.finding.gaps=['原缺口一。','需核实原说明的起止时间。']
 const evidence=[{kind:'content',materialId:'pdf',quote:'原文载明位置。'}]
 const prior=sectionCandidate(JSON.stringify(doc),{task:one,baseEvidence:evidence,materials:[],materialReads:[],webReads:[]})
 const review={decision:'revise',issues:['修改引文。'],issueDetails:[
  {target:'finding.answer §三 与 conclusions[5]',evidenceIndexes:[0]},
  {target:'finding.answer §一 与 conclusions[2]',evidenceIndexes:[0]},
  {target:'finding.gaps 与 conclusions[13]',original:'需核实原说明的起止时间。',evidenceIndexes:[0]}
 ]}
 const scope=sectionReviewRevisionScope(prior,review)
 assert.deepEqual(scope,{targets:[2,5,13],allowAnswer:true,answerLines:[0,2],gapTargets:[1],sourceMaterialIds:['pdf']})
 const response={taskId:one.id,candidateHash:prior.candidateHash,updates:scope.targets.map(index=>({index,conclusion:prior.finding.conclusions[index]})),
 answerUpdates:[{index:0,text:'一、修改第一段。'},{index:2,text:'三、只核对出版时间。'}],
 gapUpdates:[{index:1,text:'需核对原件载明的统计日期。'}],materials:[]}
 const patched=applySectionReviewRevision(JSON.stringify(response),prior,{...scope,allowOriginalRead:true})
 assert.equal(patched.finding.conclusions.length,18)
 assert.equal(patched.finding.answer.split('\n')[1],'二、其余原答保持。')
 assert.equal(patched.finding.gaps[0],prior.finding.gaps[0])
 assert.throws(()=>applySectionReviewRevision(JSON.stringify({...response,answerUpdates:[{index:1,text:'二、越界。'}]}),prior,{...scope,allowOriginalRead:true}))
})

test('关联返修同时核对摘要与共用引文，固定原结论数量与必改项',()=>{
 const doc=model(one,'原汇总。')
 doc.finding.conclusions=Array.from({length:18},(_,i)=>({...doc.finding.conclusions[0],text:'判断 '+i,evidenceIndexes:[i<2?0:1]}))
 const candidate=sectionCandidate(JSON.stringify(doc),{task:one,baseEvidence:[{kind:'content',quote:'依据一。',materialId:'a'},{kind:'content',quote:'依据二。',materialId:'b'}],materials:[],materialReads:[],webReads:[]})
 const review={decision:'revise',issues:['依据错位'],issueDetails:[{target:'conclusions[0]',evidenceIndexes:[0]}]}
 const scope={...sectionReviewRevisionScope(candidate,review,true),consistency:true,requiredTargets:[0]}
 assert.deepEqual(scope.targets,[0,1])
 const patch={taskId:one.id,candidateHash:candidate.candidateHash,answer:'核实后的汇总。',updates:[{index:0,conclusion:candidate.finding.conclusions[0]}]}
 const revise=v=>applySectionReviewRevision(JSON.stringify(v),candidate,scope)
 const out=revise(patch)
 assert.equal(out.finding.conclusions.length,18)
 assert.equal(out.finding.answer,patch.answer)
 const {updates,...header}=patch
 const full={...header,conclusions:candidate.finding.conclusions,skillIds:candidate.finding.skillIds,status:candidate.finding.status}
 assert.deepEqual(revise(full).finding,out.finding)
 assert.throws(()=>revise({...full,conclusions:full.conclusions.slice(1)}))
 assert.throws(()=>revise({...full,conclusions:full.conclusions.map((c,i)=>i===2?{...c,text:'未授权替换'}:c)}))
 assert.throws(()=>revise({...full,status:'insufficient'}))
 assert.throws(()=>revise({...patch,updates:[]}))
 assert.throws(()=>revise({...patch,updates:[...patch.updates,{index:2,conclusion:candidate.finding.conclusions[2]}]}))
})

test('审核明确点名结论关联的备注下标时，返修范围同时覆盖对应备注',()=>{
 const candidate={finding:{conclusions:[{evidenceIndexes:[]},{evidenceIndexes:[]}],gaps:['缺项甲','缺项乙']}}
 const review={decision:'revise',issues:['结论与备注同改'],issueDetails:[{target:'finding.conclusions[1]',problem:'改正时间口径，缺项移入 gaps[1]。'}]}
 assert.deepEqual(sectionReviewRevisionScope(candidate,review,true),{targets:[1],allowAnswer:true,gapTargets:[1]})
})
test('执行已结束、全卡均为有据且有前提的推断时保留条件性状态',()=>{
 const doc=model(one,'本节判断'),options={task:one,baseEvidence:[{kind:'content',quote:'项目资料原文'}],materials:[],materialReads:[],webReads:[]}
 doc.finding.status='completed';doc.finding.gaps=['对应条件待核']
 Object.assign(doc.finding.conclusions[0],{kind:'inference',assumptions:['条件待核']})
 assert.equal(sectionCandidate(JSON.stringify(doc),options).finding.status,'conditional')
 doc.finding.conclusions[0].assumptions=[]
 assert.throws(()=>sectionCandidate(JSON.stringify(doc),options))
})
test('单段原始缺口无损保存为一项内部备注',()=>{
 const doc=model(one,'节内观察'),gap='来源一待核；来源二待核。'
 doc.finding.gaps=gap
 const input={task:one,baseEvidence:[{kind:'content',quote:'原件'}],materials:[],materialReads:[],webReads:[]}
 assert.deepEqual(sectionCandidate(JSON.stringify(doc),input).finding.gaps,[gap])
 doc.finding.gaps=' ';assert.throws(()=>sectionCandidate(JSON.stringify(doc),input))
})
test('审核指定缺口清单时可追加待核事项并保留原清单，汇总不能嵌入修订对象',()=>{
 const candidate={finding:{...model(one,'原汇总').finding,gaps:['原待核']},candidateHash:'c'.repeat(64)}
 const review={decision:'revise',issues:['增加待核事项'],issueDetails:[{target:'finding.conclusions[0]',problem:'限定范围'},{target:'finding.gaps',problem:'补充缺失条件'}]}
 const scope={...sectionReviewRevisionScope(candidate,review,true),consistency:true,requiredTargets:[0]}
 const p={taskId:one.id,candidateHash:candidate.candidateHash,updates:[{index:0,conclusion:candidate.finding.conclusions[0]}],answer:'核实后的汇总',appendGaps:['新增待核']}
 assert.equal(scope.allowAppendGaps,true)
 assert.deepEqual(applySectionReviewRevision(JSON.stringify(p),candidate,scope).finding.gaps,['原待核','新增待核'])
 assert.throws(()=>applySectionReviewRevision(JSON.stringify({...p,answer:'{"gaps":["新事项"]}'}),candidate,scope))
 assert.throws(()=>applySectionReviewRevision(JSON.stringify(p),candidate,{...scope,allowAppendGaps:false}))
})
test('研究员的结构化判断可完整送回原模型核证，仍需生成符合约定的新研究卡',async()=>{
 const {groundingBasis}=await import('../src/section-agents.mjs')
 const doc=model(one,'运营安排'),row={id:'c1',title:'产品职责',detail:{operators:[{role:'运营单位',responsibility:'维护'}]},evidenceIndexes:[0]}
 doc.finding.conclusions=[row]
 assert.deepEqual(groundingBasis(JSON.stringify(doc),one.id),doc)
 assert.throws(()=>sectionCandidate(JSON.stringify(doc),{task:one,baseEvidence:[],materials:[],materialReads:[],webReads:[]}))
 doc.finding.conclusions=[{id:'empty',title:'空项',detail:{}}];assert.equal(groundingBasis(JSON.stringify(doc),one.id),null)
})
test('正文带表内编号的研究卡在独立审核时沿用同一证据编号',()=>{
 const baseEvidence=Array.from({length:6},(_,i)=>({kind:'content',materialId:'m'+i,quote:'原文 '+i}))
 const doc=model(one,'项目说明（evidence 4）。',4)
 const card=sectionCandidate(JSON.stringify(doc),{task:one,baseEvidence,materials:[],materialReads:[],webReads:[]})
 assert.equal(card.evidence[4]?.quote,'原文 4');assert.deepEqual(card.finding.conclusions[0].evidenceIndexes,[4])
})
test('完整末项遗漏中间的对象闭合时保留原值，截断尾部仍拒绝',()=>{
 const doc=model(one,'原汇总'),candidate={finding:doc.finding,candidateHash:'d'.repeat(64)},scope={targets:[0],allowAnswer:true}
 const conclusion={kind:'inference',text:'有条件判断',evidenceIndexes:[0],assumptions:['在原前提下']}
 const raw=JSON.stringify({taskId:one.id,candidateHash:candidate.candidateHash,answer:'新汇总',updates:[{index:0,conclusion}]})
 assert.ok(raw.endsWith(']}}]}'))
 const repaired=applySectionReviewRevision(raw.slice(0,-5)+']}]'+'}',candidate,scope)
 assert.deepEqual(repaired.finding.conclusions,[conclusion])
 assert.throws(()=>applySectionReviewRevision(raw.slice(0,-1),candidate,scope))
})

test('独立复核看得到已发布单元格，旧任务消息不变',async()=>{
 const {sectionPrompt}=await import('../src/section-agents.mjs')
 const chapter={id:'06',canDo:['可说明位置关系'],cannotDo:['客流测算'],gaps:['缺少客流调查']}
 const spec=buildSectionTasks({...plan,tasks:[{...one,skillIds:['C06.01','C06.04']}]},{draft:{chapters:[chapter]}})[0]
 const a=original(one,'a','入口连接河岸。'),candidate=sectionCandidate(JSON.stringify(a.raw),a.params)
 const job={payload:{researchPlan:{skillCatalog:[{id:'C06.01',name:'空间'},{id:'C06.04',name:'安全'}]}}}
 const page={itemId:'outline-06-1-item-1',claims:[{path:'table.rows.0.1',text:'仍有散排'}],evidenceIndexes:[1]}
 function prompt(meta){return sectionPrompt({spec:{...spec,...(meta?{publishedSection:meta}:{})},candidate,role:'review'},
  {name:'测试'},{draft:{conditions:[]}},job,[],null,'',false)}
 function payload(msg){ return JSON.parse(msg.split('任务数据：').at(-1)) }
 const before=prompt(),old={draftId:'legacy',pageTitles:['测试']}
 assert.equal(prompt(old),before)
 const next=payload(prompt({reviewVersion:1,draftId:'current',visiblePages:[page]}))
 assert.deepEqual(next.task.publishedSection.visiblePages,[page])
 assert.match(next.task.publishedSection.independentReview,/不是本轮 evidence 表编号/u)
 assert.deepEqual(next.evidence,payload(before).evidence)
})
