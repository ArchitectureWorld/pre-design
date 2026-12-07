import {createHash} from 'node:crypto'
const fail=()=>Object.assign(new Error('原正文回执不能安全提取唯一校订。'),{code:'WORKFLOW_ARCHIVE_FORMAT',statusCode:409})
// Accept the signed transport envelope only. Ignore production commentary,
// except one bounded reconciliation for an explicitly restated pair of nodes.
export function extractCopyOnlyEnvelope({response,expectedHash,blockId,itemId}){
 if(typeof response!=='string'||Buffer.byteLength(response)>32000||
    createHash('sha256').update(response).digest('hex')!==expectedHash)throw fail()
 if((response.match(/\x60\x60\x60/g)??[]).length!==2)throw fail()
 const m=[...response.matchAll(/^\s*\x60\x60\x60json[ \t]*\r?\n([\s\S]*?)^\x60\x60\x60[ \t]*$/gmu)]
 if(m.length!==1)throw fail()
 let object
 try{object=JSON.parse(m[0][1])}catch{throw fail()}
 if(!object||Object.keys(object).length!==1||object.blocks?.length!==1||
    object.blocks[0].id!==blockId||object.blocks[0].items?.length!==1||
    object.blocks[0].items[0].id!==itemId)throw fail()
 const item=object.blocks[0].items[0]
 if(!Array.isArray(item.paragraphs)||!item.paragraphs.every(p=>typeof p==='string'))throw fail()
 const token='；本页比较不改变'
 const has=item.paragraphs.filter(p=>p.includes(token))
 const edits=[]
 if(has.length){
  const idx=item.paragraphs.indexOf(has[0]),p=has[0]
  if(has.length!==1||p.split(token).length!==2||
     !/^[^。；：]{5,90}拟作为两处候选并行筹备：[^。；]{2,140}；本页比较不改变[^。；]{2,60}。?$/u.test(p))throw fail()
  item.paragraphs[idx]=p.replace(token,'；两处候选节点的筹备不改变')
  edits.push('two-candidate-project-subject-v1')
 }
 return {response:JSON.stringify(object),edits}
}
