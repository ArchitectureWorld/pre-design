// This gate receives the expected keys and mode from a trusted report contract;
// a writer cannot pick its own source universe or self-declare independence.
const keyPattern=/^[\w.-]{1,80}$/u
const pendingLabel=/^(?:待核|待验证|待确认|暂缓)[：:\s]|^(?:待核|待验证|待确认|暂缓)$/u
const normalize = text => typeof text==='string'
 ? text.normalize('NFKC').replace(pendingLabel,'').replace(/\s+/gu,'').trim()
 : ''
const validText = x => typeof x==='string'&&x.trim().length>0&&x.length<=360
const isKey = x => typeof x==='string'&&keyPattern.test(x)
const array = (x,max=100) => Array.isArray(x)&&x.length<=max
const unique = x => new Set(x).size===x.length
function targetAnchor(target,binding){
 if(target?.kind==='table'){
  const {row,column}=binding
  if(!array(target.rows)||![row,column].every(Number.isSafeInteger)||row<0||column<0||binding.nodeId!==undefined)return null
  const record=target.rows[row]
  if(!array(record,20)||!validText(record[column]))return null
  return {address:'row:'+row+':'+column,label:record[column],pending:record.some(x=>typeof x==='string'&&pendingLabel.test(x.trim()))}
 }
 if(target?.kind==='diagram'&&array(target.nodes)&&isKey(binding.nodeId)&&binding.row===undefined&&binding.column===undefined){
  const matches=target.nodes.filter(n=>n?.id===binding.nodeId)
  if(matches.length!==1||!validText(matches[0].label))return null
  return {address:'node:'+binding.nodeId,label:matches[0].label,pending:pendingLabel.test(matches[0].label.trim())}
 }
 return null
}
function validNames(names){
 return array(names,8)&&names.length>0&&names.every(n=>validText(n)&&normalize(n))
}
function actionMatches(target,binding,action){
 if(action===undefined)return binding.actionId===undefined&&binding.actionColumn===undefined
 if(target?.kind==='table'){
  const col=binding.actionColumn
  return binding.actionId===undefined&&Number.isSafeInteger(col)&&col>=0&&col!==binding.column&&
   action.names.some(n=>normalize(n)===normalize(target.rows[binding.row]?.[col]))
 }
 if(target?.kind!=='diagram'||binding.actionColumn!==undefined||!isKey(binding.actionId)||binding.actionId===binding.nodeId||
    !array(target.edges,480)||target.edges.some(e=>!isKey(e?.from)||!isKey(e?.to)))return false
 const actions=target.nodes.filter(n=>n?.id===binding.actionId)
 const outgoing=target.edges.filter(e=>e.from===binding.nodeId)
 return actions.length===1&&action.names.some(n=>normalize(n)===normalize(actions[0].label))&&
  outgoing.length===1&&outgoing[0].to===binding.actionId
}
export function verifyCoverage(input){
 const {mode,expected,bindings,target,full,omitted}=input??{}
 if(mode==='independent')return {ok:true,skipped:true}
 const issues=[]
 if(!['complete','subset'].includes(mode)||!array(expected)||!expected.length||
    expected.some(x=>!isKey(x?.key)||!validNames(x.names)||
      (x.action!==undefined&&(!isKey(x.action?.key)||!validNames(x.action.names))))||
    !unique(expected.map(x=>x.key)))return {ok:false,missing:[],issues:['invalid-source-ledger']}
 const source=new Map(expected.map(x=>[x.key,{names:new Set(x.names.map(normalize)),action:x.action}]))
 const covered=new Set(), addresses=new Set(), supplied=new Set()
 if(!array(bindings))return {ok:false,missing:[...source.keys()],issues:['invalid-bindings']}
 for(const b of bindings){
  if(!source.has(b?.key)||supplied.has(b.key)||!['mapped','pending'].includes(b.status)){issues.push('unknown-duplicate-or-invalid-key');continue}
  supplied.add(b.key)
  const anchor=targetAnchor(target,b)
  if(!anchor||addresses.has(anchor.address)||!source.get(b.key).names.has(normalize(anchor.label))||
     (b.status==='pending')!==anchor.pending||!actionMatches(target,b,source.get(b.key).action)){issues.push('unproved-visible-binding:'+b.key);continue}
  addresses.add(anchor.address);covered.add(b.key)
 }
 const missing=[...source.keys()].filter(k=>!covered.has(k))
 if(mode==='complete'&&missing.length)issues.push('complete-list-has-omissions')
 if(mode==='subset'){
  if(!missing.length||!covered.size||!array(omitted)||!unique(omitted)||
    omitted.length!==missing.length||!missing.every(k=>omitted.includes(k)))issues.push('undeclared-omissions')
  if(!isKey(full?.id)||target?.fullListId!==full.id||!validText(full.title)||!validText(target.scopeText)||
    !/节选|仅列|只示|部分/u.test(target.scopeText)||!target.scopeText.includes(full.title)||
    !verifyCoverage({mode:'complete',expected,bindings:full.bindings,target:full.target}).ok)issues.push('unproved-complete-sibling')
 }
 return {ok:issues.length===0,missing,issues}
}
