import {createHash} from 'node:crypto'
const hash=s=>createHash('sha256').update(s).digest('hex')
const token=String.raw`"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"`
const columns=String.raw`\[\s*`+token+String.raw`(?:\s*,\s*`+token+String.raw`){0,11}\s*\]`
const bareTable=new RegExp(String.raw`((?<!\\)"table"\s*:\s*\{\s*"columns"\s*:\s*`+columns+
 String.raw`\s*,)(?=\s*\[\s*")`,'gu')
const legitimateId=/^outline-(?:0[1-9]|1[01])-[1-9]\d*$/u
const only=(obj,fields)=>obj&&!Array.isArray(obj)&&Object.keys(obj).length===fields.length&&fields.every(k=>Object.hasOwn(obj,k))
const cellText=x=>typeof x==='string'&&x.length<=4000
const validTable=t=>only(t,['columns','rows'])&&Array.isArray(t.columns)&&t.columns.length>=2&&t.columns.length<=12&&
 t.columns.every(c=>cellText(c)&&c.trim())&&Array.isArray(t.rows)&&t.rows.length>=1&&t.rows.length<=40&&
 t.rows.every(r=>Array.isArray(r)&&r.length===t.columns.length&&r.every(cellText))

// Recovers one missing table-field boundary, not general JSON. Caller must
// first authorize and verify the archived native reply and frozen source draft.
export function recoverBareTableRows({response,responseHash,blockId,itemIds}={}){
 if(typeof response!=='string'||Buffer.byteLength(response)>32000||!/^[0-9a-f]{64}$/u.test(responseHash??'')||
  hash(response)!==responseHash||!legitimateId.test(blockId??'')||!Array.isArray(itemIds)||itemIds.length<1||itemIds.length>4||
  new Set(itemIds).size!==itemIds.length||itemIds.some(id=>typeof id!=='string'||!id.startsWith(blockId+'-item-')||
    !/^[1-9]\d*$/u.test(id.slice(blockId.length+6))))return null
 const body=response.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,'')
 try{JSON.parse(body);return null}catch{}
 let repairedTables=0
 const repaired=body.replace(bareTable,(prefix)=>{repairedTables++;return prefix+'"rows":['})
 if(repairedTables!==itemIds.length||[...body.matchAll(/(?<!\\)"table"\s*:/gu)].length!==repairedTables||
  [...body.matchAll(/(?<!\\)"columns"\s*:/gu)].length!==repairedTables||
  /(?<!\\)"rows"\s*:/u.test(body))return null
 let document
 try{document=JSON.parse(repaired)}catch{return null}
 if(!only(document,['blocks'])||!Array.isArray(document.blocks)||document.blocks.length!==1)return null
 const block=document.blocks[0],items=block?.items
 if(block?.id!==blockId||!Array.isArray(items)||items.length!==itemIds.length||
  items.some((item,i)=>item?.id!==itemIds[i]||!validTable(item.table)))return null
 return {response:repaired,repairedTables}
}
